#!/usr/bin/env bash
# Checks which minor findings (ADR-0101) and which Follow-ups a merged pull request's review files,
# against a stand-in gh that answers from canned comments and issues and logs every call that
# changes something. Run from anywhere: .github/factory/test-file-review-follow-up.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "api repos/o/r/issues/5/comments"*) answer comments.json ;;
  "issue list -R o/r --label review-follow-up --state all --search \"Review follow-ups from #5\" in:title"* | \
    "issue list -R o/r --label review-follow-up --state all --search \"Follow-ups suggested by the review of #5\" in:title"*)
    answer issues.json ;;
  "issue create"*) record; echo https://github.com/o/r/issues/90 ;;
  "issue view 541 -R o/r --json state"*) answer spec-state.json ;;
  "api repos/o/r/issues/90 "*) echo 7090 ;;
  "api --method POST repos/o/r/issues/541/sub_issues"*) record; [ ! -f "$GH_FIXTURES/link-fails" ] || exit 1 ;;
ROUTES

head=2222222bbbb
# review <sha> <findings...>: a review comment of commit <sha>, with $FOLLOWUPS (lines) as its
# **Follow-ups** when set.
review() {
  local sha=$1 followups=''
  shift
  [ -z "${FOLLOWUPS:-}" ] || followups=$(printf '**Follow-ups**\n%s' "$FOLLOWUPS")$'\n\n'
  printf '<!-- factory-review -->\n### Factory review: ✅ Ready for you\n\nWhat it does.\n\n**Findings**\n%s\n\n%s**OWASP Top 10**\n- A01 - Broken Access Control: nothing found.\n\n<sub>Commit %s, reviewed by the factory'"'"'s reviewer agent (ADR-0026). It never approves; the owner merges.</sub>\n' \
    "$(printf '%s\n' "$@")" "$followups" "$sha"
}
comment() { jq -nc --arg b "$1" --arg u "${2:-github-actions[bot]}" '{user: {login: $u}, body: $b}'; }

# run <name> <issues JSON> [comment JSON...]: runs the script on merged #5 at $head.
run() {
  CASE="$work/$1"
  mkdir -p "$CASE"
  : >"$CASE/calls"
  printf '%s\n' "$2" >"$CASE/issues.json"
  [ -z "${SPEC_STATE:-}" ] || jq -n --arg s "$SPEC_STATE" '{state: $s}' >"$CASE/spec-state.json"
  shift 2
  jq -s . <<<"${*:-}" >"$CASE/comments.json"
  out=$(GH_FIXTURES=$CASE GH=$work/gh GITHUB_REPOSITORY=o/r PR=5 SHA=$head BASE_REF=${BASE_REF:-main} \
    "$here/file-review-follow-up.sh" 2>&1) || fail "$CASE: the script exited $?"
  calls=$(cat "$CASE/calls")
}
created() { grep -c '^issue create' <<<"$calls" || true; }

run minor '[]' "$(comment "$(review "$head" \
  '1. **blocking**: `a.ts:1` the owner merged over this.' \
  '2. **minor**: `b.ts:2` leaks a timer.' \
  '   Clear it in the cleanup.' \
  '3. **nit**: `c.ts:3` reads better as `count`.' \
  '4. **minor**: A09 - Security Logging and Alerting Failures: `d.ts:4` logs the email.')")"
expect "one ticket" 1 "$(created)"
expect_in "titled after the pull request" "$calls" "--title Review follow-ups from #5 --label review-follow-up --body"
expect_in "the first minor finding, renumbered, with its continuation" "$calls" $'1. **minor**: `b.ts:2` leaks a timer.\n   Clear it in the cleanup.'
expect_in "the second minor finding, renumbered" "$calls" $'2. **minor**: A09 - Security Logging and Alerting Failures: `d.ts:4` logs the email.'
case "$calls" in *"a.ts:1"* | *"c.ts:3"*) fail "blocking findings and nits aren't filed: [$calls]" ;; esac
case "$calls" in *"--label ready"*) fail "the ticket waits for the owner's ready label: [$calls]" ;; esac
expect_in "it names the commit" "$calls" "(commit 2222222)"

case "$calls" in *"It also listed"*) fail "with nothing marked no ticket, the ticket mentions none: [$calls]" ;; esac

run none '[]' "$(comment "$(review "$head" '1. **nit**: `c.ts:3` x.')")"
expect "nits alone file nothing" 0 "$(created)"

# ADR-0107: a minor finding marked (no ticket) is fixed before the merge like any, but not filed.
run no-ticket '[]' "$(comment "$(review "$head" \
  '1. **minor** (no ticket): `e.ts:5` pins a config nobody will change.' \
  '   Add a type test.' \
  '2. **minor**: `b.ts:2` leaks a timer.')")"
expect "one ticket" 1 "$(created)"
expect_in "the unmarked minor finding, renumbered" "$calls" $'1. **minor**: `b.ts:2` leaks a timer.'
case "$calls" in *"e.ts:5"* | *"Add a type test"*) fail "a no-ticket finding and its continuation aren't filed: [$calls]" ;; esac
expect_in "the ticket counts what it left out" "$calls" "It also listed 1 marked (no ticket)"

run bold-no-ticket '[]' "$(comment "$(review "$head" '1. **minor** **(no ticket)**: `e.ts:5` x.' '2. **minor**: `b.ts:2` y.')")"
case "$calls" in *"e.ts:5"*) fail "a bold mark counts too: [$calls]" ;; esac
expect_in "and is counted" "$calls" "It also listed 1 marked (no ticket)"

run all-no-ticket '[]' "$(comment "$(review "$head" '1. **minor** (no ticket): `e.ts:5` x.' '2. **nit**: `c.ts:3` y.')")"
expect "only no-ticket findings file nothing" 0 "$(created)"
expect_in "it says why" "$out" "1 marked no ticket"

run stale '[]' "$(comment "$(review 1111111aaaa '1. **minor**: `b.ts:2` x.')")"
expect "a review of an earlier commit files nothing" 0 "$(created)"

run unreviewed '[]'
expect "no review files nothing" 0 "$(created)"

run lookalike '[]' "$(comment "$(review "$head" '1. **minor**: `b.ts:2` x.')" someone)"
expect "someone else's lookalike review files nothing" 0 "$(created)"

run again '[{"number": 40, "title": "Review follow-ups from #5"}]' "$(comment "$(review "$head" '1. **minor**: `b.ts:2` x.')")"
expect "a rerun files nothing twice" 0 "$(created)"
expect_in "it says where they are" "$out" "#40"

run other-pr '[{"number": 41, "title": "Review follow-ups from #50"}]' "$(comment "$(review "$head" '1. **minor**: `b.ts:2` x.')")"
expect "another pull request's ticket doesn't count" 1 "$(created)"
case "$calls" in *"issue list"*) fail "the rerun check searches each title, never lists every issue: [$calls]" ;; esac

# A review's Follow-ups: filed as an issue of their own, apart from the minor findings, so none is
# lost when the pull request merges; the owner decides which to build.
split=$'- **Split it**: `c.ts:3` a follow-up, not a finding.\n  Move it to its own module.\n- **A §8 row**: `docs/architecture.md:9` when users pass 100.'
run followups-alone '[]' "$(comment "$(FOLLOWUPS=$split review "$head" 'None.')")"
expect "Follow-ups alone: one issue" 1 "$(created)"
expect_in "titled for them" "$calls" "--title Follow-ups suggested by the review of #5 --label review-follow-up --body"
expect_in "the first, renumbered, with its continuation" "$calls" $'1. **Split it**: `c.ts:3` a follow-up, not a finding.\n  Move it to its own module.'
expect_in "the second, renumbered" "$calls" $'2. **A §8 row**: `docs/architecture.md:9` when users pass 100.'
case "$calls" in *"--label ready"* | *"OWASP"* | *"A01"*) fail "Follow-ups wait for the owner, and the OWASP list isn't one: [$calls]" ;; esac

run followups-and-minor '[]' "$(comment "$(FOLLOWUPS=$split review "$head" '1. **minor**: `b.ts:2` leaks a timer.')")"
expect "Follow-ups beside a minor finding: two issues" 2 "$(created)"
expect_in "the findings' issue" "$calls" "--title Review follow-ups from #5"
case "$(grep -A3 'Review follow-ups from #5' <<<"$calls")" in *"Split it"*) fail "the findings' issue holds no Follow-ups: [$calls]" ;; esac

run followups-again '[{"number": 42, "title": "Follow-ups suggested by the review of #5"}]' \
  "$(comment "$(FOLLOWUPS=$split review "$head" '1. **minor**: `b.ts:2` x.')")"
expect "a rerun files the Follow-ups once" 1 "$(created)"
expect_in "and says where they are" "$out" "#42"

BASE_REF=batch/541 SPEC_STATE=OPEN run followups-batch '[]' "$(comment "$(FOLLOWUPS=$split review "$head" 'None.')")"
case "$calls" in *sub_issues*) fail "Follow-ups are another change: they never join the Batch: [$calls]" ;; esac
expect_in "but say their code is on the Batch branch until it merges" "$calls" \
  "Filed from a pull request into batch/541: the code these name is on that branch until its Batch merges"

# A pull request into a Batch whose Spec is open: the ticket joins the Batch as a sub-issue of the
# Spec, so it builds on batch/<spec>, where the code its findings name is (retro #582).
minor=$(comment "$(review "$head" '1. **minor**: `b.ts:2` x.')")
BASE_REF=batch/541 SPEC_STATE=OPEN run batch '[]' "$minor"
expect "into an open Batch: one ticket" 1 "$(created)"
expect_in "made a sub-issue of the Spec" "$calls" "api --method POST repos/o/r/issues/541/sub_issues -F sub_issue_id=7090"
expect_in "saying so in its body" "$calls" "Filed from a pull request into batch/541: it builds there, as a Ticket of #541."
expect_in "and in the log" "$out" "#90 joins #541's Batch."
for case in "main|main|OPEN" "a merged Batch|batch/541|CLOSED" "a branch only named like one|batch/541-x|OPEN"; do
  IFS='|' read -r what ref state <<<"$case"
  BASE_REF=$ref SPEC_STATE=$state run "standalone-${ref//\//-}-$state" '[]' "$minor"
  expect "$what: one ticket" 1 "$(created)"
  case "$calls" in *sub_issues* | *"Filed from a pull request into batch"*) fail "$what: filed standalone, not in a Batch: [$calls]" ;; esac
done
# A link GitHub refuses: the ticket stays filed, and join-batch.sh's error names it and the Spec.
mkdir -p "$work/link-fails" && touch "$work/link-fails/link-fails"
echo '{"state":"OPEN"}' >"$work/link-fails/spec-state.json"
echo '[]' >"$work/link-fails/issues.json"
jq -s . <<<"$minor" >"$work/link-fails/comments.json"
status=0
out=$(GH_FIXTURES=$work/link-fails GH=$work/gh GITHUB_REPOSITORY=o/r PR=5 SHA=$head BASE_REF=batch/541 \
  "$here/file-review-follow-up.sh" 2>&1) || status=$?
expect "a failed link fails the run" 1 "$status"
expect_in "naming the issue and the Spec" "$out" "::error::#90 was filed for #541's Batch but couldn't be made its sub-issue"

finish "All review follow-up cases pass."
