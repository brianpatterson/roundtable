#!/usr/bin/env bash
# Checks executor-guard.sh, the guards every Executor the Conductor starts runs first (ADR-0075,
# ADR-0076): the dispatch budget, a build's Approval through the dispatcher's check, a pull
# request's head and `needs-human`, and the Attempt count, against a stand-in gh, attempt.sh and
# dispatch.sh (each has its own test). Run from anywhere: .github/factory/test-executor-guard.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

head=0123456789abcdef0123456789abcdef01234567
moved=fedcba9876543210fedcba9876543210fedcba98

fake_gh <<'ROUTES'
  "api repos/o/r/actions/runs"*) answer runs.json ;;
  "api repos/o/r/pulls/9 "*) answer pull.json ;;
  "api repos/o/r/pulls?"*) answer open.json ;;
  "api repos/o/r/pulls/"*) refuse ;;
  "api graphql"*) answer closing.json ;;
  "api repos/o/r/commits/main"*) answer main.json ;;
  "issue view "*) answer "labels-$3.json" ;;
  "pr view 9 "*) answer pr.json ;;
ROUTES

# The stand-in attempt.sh prints $COUNTED and notes how it was called; dispatch.sh's says ok when
# $VERIFIED is.
cat >"$work/attempt.sh" <<'SH'
#!/usr/bin/env bash
echo "$* EXPECT_SHA=$EXPECT_SHA MAIN=$MAIN PASS=$PASS" >>"$(dirname "$0")/attempt-calls"
echo "${COUNTED:-}"
SH
cat >"$work/dispatch.sh" <<'SH'
#!/usr/bin/env bash
echo "$*" >>"$(dirname "$0")/dispatch-calls"
[ "${VERIFIED:-}" != ok ] || echo ok=true >>"$GITHUB_OUTPUT"
SH
chmod +x "$work/attempt.sh" "$work/dispatch.sh"

# runs: the workflow_dispatch runs of the last 24 hours, by their names, one per line on stdin.
runs() { jq -R . | jq -s '{workflow_runs: map({display_title: .})}' >"$work/runs.json"; }
# many <n> <title>: n runs with the same name.
many() { for _ in $(seq "$1"); do echo "$2"; done; }
labels() { jq -n --arg n "$1" '{labels: ($ARGS.positional | map({name: .}))}' --args "${@:2}" >"$work/labels-$1.json"; }
pr() { # pr [head] [labels...]: pull request #9 on claude/issue-5, open
  jq -n --arg h "${1:-$head}" '{state: "OPEN", headRefOid: $h, headRefName: "claude/issue-5-x", isCrossRepository: false,
    labels: ($ARGS.positional | map({name: .}))}' --args factory "${@:2}" >"$work/pr.json"
}

reset() {
  printf '%s\n' 'review #5 0123456' 'Some pull request title' | runs
  labels 5 ready building
  labels 9 factory
  pr
  echo '{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[{"number":8},{"number":9}]}}}}}' >"$work/closing.json"
  echo '{"number": 9}' >"$work/pull.json"
  echo '[]' >"$work/open.json"
  echo "{\"sha\": \"$moved\"}" >"$work/main.json"
  rm -f "$work/pull.json"
  for f in calls attempt-calls dispatch-calls out; do : >"$work/$f"; done
}
# guard <kind> <item> <sha> <attempt>: prints the output it wrote. Its exit status is kept in a
# file, since a guard run inside $(…) can't set a variable here: `status` prints it.
guard() {
  local code=0
  GH=$work/gh ATTEMPT_SH=$work/attempt.sh DISPATCH_SH=$work/dispatch.sh GITHUB_REPOSITORY=o/r \
    GITHUB_OUTPUT=$work/out "$here/executor-guard.sh" "$@" >"$work/log" 2>&1 || code=$?
  echo "$code" >"$work/status"
  cat "$work/out"
}
status() { cat "$work/status"; }
handed_over() { grep -q "issue edit 5 -R o/r --add-label needs-human" "$work/calls"; }

# --- the inputs ---

reset
guard deploy 5 '' 1 >/dev/null
expect "an unknown kind fails the run" 1 "$(status)"
handed_over && pass=yes || pass=no
expect "and hands the Work item over" yes "$pass"
reset
guard build 5 "$head" 1 >/dev/null
expect "a build at a commit is refused" 1 "$(status)"
reset
guard ci-fix 5 '' 1 >/dev/null
expect "a CI fix without a commit is refused" 1 "$(status)"
reset
guard ci-fix 5 "$head" 'one; rm' >/dev/null
expect "an Attempt that isn't one is refused" 1 "$(status)"

# --- the dispatch budget ---

reset
VERIFIED=ok
export VERIFIED
{ many 20 'build #5 -'; echo 'Some pull request title'; } | runs
expect_in "twenty runs for the Work item, this one included, are within the budget" "$(guard build 5 '' 1)" ok=true
many 21 'ci-fix #5 0123456' | runs
guard build 5 '' 1 >/dev/null
expect "the twenty-first run for one Work item fails" 1 "$(status)"
expect_in "naming the budget" "$(cat "$work/log")" "past the dispatch budget of 20"
handed_over && pass=yes || pass=no
expect "and hands it over" yes "$pass"
reset
many 61 'review #7 0123456' | runs
guard build 5 '' 1 >/dev/null
expect "the sixty-first run in all fails" 1 "$(status)"
reset
many 70 'review #5 looks like a run' | runs
expect_in "names that aren't an Executor's don't count" "$(guard build 5 '' 1)" ok=true

# --- a build ---

reset
out=$(guard build 5 '' 1)
expect_in "a build the dispatcher's check passes goes ahead" "$out" ok=true
expect_in "as attempt 1" "$out" attempt=1
expect "through dispatch.sh --verify" "--verify 5" "$(cat "$work/dispatch-calls")"
VERIFIED=no guard build 5 '' 1 >/dev/null
expect "one it refuses fails the run" 1 "$(status)"
reset
guard build 5 '' 3 >/dev/null
expect "a third build is refused" 1 "$(status)"
reset
labels 5 ready needs-human
out=$(guard build 5 '' 1)
expect "a Ticket waiting for the Owner isn't built, and nothing fails" "0 " "$(status) $out"

# --- on a pull request ---

reset
out=$(COUNTED=1 guard ci-fix 5 "$head" 1)
expect_in "a CI fix finds the Ticket's latest open pull request" "$out" pr=9
expect_in "and its branch" "$out" branch=claude/issue-5-x
expect_in "and goes ahead with attempt.sh's count" "$out" attempt=1
expect "attempt.sh counts at the commit the Conductor decided on" "next ci-fix 9 EXPECT_SHA=$head MAIN= PASS=" "$(cat "$work/attempt-calls")"
reset
echo '{"number": 9}' >"$work/pull.json"
out=$(guard review 9 "$head" '')
expect_in "a pull request with no Ticket is its own Work item" "$out" pr=9
expect "and a review counts no Attempts" "" "$(cat "$work/attempt-calls")"
reset
pr "$moved"
out=$(COUNTED=1 guard ci-fix 5 "$head" 1)
expect "a pull request that moved past the commit is left alone, and nothing fails" "0 " "$(status) $out"
reset
pr "$head" needs-human
out=$(guard review 5 "$head" '')
expect "a pull request waiting for the Owner is left alone" "0 " "$(status) $out"
reset
labels 5 ready needs-human
out=$(guard review 5 "$head" '')
expect "so is one whose Ticket is" "0 " "$(status) $out"
reset
echo '{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[]}}}}}' >"$work/closing.json"
guard review 5 "$head" '' >/dev/null
expect "a Ticket no open pull request closes is refused" 1 "$(status)"
# open <number> <repo> <branch>...: the open pull requests, for one into a Batch branch, which
# GitHub doesn't link to the Ticket it closes (ADR-0082).
open() {
  local prs='[]'
  while [ $# -gt 0 ]; do
    prs=$(jq --argjson n "$1" --arg r "$2" --arg b "$3" '. + [{number: $n, head: {ref: $b, repo: {full_name: $r}}}]' <<<"$prs")
    shift 3
  done
  echo "$prs" >"$work/open.json"
}
reset
echo '{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[]}}}}}' >"$work/closing.json"
open 4 o/r claude/issue-5-old 9 o/r claude/issue-5-x 12 o/r claude/issue-50-y 13 o/r feature/issue-5
out=$(guard review 5 "$head" '')
expect_in "a pull request into a Batch branch is found by its claude/issue-<n>- branch, the latest" "$out" pr=9
expect "and goes ahead" 0 "$(status)"
reset
echo '{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[]}}}}}' >"$work/closing.json"
open 9 fork/r claude/issue-5-x
guard review 5 "$head" '' >/dev/null
expect "a fork's claude/issue-<n>- branch isn't taken for it" 1 "$(status)"
reset
echo '{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[]}}}}}' >"$work/closing.json"
open 9 o/r claude/issue-50-y
guard review 5 "$head" '' >/dev/null
expect "nor another Ticket's whose number starts the same" 1 "$(status)"
reset
echo '{"data":{"repository":{"issue":{"closedByPullRequestsReferences":{"nodes":[]}}}}}' >"$work/closing.json"
rm "$work/open.json"
guard review 5 "$head" '' >/dev/null
expect "if GitHub can't list the open pull requests, it's refused" 1 "$(status)"
expect_in "saying so" "$(cat "$work/log")" "couldn't list the open pull requests"
reset
COUNTED=limit guard ci-fix 5 "$head" 2 >/dev/null
expect "a third CI fix is refused" 1 "$(status)"
reset
out=$(COUNTED=2 guard ci-fix 5 "$head" 1)
expect_in "the count of the factory's own comments wins over the Conductor's" "$out" attempt=2
reset
out=$(COUNTED=minor guard rework 5 "$head" minor)
expect_in "Rework's Minor pass goes ahead" "$out" attempt=minor
expect_in "counted as the Minor pass" "$(cat "$work/attempt-calls")" "PASS=minor"
reset
COUNTED=spent guard rework 5 "$head" minor >/dev/null
expect "a spent Minor pass is refused" 1 "$(status)"
reset
out=$(COUNTED=1 guard conflict 5 "$head" 1)
expect_in "a conflict is resolved against main's head" "$out" "main=$moved"
expect_in "which attempt.sh counts against" "$(cat "$work/attempt-calls")" "MAIN=$moved"
reset
out=$(COUNTED='' guard ci-fix 5 "$head" 1)
expect "nothing for attempt.sh to try leaves the run with nothing to do" "0 " "$(status) $out"

# --- an answer to @claude ---

own() { # own <author> <repo> <branch>: who opened pull request #9, and from where
  jq -n --arg u "$1" --arg r "$2" --arg b "$3" '{number: 9, user: {login: $u}, head: {ref: $b, repo: {full_name: $r}}}' >"$work/pull.json"
}
reset
own 'claude[bot]' o/r claude/issue-5-x
out=$(guard mention 5 "$head" '')
expect_in "an answer on the factory's own pull request goes ahead" "$out" ok=true
expect "and counts no Attempts" "" "$(cat "$work/attempt-calls")"
reset
own 'dependabot[bot]' o/r dependabot/npm/x
guard mention 5 "$head" '' >/dev/null
expect "one on a Dependabot pull request is refused: its code isn't run with the token" 1 "$(status)"
handed_over && pass=yes || pass=no
expect "and handed over" yes "$pass"
reset
own 'claude[bot]' o/r feature/x
guard mention 5 "$head" '' >/dev/null
expect "so is one from a branch the factory didn't name" 1 "$(status)"

# --- the batch merger's steps (ADR-0082) ---

reset
out=$(guard batch-open 50 '' '')
expect "opening a Batch branch goes ahead" "0 ok=true" "$(status) $(head -1 <<<"$out")"
reset
guard batch-open 50 "$head" '' >/dev/null
expect "at a commit, it's refused" 1 "$(status)"
reset
guard batch-merge 5 '' '' >/dev/null
expect "a merge without a commit is refused" 1 "$(status)"
reset
guard batch-merge 5 "$head" 1 >/dev/null
expect "a step of the batch merger isn't an Attempt" 1 "$(status)"
reset
out=$(guard batch-merge 5 "$head" '')
expect_in "a merge goes ahead, at its commit" "$out" "sha=$head"
reset
labels 5 ready needs-human
out=$(guard batch-merge 5 "$head" '')
expect "a Ticket waiting for the Owner isn't merged, and nothing fails" "0 " "$(status) $out"
reset
many 21 'batch-update #5 0123456' | runs
guard batch-update 5 "$head" '' >/dev/null
expect "the batch merger's runs count toward the budget" 1 "$(status)"

finish "executor-guard.sh: all checks passed"
