#!/usr/bin/env bash
# Checks what the reviewer posts (ADR-0026, ADR-0046, ADR-0053, ADR-0101), against a stand-in gh that answers from
# canned comments and logs every call that changes something. Run from anywhere:
# .github/factory/test-post-review.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "api repos/o/r/issues/5/comments"*) answer comments.json ;;
ROUTES

review() { # review <heading> <sha>: the main comment post-review.sh writes
  printf '<!-- factory-review -->\n### Factory review: %s\n\nSome findings.\n\n<sub>Commit %s, reviewed by the factory'"'"'s reviewer agent (ADR-0026). It never approves; the owner merges.</sub>\n' "$1" "$2"
}
nudge() { printf '<!-- factory-review-changes -->\nRe-reviewed %s: ✋ changes needed.\n' "$1"; }

# run <name> <verdict> <sha> [comment JSON...]: posts a review of commit <sha> on #5, whose
# comments are the given ones. The reviewer reports one blocking finding for `changes`, none for
# `ready`; post_result posts any structured output.
run() {
  local name=$1 verdict=$2
  shift 2
  post_result "$name" "$(jq -n --argjson b "$([ "$verdict" = changes ] && echo 1 || echo 0)" '{blocking: $b, review: "Some findings."}')" "$@"
}
post_result() { # post_result <name> <RESULT> <sha> [comment JSON...]
  CASE="$work/$1"
  mkdir -p "$CASE"
  : >"$CASE/calls"
  : >"$CASE/output"
  local out=$CASE/output
  local result=$2 sha=$3
  shift 3
  jq -s . <<<"${*:-}" >"$CASE/comments.json"
  GH_FIXTURES=$CASE GH=$work/gh GITHUB_REPOSITORY=o/r PR=5 SHA=$sha GITHUB_SERVER_URL=https://github.com \
    GITHUB_OUTPUT=$out RESULT=$result FACTORY=${FACTORY:-false} \
    "$here/post-review.sh" >/dev/null || fail "$CASE: post-review.sh exited $?"
  calls=$(cat "$CASE/calls")
  output=$(cat "$CASE/output")
}
comment() { # comment <id> <body> [login]
  jq -nc --argjson id "$1" --arg b "$2" --arg u "${3:-github-actions[bot]}" '{id: $id, user: {login: $u}, body: $b}'
}
has() { case "$calls" in *"$1"*) ;; *) return 1 ;; esac }
posts() { grep -c '^pr comment' <<<"$calls" || true; }

old=1111111aaaa
new=2222222bbbb

run first-changes changes "$new"
has "pr comment 5 -R o/r --body <!-- factory-review -->" || fail "a first review is a new comment"
[ "$(posts)" = 1 ] || fail "a first review posts nothing else, even asking for changes"

run rereview-changes changes "$new" "$(comment 10 "$(review '✅ Ready for you' "$old")")"
has "api -X PATCH repos/o/r/issues/comments/10" || fail "a re-review edits the review in place"
has "<!-- factory-review-changes -->"$'\n'"Re-reviewed 2222222: ✋ changes needed. See [the factory review](https://github.com/o/r/pull/5#issuecomment-10)" ||
  fail "a re-review asking for changes posts a short new comment that links the review: [$calls]"
[ "$(posts)" = 1 ] || fail "a re-review posts only the short comment"

# A later workflow comment that opens with the marker (the agent's text, say) never takes the
# review's place: the mergers read the first one (merge-gates.sh), so that one is edited.
run rereview-first changes "$new" "$(comment 10 "$(review '✋ Changes needed' "$old")")" \
  "$(comment 12 "$(review '✅ Ready for you' "$new")")"
has "api -X PATCH repos/o/r/issues/comments/10" || fail "with two marker comments, the first is edited: [$calls]"
! has "repos/o/r/issues/comments/12" || fail "the later marker comment is left alone: [$calls]"

run rereview-changes-again changes "$new" "$(comment 10 "$(review '✋ Changes needed' "$old")")" "$(comment 11 "$(nudge 1111111)")"
has "api -X DELETE repos/o/r/issues/comments/11" || fail "the earlier short comment is deleted"
[ "$(posts)" = 1 ] || fail "a changes re-review of a new commit posts a fresh short comment"

run rereview-ready ready "$new" "$(comment 10 "$(review '✋ Changes needed' "$old")")" "$(comment 11 "$(nudge 1111111)")"
has "api -X PATCH repos/o/r/issues/comments/10" || fail "a ready re-review edits the review"
has "api -X DELETE repos/o/r/issues/comments/11" || fail "a ready re-review deletes the stale short comment"
[ "$(posts)" = 0 ] || fail "a ready re-review posts nothing new"

run same-commit changes "$old" "$(comment 10 "$(review '✋ Changes needed' "$old")")" "$(comment 11 "$(nudge 1111111)")"
has "api -X PATCH repos/o/r/issues/comments/10" || fail "a repeat review still edits the review"
! has "DELETE" || fail "a repeat of the same verdict on the same commit keeps its short comment"
[ "$(posts)" = 0 ] || fail "a repeat of the same verdict on the same commit posts nothing new"

run same-commit-flip changes "$old" "$(comment 10 "$(review '✅ Ready for you' "$old")")"
[ "$(posts)" = 1 ] || fail "the same commit, now asking for changes after ready, posts a short comment"

run others changes "$new" "$(comment 9 "$(review '✅ Ready for you' "$old")" someone)" \
  "$(comment 12 "$(nudge 1111111)" someone)" "$(comment 10 "$(review '✅ Ready for you' "$old")")"
has "issues/comments/10" || fail "the workflow's own review is the one edited"
! has "issues/comments/9" || fail "someone else's lookalike review is left alone"
! has "issues/comments/12" || fail "someone else's lookalike short comment is left alone"

# Nothing that reads the main review may mistake the short comment for it: the sweeper, review.yml
# and rework.yml all find the review with startswith("<!-- factory-review -->").
case "$(nudge abc)" in "<!-- factory-review -->"*) fail "the short comment's marker starts like the review's" ;; esac

# The verdict follows the blocking findings (ADR-0053), whatever the count says.
result() { jq -n --argjson b "$1" --arg r "$2" '{blocking: $b, review: $r}'; }
findings=$'**Findings**\n1. **minor**: `a.ts:1` could be clearer.\n2. **minor**: `b.ts:2` too.'
blocker=$'**Findings**\n1. **minor**: `a.ts:1` could be clearer.\n2. **blocking**: A01 `b.ts:2` leaks rows.'

post_result counted-ready "$(result 0 "$findings")" "$new"
has "### Factory review: ✅ Ready for you" || fail "minor findings only are ready: [$calls]"
[ "$output" = $'verdict=ready\nminor=2' ] || fail "ready and the minor findings' count are written to GITHUB_OUTPUT: [$output]"

post_result counted-changes "$(result 1 "$blocker")" "$new"
has "### Factory review: ✋ Changes needed" || fail "a blocking finding needs changes"
[ "$output" = $'verdict=changes\nminor=1' ] || fail "changes and the minor findings' count are written to GITHUB_OUTPUT: [$output]"

post_result undercounted "$(result 0 "$blocker")" "$new"
has "### Factory review: ✋ Changes needed" || fail "a finding marked blocking needs changes even when the count says 0"
[ "${output%%$'\n'*}" = verdict=changes ] || fail "an undercount still records changes: [$output]"

post_result unmarked "$(result 2 "$findings")" "$new"
[ "${output%%$'\n'*}" = verdict=changes ] || fail "a blocking count needs changes even without markers: [$output]"

post_result prose "$(result 0 $'**Findings**\nNone.\n\nNothing here is **blocking** the merge.')" "$new"
[ "$output" = $'verdict=ready\nminor=0' ] || fail "the word blocking in prose isn't a finding, nor a missing list a minor one: [$output]"

# Follow-ups are for the owner to file, not findings: they start no minor rework pass.
post_result follow-ups "$(result 0 $'**Findings**\nNone.\n\n**Follow-ups**\n- **Plain reset message**: `Page.tsx:9` shows "Invalid token".\n- **Split the bucket**: `h.ts:51` shares it.')" "$new"
[ "$output" = $'verdict=ready\nminor=0' ] || fail "follow-ups count as no finding: [$output]"

# Nits are optional (ADR-0101): never counted as minor, so they start no pass and no ticket.
post_result nits "$(result 0 $'**Findings**\n1. **minor**: `a.ts:1` leaks a timer.\n2. **nit**: `b.ts:2` reads better as `count`.')" "$new"
[ "$output" = $'verdict=ready\nminor=1' ] || fail "a nit isn't a minor finding: [$output]"

# A minor finding marked (no ticket) still gets its passes before the merge (ADR-0106).
post_result no-ticket "$(result 0 $'**Findings**\n1. **minor** (no ticket): `a.ts:1` pins a config.')" "$new"
[ "$output" = $'verdict=ready\nminor=1' ] || fail "a no-ticket finding is still minor: [$output]"

# On the owner's pull requests, a ready review with minor findings posts a short new comment for
# Auto-fix (ADR-0101), numbered, up to three in a row (ADR-0104); the factory's get Rework's minor
# pass instead.
minor_nudge() { # minor_nudge <sha> [pass]: the short minor comment; without a pass, as before passes were numbered
  printf '<!-- factory-review-minor -->\nReviewed %s: ✅ ready, with 1 minor finding(s)%s.\n' "$1" "${2:+ to fix before merging (Auto-fix pass $2 of 3)}"
}
ready_minor() { # ready_minor <sha> [pass]: a ready review with a minor finding, and the pass it recorded
  printf '<!-- factory-review -->\n### Factory review: ✅ Ready for you\n\n**Findings**\n1. **minor**: `a.ts:1` x.\n\n<sub>Commit %s, reviewed</sub>\n%s' "$1" "${2:+<!-- factory-review-pass $2 -->}"
}

post_result minor-first "$(result 0 "$findings")" "$new"
has "<!-- factory-review-minor -->"$'\n'"Reviewed 2222222: ✅ ready, with 2 minor finding(s) to fix before merging (Auto-fix pass 1 of 3). See [the factory review](https://github.com/o/r/pull/5)" ||
  fail "a first ready review with minor findings posts the short minor comment: [$calls]"
[ "$(posts)" = 2 ] || fail "a first review with minor findings posts the review and the short comment"
has "reviewed by the factory's reviewer agent (ADR-0026). It never approves; the owner merges.</sub>"$'\n'"<!-- factory-review-pass 1 -->" ||
  fail "the review records its pass on a hidden last line: [$calls]"

post_result minor-after-changes "$(result 0 "$findings")" "$new" "$(comment 10 "$(review '✋ Changes needed' "$old")")" "$(comment 11 "$(nudge 1111111)")"
has "api -X DELETE repos/o/r/issues/comments/11" || fail "the changes comment goes when the review turns ready"
has "<!-- factory-review-minor -->"$'\n'"Reviewed 2222222: ✅ ready, with 2 minor finding(s) to fix before merging (Auto-fix pass 1 of 3). See [the factory review](https://github.com/o/r/pull/5#issuecomment-10)" ||
  fail "a ready re-review with minor findings after changes starts at pass 1 and links the review: [$calls]"

post_result minor-again "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old")")" "$(comment 11 "$(minor_nudge 1111111 1)")"
has "api -X DELETE repos/o/r/issues/comments/11" || fail "the earlier minor comment is deleted"
has "(Auto-fix pass 2 of 3)" || fail "the next ready review with minor findings posts a fresh comment, pass 2: [$calls]"
[ "$(posts)" = 1 ] || fail "a re-review with minor findings posts only the fresh minor comment: [$calls]"

post_result minor-third "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old")")" "$(comment 11 "$(minor_nudge 1111111 2)")"
has "(Auto-fix pass 3 of 3)" || fail "pass 2 is followed by pass 3: [$calls]"

post_result minor-capped "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old")")" "$(comment 11 "$(minor_nudge 1111111 3)")"
has "api -X DELETE repos/o/r/issues/comments/11" || fail "the third minor comment is deleted when capped"
[ "$(posts)" = 0 ] || fail "after three passes in a row, the next review posts nothing: what's left waits for the follow-up ticket, or is marked (no ticket): [$calls]"

post_result minor-capped-records "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old" 3)")"
has "<!-- factory-review-pass 4 -->" || fail "a capped review still records its pass, past the cap: [$calls]"
[ "$(posts)" = 0 ] || fail "a review recorded as pass 3 caps the next one: [$calls]"

post_result minor-after-cap "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old" 4)")"
[ "$(posts)" = 0 ] || fail "the review after a capped one, which left no minor comment, stays capped: [$calls]"
has "<!-- factory-review-pass 4 -->" || fail "past the cap the recorded pass stops growing: [$calls]"

post_result minor-recorded "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old" 1)")"
has "(Auto-fix pass 2 of 3)" || fail "the pass recorded in the review counts, with no minor comment: [$calls]"

post_result minor-rerun "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$new" 2)")"
has "<!-- factory-review-pass 2 -->" || fail "a re-run on the same commit keeps its pass: [$calls]"

post_result minor-reset "$(result 0 "$findings")" "$new" "$(comment 10 "$(review '✋ Changes needed' "$old")"$'\n<!-- factory-review-pass 3 -->')"
has "(Auto-fix pass 1 of 3)" || fail "a review that wasn't ready starts the run again: [$calls]"

post_result clean-no-pass "$(result 0 $'**Findings**\nNone.')" "$new" "$(comment 10 "$(ready_minor "$old" 2)")"
! has "factory-review-pass" || fail "a review without minor findings records no pass: [$calls]"

post_result minor-unnumbered "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old")")" "$(comment 11 "$(minor_nudge 1111111)")"
has "(Auto-fix pass 2 of 3)" || fail "a minor comment from before the passes were numbered counts as pass 1: [$calls]"

post_result minor-no-comment "$(result 0 "$findings")" "$new" "$(comment 10 "$(ready_minor "$old")")"
has "(Auto-fix pass 2 of 3)" || fail "a ready review with minor findings but no minor comment (deleted by hand) counts as pass 1: [$calls]"

post_result minor-after-clean "$(result 0 "$findings")" "$new" "$(comment 10 "$(review '✅ Ready for you' "$old")")"
[ "$(posts)" = 1 ] || fail "a ready review without minor findings before doesn't use up the pass: [$calls]"

post_result minor-same-commit "$(result 0 "$findings")" "$old" "$(comment 10 "$(ready_minor "$old")")" "$(comment 11 "$(minor_nudge 1111111)")"
! has "DELETE" || fail "a repeat on the same commit keeps its minor comment"

FACTORY=true post_result minor-factory "$(result 0 "$findings")" "$new"
! has "factory-review-minor" || fail "the factory's own pull requests get Rework's minor pass, not the comment: [$calls]"

post_result nit-only "$(result 0 $'**Findings**\n1. **nit**: `b.ts:2` reads better.')" "$new"
! has "factory-review-minor" || fail "nits alone post no minor comment"

case "$(minor_nudge abc)" in "<!-- factory-review -->"*) fail "the minor comment's marker starts like the review's" ;; esac

CASE="$work/bad" && mkdir -p "$CASE" && echo '[]' >"$CASE/comments.json"
for bad in '{"verdict":"ready","review":""}' '{"blocking":-1,"review":""}' '{"blocking":1.5,"review":""}' '{"blocking":"1","review":""}'; do
  if GH_FIXTURES=$CASE GH=$work/gh GITHUB_REPOSITORY=o/r PR=5 SHA=$new RESULT=$bad \
    "$here/post-review.sh" 2>/dev/null; then
    fail "a result without a whole, non-negative blocking count fails: $bad"
  fi
done

finish "All review comment cases pass."
