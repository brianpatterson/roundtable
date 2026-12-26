#!/usr/bin/env bash
# shellcheck disable=SC2015 # `check && pass || fail`: fail runs when either half fails, as a test wants
# Checks attempt.sh, the attempt the CI fixer, Rework and the conflict resolver each make on a
# factory pull request (ADR-0028, ADR-0037, ADR-0053, ADR-0058): which attempt it is and when it
# goes to a human (next), and how what the agent pushed is judged and reported (report), against a
# stand-in gh that answers from canned JSON. Run from anywhere: .github/factory/test-attempt.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "api repos/o/r/compare/"*) answer compare.json ;;
  "api repos/o/r/issues/7/comments"*) answer comments.json ;;
  "api repos/o/r/actions/runs?head_sha=abc&event=pull_request"*) answer runs.json ;;
  "run rerun "*) case " ${REFUSE_RERUN:-} " in *" $3 "*) refuse ;; esac; record ;;
  "pr comment"* | "issue comment"*) printf '%s\n' "$*" >>"$GH_FIXTURES/comments" ;;
  "pr view 7 -R o/r --json body"*) answer body.json ;;
  "pr edit 7 -R o/r --body-file "*) record; cp "${@: -1}" "$GH_FIXTURES/published" ;;
  "pr view 7 -R o/r --json state"*) answer pr.json ;;
  "pr view"*) [ "${HEAD_NOW:-abc}" != unreadable ] || refuse; echo "${HEAD_NOW:-abc}" ;;
  "issue edit 7 "*) [ -z "${REFUSE_LABEL:-}" ] || refuse; record ;;
ROUTES
said() { grep -qF -- "$1" "$work/comments"; }
# A Hand-over (ADR-0094): the label, and a comment that mentions the Owner. Neither, for `! labeled`.
labeled() { grep -q "issue edit 7 -R o/r --add-label needs-human" "$work/calls" && said "@o, "; }

# --- next ---

# pr [labels JSON] [fork] [state] [later commits' authors JSON]: pull request #7 at commit abc,
# whose last human commit (o's) is from 10:00; the factory's own commits after it don't reset the
# count. Each later commit is from 12:30, after the late comments.
pr() {
  jq -n --argjson l "${1:-[\"factory\"]}" --argjson f "${2:-false}" --arg s "${3:-OPEN}" \
    --argjson later "${4:-[]}" \
    '{state: $s, headRefOid: "abc", isCrossRepository: $f, labels: ($l | map({name: .})),
      commits: ([{committedDate: "2026-11-20T10:00:00Z", authors: [{login: "o"}]},
                 {committedDate: "2026-11-20T11:00:00Z", authors: [{login: "claude[bot]"}]}]
                + ($later | map({committedDate: "2026-11-20T12:30:00Z", authors: .})))}' >"$work/pr.json"
}
# comments <marker@time>...: the bot's marked comments on #7; "someone:" before one makes it another
# user's.
comments() {
  local c user body
  for c in "$@"; do
    user="github-actions[bot]"
    case "$c" in someone:*) user=someone c=${c#someone:} ;; esac
    body="${c%@*}"$'\n### An attempt'
    jq -nc --arg u "$user" --arg b "$body" --arg t "${c##*@}" '{user: {login: $u}, body: $b, created_at: $t}'
  done | jq -s . >"$work/comments.json"
}
next() { # next <kind>, with EXPECT_SHA, MAIN or PASS set before it if needed: prints its answer
  : >"$work/calls"
  : >"$work/comments"
  GH=$work/gh GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o "$here/attempt.sh" next "$1" 7 2>/dev/null
}
ci='<!-- factory-ci-fix -->'
rw='<!-- factory-rework -->'
minor=$'<!-- factory-rework -->\n<!-- factory-rework-minor -->'
late=2026-11-20T12:00:00Z early=2026-11-20T09:00:00Z

pr
comments
expect "a factory pull request's first CI fix" 1 "$(next ci-fix)"
expect "and its first rework" 1 "$(next rework)"
pr '["autofix"]'
expect "the CI fixer also takes a pull request labeled autofix" 1 "$(next ci-fix)"
expect "Rework doesn't" "" "$(next rework)"
pr '["enhancement"]'
expect "a pull request that's neither isn't tried" "" "$(next ci-fix)"
pr '["factory","needs-human"]'
expect "one waiting for a human isn't tried" "" "$(next ci-fix)"
pr '["factory"]' true
expect "nor one from a fork" "" "$(next rework)"
pr '["factory"]' false CLOSED
expect "nor a closed one" "" "$(next ci-fix)"
pr
expect "nor one that moved past the commit the run was for" "" "$(EXPECT_SHA=def next ci-fix)"
expect "the commit the run was for is fine" 1 "$(EXPECT_SHA=abc next ci-fix)"

comments "$ci@$late"
expect "one fix since the owner's last push makes the next the second" 2 "$(next ci-fix)"
expect "another kind's comments don't count" 1 "$(next rework)"
comments "$ci@$early" "$ci@$early"
expect "fixes before the owner's last push don't count" 1 "$(next ci-fix)"
comments "someone:$ci@$late" "someone:$ci@$late"
expect "nor anyone else's comments" 1 "$(next ci-fix)"
comments "$ci@$late"
pr '["factory"]' false OPEN '[[{"login":""}]]'
expect "merge-main's commit (an author with no login) doesn't reset the count" 2 "$(next ci-fix)"
pr '["factory"]' false OPEN '[[{"login":"github-actions[bot]"}]]'
expect "nor does another bot's" 2 "$(next ci-fix)"
pr '["factory"]' false OPEN '[[{"login":"o"},{"login":""}]]'
expect "the owner's commit with a co-author who has no login does" 1 "$(next ci-fix)"
pr
comments "$ci@$late" "$ci@$late"
expect "two fixes: over to a human" limit "$(next ci-fix)"
labeled || fail "two fixes label the pull request needs-human"
said "@o, the factory tried to fix CI twice" || fail "and say why, to the Owner"

comments "$minor@$late" "$rw@$late"
expect "the minor pass doesn't count against the two reworks" 2 "$(next rework)"
comments "$rw@$late" "$rw@$late"
expect "two reworks: over to a human" limit "$(next rework)"
said "reworked this pull request twice" || fail "and the hand-over names the rework"
expect "a minor pass, once two reworks are spent, is still the one pass" minor "$(PASS=minor next rework)"
comments "$minor@$late"
expect "one minor pass per human push" spent "$(PASS=minor next rework)"
! labeled || fail "a spent minor pass doesn't go to a human"
comments "$minor@$early"
expect "a minor pass before the owner's last push doesn't count" minor "$(PASS=minor next rework)"

comments "<!-- factory-conflict --> main at m1@$late" "<!-- factory-conflict --> main at m1@$late"
expect "two attempts against this main: over to a human" limit "$(MAIN=m1 next conflict)"
said "resolve this pull request's conflict with main (at m1)" || fail "and the hand-over names main's commit"
expect "attempts against an older main don't count" 1 "$(MAIN=m2 next conflict)"

# --- report ---

compare() { # compare <behind_by> [file JSON objects…]: what GitHub answers; none at all with "fails"
  if [ "$1" = fails ]; then rm -f "$work/compare.json"; return; fi
  local behind=$1
  shift
  local files
  files=$(IFS=,; echo "[$*]")
  jq -n --argjson b "$behind" --argjson f "$files" --argjson a "${AHEAD:-1}" '{ahead_by: $a, behind_by: $b, files: $f}' >"$work/compare.json"
}
nopatch() { # nopatch <name> <changes>: a file GitHub shows no diff for
  jq -nc --arg n "$1" --argjson c "$2" '{filename: $n, changes: $c}'
}
file() { # file <name> [patch, with \n for newlines]
  jq -nc --arg n "$1" --arg p "$(printf '%b' "${2:-@@ -1 +1 @@\n+fine}")" '{filename: $n, patch: $p, changes: 1}'
}
status=0
report() { # report <kind> <attempt> <agent result JSON or "">, with PASS set if needed: sets status
  : >"$work/calls"
  : >"$work/comments"
  status=0
  GH=$work/gh RESULT=$3 REASON='' PR=7 SHA=abc BRANCH=b MAIN=m1 ATTEMPT=$2 GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o \
    GITHUB_SERVER_URL=https://x GITHUB_RUN_ID=9 GITHUB_OUTPUT=$work/output \
    "$here/attempt.sh" report "$1" >/dev/null 2>&1 || status=$?
}
run() { report conflict "$@"; } # the resolver's cases
resolved='{"outcome":"resolved","summary":"Renumbered ADR-0057 to 0059."}'

compare 0 "$(file docs/adr/0059-a.md)"
run 1 "$resolved"
[ "$status" -eq 0 ] && ! labeled && said "merged main and pushed" || fail "a clean resolution is reported, unlabeled"
said "Renumbered ADR-0057 to 0059." || fail "the agent's summary is posted"
said "<!-- factory-conflict -->" && said "merging main at m1 into commit abc." || fail "the comment carries the marker and main's commit"

compare 1 "$(file docs/adr/0059-a.md)"
run 1 "$resolved"
labeled && said "isn't merged into the branch" || fail "a resolution without main in the branch goes to a human"

compare 0 "$(file README.md '@@ -1,3 +1,5 @@\n context\n+<<<<<<< HEAD\n+ours')"
run 1 "$resolved"
labeled && said "conflict markers" || fail "a merge with conflict markers goes to a human"

compare 0 "$(file README.md '@@ -1 +1 @@\n-<<<<<<< old\n+text with <<<<<<< inside')"
run 1 "$resolved"
! labeled || fail "markers only removed, or mid-line, aren't conflict markers"

compare 0 "$(file docs/a.md)" "$(file .github/workflows/ci.yml)"
run 1 "$resolved"
[ "$status" -eq 1 ] && labeled && said "whoever made the change" || fail "a change to .github/ fails the step and goes to a human"
! said "resolver" || fail "the protected-path message doesn't blame the resolver"
compare 0 "$(file CLAUDE.md)"
run 1 "$resolved"
[ "$status" -eq 1 ] || fail "a change to CLAUDE.md fails the step"
compare 0 "$(file .claude/settings.json)"
run 1 ''
[ "$status" -eq 1 ] && labeled || fail "a crashed run that pushed to .claude/ still fails the step and goes to a human"

compare 0
run 1 ''
[ "$status" -eq 0 ] && ! labeled && said "the next one retries" || fail "a first crash is left for the retry, unlabeled"
said "stopped without a summary" || fail "a crash says it stopped without a summary"
run 2 ''
labeled && said "failed twice" || fail "a second crash goes to a human"

run 1 '{"outcome":"needs-human","summary":"Both sides changed the same rule."}'
labeled && said "over to you" && said "Both sides changed the same rule." || fail "the agent's needs-human goes to a human with its reasons"

compare fails
run 1 "$resolved"
labeled && said "couldn't compare" || fail "a failed compare after a resolution goes to a human"
run 1 ''
labeled && said "couldn't compare" || fail "a failed compare after a crash goes to a human, not to a retry"
echo '{"message":"Not Found"}' >"$work/compare.json"
run 1 "$resolved"
labeled && said "couldn't compare" || fail "an answer without behind_by counts as a failed compare"

compare 0 "$(file docs/a.md)"
run 1 "{\"outcome\":\"resolved\",\"summary\":\"key ghp_$(printf 'a%.0s' {1..36})\"}"
said "withheld" && ! said "ghp_" || fail "a summary with a credential is withheld"

# The agent pushed, then crashed before answering: the push is checked all the same, since the
# pull request no longer conflicts and no later run would look at it.
compare 0 "$(file docs/a.md)"
HEAD_NOW=def run 1 ''
! labeled && said "merged main and pushed" && said "stopped without answering" ||
  fail "a crash after a clean push counts as resolved, saying so"
compare 0 "$(file README.md '@@ -1 +1,2 @@\n+>>>>>>> main')"
HEAD_NOW=def run 1 ''
labeled && said "conflict markers" || fail "a crash after a push with conflict markers goes to a human"
compare 1 "$(file docs/a.md)"
HEAD_NOW=def run 1 ''
labeled && said "isn't merged" || fail "a crash after a push without main goes to a human"
compare 0 "$(file docs/a.md)"
HEAD_NOW=unreadable run 1 ''
! labeled && said "stopped without answering" || fail "an unreadable head counts as moved, so the push is checked"

# Files GitHub shows no diff for can't be checked for markers.
compare 0 "$(file docs/a.md)" "$(nopatch docs/big.md 4000)"
run 1 "$resolved"
labeled && said "showed no diff" || fail "a changed file without a patch goes to a human"
compare 0 "$(nopatch docs/adr/0059-a.md 0)"
run 1 "$resolved"
! labeled || fail "a pure rename, with no patch and no changes, is fine"
jq -n '{behind_by: 0, files: [range(300) | {filename: "f\(.).md", patch: "@@ -1 +1 @@\n+fine", changes: 1}]}' >"$work/compare.json"
run 1 "$resolved"
labeled && said "showed no diff" || fail "a compare listing 300 files counts as unchecked"
compare 0 "$(nopatch docs/big.md 4000)"
run 1 ''
! labeled && said "the next one retries" || fail "a crash that pushed nothing isn't judged on the pull request's own files"

# 300 files is the compare's limit: protected paths past it can't be ruled out, even when the agent
# pushed nothing.
jq -n '{behind_by: 0, files: [range(300) | {filename: "f\(.).md", patch: "@@ -1 +1 @@\n+fine", changes: 1}]}' >"$work/compare.json"
run 1 ''
labeled && said "wasn't checked for changes to the factory's own rules" ||
  fail "a crash that pushed nothing still goes to a human when protected paths can't be ruled out"

# The CI fixer.
compare 0 "$(file apps/web/a.ts)"
report ci-fix 1 '{"outcome":"fixed","summary":"Fixed the flaky test."}'
[ "$status" -eq 0 ] && ! labeled && said "### CI fix, attempt 1 of 2: pushed a fix" || fail "a fix is reported, unlabeled"
said "<!-- factory-ci-fix -->" && said "for commit abc. ADR-0028." || fail "the fix's comment carries its marker, commit and ADR"
grep -qx "outcome=fixed" "$work/output" || fail "the outcome is written for the workflow"
# A rerun is the job's to make, not the agent's (whose token can't): every failed run on the commit,
# failed jobs only.
reran() { grep -c "^run rerun .* -R o/r --failed" "$work/calls" || true; }
runs() { # runs <id:conclusion>...: the commit's runs, as GitHub lists them
  printf '%s\n' "$@" | jq -R 'split(":") | {id: (.[0] | tonumber), conclusion: .[1]}' |
    jq -s '{workflow_runs: .}' >"$work/runs.json"
}
rerun='{"outcome":"rerun","summary":"A runner died."}'
runs 11:failure 12:success 13:failure
report ci-fix 2 "$rerun"
! labeled && said "re-ran the failed jobs" || fail "a rerun is reported, unlabeled"
expect "both failed runs are re-run, and only they" 2 "$(reran)"
grep -q "^run rerun 11 " "$work/calls" && grep -q "^run rerun 13 " "$work/calls" || fail "the failed runs are the ones re-run"
grep -qx "outcome=rerun" "$work/output" || fail "a rerun's outcome is written for the workflow"
REFUSE_RERUN=13 report ci-fix 1 "$rerun"
labeled && said "refused to re-run run(s) 13" || fail "a rerun GitHub refuses goes to a human, naming the run"
grep -q "^run rerun 11 " "$work/calls" || fail "a refusal doesn't stop the other reruns"
runs 12:success
report ci-fix 1 "$rerun"
labeled && said "nothing to re-run" && [ "$(reran)" -eq 0 ] || fail "a rerun with no failed run goes to a human"
rm -f "$work/runs.json"
report ci-fix 1 "$rerun"
labeled && said "couldn't list the commit's runs" || fail "a rerun whose runs can't be listed goes to a human"
runs 11:failure
HEAD_NOW=def report ci-fix 1 "$rerun"
! labeled && said "pushed a fix" && said "the new commit's checks decide" && [ "$(reran)" -eq 0 ] ||
  fail "a fixer that asked for a rerun but pushed is judged on its new commit, re-running nothing"
report ci-fix 1 '{"outcome":"reran","summary":"Trust me."}'
labeled && [ "$(reran)" -eq 0 ] || fail "the old answer, reran, isn't one the fixer can give"
compare 0 "$(file .github/workflows/ci.yml)"
report ci-fix 1 "$rerun"
[ "$status" -eq 1 ] && labeled && [ "$(reran)" -eq 0 ] || fail "a rerun asked for over a push to .github/ re-runs nothing"
compare 0 "$(file apps/web/a.ts)"
report ci-fix 1 '{"outcome":"needs-human","summary":"The test is right; the code is wrong."}'
labeled && said "couldn't fix it" || fail "the fixer's needs-human goes to a human"
said "@o, this pull request is yours now" && [ "$(grep -c "^issue comment\|^pr comment" "$work/comments")" -eq 1 ] ||
  fail "the attempt's one comment mentions the Owner"
REFUSE_LABEL=1 report ci-fix 1 '{"outcome":"needs-human","summary":"The test is right; the code is wrong."}'
[ "$status" -eq 1 ] && said "@o, this pull request is yours now" ||
  fail "a label GitHub refuses fails the step, but the comment that mentions the Owner is still posted"
report ci-fix 1 ''
labeled && said "The fixer stopped without a summary" || fail "a crashed fix goes to a human"
compare 0 "$(file .github/workflows/ci.yml)"
report ci-fix 1 '{"outcome":"fixed","summary":"Fixed CI."}'
[ "$status" -eq 1 ] && labeled && said "against commit abc" || fail "a fix that changes .github/ fails the step and goes to a human"
jq -n '{ahead_by: 1, behind_by: 0, files: [range(300) | {filename: "f\(.).md"}]}' >"$work/compare.json"
report ci-fix 1 '{"outcome":"fixed","summary":"Fixed CI."}'
labeled && said "couldn't check what it pushed" || fail "a fix that can't be checked goes to a human"

# Rework.
compare 0 "$(file apps/web/a.ts)"
report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
! labeled && said "### Rework, attempt 1 of 2: pushed changes" && said "answering the review of commit abc. ADR-0037, ADR-0053." ||
  fail "a rework that pushed is reported, unlabeled"
AHEAD=0 compare 0
report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
labeled && said "reported a fix but pushed no commits" || fail "a rework that claims a fix without commits goes to a human"
report rework 2 '{"outcome":"needs-human","summary":"The review is wrong."}'
labeled && said "over to you" || fail "the rework's needs-human goes to a human"
report rework 1 ''
labeled && said "The rework agent stopped without a summary" || fail "a crashed rework goes to a human"
PASS=minor report rework '' '{"outcome":"needs-human","summary":"Nothing worth changing."}'
! labeled && said "### Rework, minor findings: pushed nothing; the minor findings are yours" ||
  fail "a minor pass that pushes nothing leaves the findings to the owner, unlabeled"
said "<!-- factory-rework-minor -->" || fail "the minor pass's comment carries its marker, for next to count"
PASS=minor report rework '' ''
! labeled || fail "a crashed minor pass leaves the findings to the owner too"
compare 0 "$(file CLAUDE.md)"
PASS=minor report rework '' '{"outcome":"fixed","summary":"Tidied."}'
[ "$status" -eq 1 ] && labeled || fail "a minor pass that changes CLAUDE.md fails the step and goes to a human"

jq -n '{ahead_by: 1, behind_by: 0, files: [range(300) | {filename: "f\(.).md"}]}' >"$work/compare.json"
report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
labeled && said "### Rework, attempt 1 of 2: over to you" && said "wasn't checked for changes to the factory's own rules" &&
  grep -qx "outcome=unchecked" "$work/output" || fail "a rework that can't be checked goes to a human, as unchecked"

# A corrected description the agent left at BODY is published in its place (retro #281).
jq -n '{body: "Closes #5\n\nThe old description."}' >"$work/body.json"
newbody() { printf '%b' "$1" >"$work/pr-body.md"; rm -f "$work/published"; }
published() { [ -f "$work/published" ]; }
compare 0 "$(file apps/web/a.ts)"
newbody 'Closes #5\n\nThe new description.'
BODY=$work/pr-body.md report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
published && said "Updated the pull request's description." || fail "a rework's new description is published, saying so"
expect "the published description is the agent's" $'Closes #5\n\nThe new description.' "$(cat "$work/published")"
newbody 'The new description, without its first line.'
BODY=$work/pr-body.md report ci-fix 1 '{"outcome":"fixed","summary":"Fixed CI."}'
expect "the old Closes line is kept when the new description drops it" $'Closes #5\nThe new description, without its first line.' "$(cat "$work/published")"
newbody 'Closes #99\nAnother issue.'
BODY=$work/pr-body.md report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
expect "and replaces a Closes line naming another issue" $'Closes #5\nAnother issue.' "$(cat "$work/published")"
newbody 'Fixed the copy.'
PASS=minor BODY=$work/pr-body.md report rework '' '{"outcome":"needs-human","summary":"Only the description was stale."}'
published || fail "a minor pass that only corrects the description publishes it"
rm -f "$work/pr-body.md" "$work/published"
BODY=$work/pr-body.md report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
! published && ! said "description" || fail "no file at BODY leaves the description alone"
newbody "key ghp_$(printf 'a%.0s' {1..36})"
BODY=$work/pr-body.md report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
! published && said "withheld because it matched a credential pattern" || fail "a description with a credential isn't published"
rm -f "$work/published" "$work/pr-body.md"
echo secret >"$work/elsewhere"
ln -s "$work/elsewhere" "$work/pr-body.md"
BODY=$work/pr-body.md report rework 1 '{"outcome":"fixed","summary":"Renamed it."}'
! published && said "isn't a plain file" || fail "a link to another file isn't followed"
rm -f "$work/pr-body.md"
newbody 'Closes #5\nTidied.'
compare 0 "$(file .github/workflows/ci.yml)"
BODY=$work/pr-body.md report ci-fix 1 '{"outcome":"fixed","summary":"Fixed CI."}'
! published || fail "a push that changes the factory's files publishes no description"
compare 0 "$(file docs/a.md)"
BODY=$work/pr-body.md run 1 "$resolved"
! published || fail "the conflict resolver's description is renumber-adr-refs.sh's job, not this"
rm -f "$work/pr-body.md"

# What the agent left uncommitted ends the comment, whatever the kind and outcome (#854).
left=$'**The run ended with 1 file(s) changed but not committed**:\n\n~~~\n?? a.test.ts\n~~~'
compare 0 "$(file apps/web/a.ts)"
for kind in ci-fix rework conflict; do
  UNCOMMITTED=$left report "$kind" 1 '{"outcome":"needs-human","summary":"Out of turns."}'
  said "Out of turns." && said "?? a.test.ts" || fail "$kind: the comment names what was left uncommitted"
  report "$kind" 1 '{"outcome":"needs-human","summary":"Out of turns."}'
  ! said "not committed" || fail "$kind: with everything committed, the comment says nothing of it"
done

# An answer explain-failure.sh recovered skips the action's schema check: an outcome the kind's
# agent can't give counts as no answer, and never skips a check or keeps the pull request from a
# human.
for kind in ci-fix rework conflict; do
  compare 0 "$(file .github/workflows/ci.yml)"
  report "$kind" 2 '{"outcome":"unreadable","summary":"Trust me."}'
  [ "$status" -eq 1 ] && labeled || fail "$kind: an off-schema outcome still gets the protected-paths check"
done
compare 0 "$(file apps/web/a.ts)"
for kind in ci-fix rework; do
  report "$kind" 1 '{"outcome":"resolved","summary":"Trust me."}'
  labeled || fail "$kind: another kind's outcome isn't a success"
done
report rework 1 '{"outcome":"rerun","summary":"Trust me."}'
labeled || fail "rework: the fixer's outcome isn't a success for Rework"

# Each kind's comment is what next counts: report, then next, sees one more attempt.
compare 0 "$(file apps/web/a.ts)"
pr
for kind in ci-fix rework conflict; do
  report "$kind" 1 ''
  body=$(sed '1s/^pr comment 7 -R o\/r --body //' "$work/comments")
  jq -n --arg b "$body" '[{user: {login: "github-actions[bot]"}, body: $b, created_at: "2026-11-20T12:00:00Z"}]' >"$work/comments.json"
  expect "a $kind attempt's comment counts toward the next" 2 "$(MAIN=m1 next "$kind")"
done

finish "All attempt checks pass."
