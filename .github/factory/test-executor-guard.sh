#!/usr/bin/env bash
# Checks executor-guard.sh, the guards every Executor the Conductor starts runs first (ADR-0075,
# ADR-0076, ADR-0093): the stop and the run limits, a build's Approval through the dispatcher's check, a pull
# request's head and `needs-human`, and the Attempt count, against a stand-in gh, attempt.sh and
# dispatch.sh (each has its own test). Run from anywhere: .github/factory/test-executor-guard.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

head=0123456789abcdef0123456789abcdef01234567
moved=fedcba9876543210fedcba9876543210fedcba98

fake_gh <<'ROUTES'
  "api repos/o/r/actions/runs"*) answer runs.json ;;
  "api repos/o/r/issues?labels=factory-stopped&state=open"*) answer stopped-since.json ;;
  "api repos/o/r/issues?labels=factory-stopped"*) answer stops.json ;;
  "api repos/o/r/issues/9/events"*) answer events-9.json ;;
  "api repos/o/r/issues/12/events"*) answer events-12.json ;;
  "issue create "*) if [ -e "$GH_FIXTURES/create-fails" ]; then refuse; else record; fi ;;
  "api repos/o/r/issues/"*"/events"* | "api --paginate repos/o/r/issues/"*"/events"*) answer events.json ;;
  "api --paginate repos/o/r/issues/"*"/comments"*) answer comments.json ;;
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

# The guard's clock, and the ISO time <minutes> before it.
NOW=$(date -u -d 2026-12-01T12:00:00Z +%s 2>/dev/null || date -u -j -f %Y-%m-%dT%H:%M:%SZ 2026-12-01T12:00:00Z +%s)
export NOW
ago() { date -u -d "@$((NOW - $1 * 60))" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$((NOW - $1 * 60))" +%Y-%m-%dT%H:%M:%SZ; }
# runs: the workflow_dispatch runs of the last 24 hours, one per line on stdin: a name, started a
# minute ago, or `@<minutes> <name>`, started that many minutes ago.
runs() {
  local line minutes
  while IFS= read -r line; do
    minutes=1
    if [[ $line == @* ]]; then minutes=${line%% *} minutes=${minutes#@} line=${line#* }; fi
    printf '%s\t%s\n' "$(ago "$minutes")" "$line"
  done | jq -R 'split("\t") | {created_at: .[0], display_title: .[1]}' | jq -s '{workflow_runs: .}' >"$work/runs.json"
}
# many <n> <title>: n runs with the same name (a title may start `@<minutes> `).
many() { for _ in $(seq "$1"); do echo "$2"; done; }
# handed_back <minutes> [<number>]: the Owner removed `needs-human` that many minutes ago, from the
# Ticket (#5) or from pull request #9.
handed_back() { jq -n --arg at "$(ago "$1")" '[{event: "labeled", label: {name: "needs-human"}, created_at: "2026-11-30T00:00:00Z"},
  {event: "unlabeled", label: {name: "needs-human"}, created_at: $at}]' >"$work/events${2:+-$2}.json"; }
# stop_issue <state> [<minutes since it closed>]: one `factory-stopped` issue.
stop_issue() { jq -n --arg s "$1" --arg c "${2:+$(ago "${2:-0}")}" '[{number: 77, state: $s, closed_at: (if $c == "" then null else $c end)}]' >"$work/stops.json"; }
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
  echo '[]' >"$work/stops.json"
  echo '[]' >"$work/stopped-since.json"
  echo '[]' >"$work/events.json"
  echo '[]' >"$work/events-9.json"
  echo '[]' >"$work/events-12.json"
  rm -f "$work/create-fails"
  rm -f "$work/pull.json"
  for f in calls attempt-calls dispatch-calls out; do : >"$work/$f"; done
}
# guard <kind> <item> <sha> <attempt>: prints the output it wrote. Its exit status is kept in a
# file, since a guard run inside $(…) can't set a variable here: `status` prints it.
guard() {
  local code=0
  GH=$work/gh ATTEMPT_SH=$work/attempt.sh DISPATCH_SH=$work/dispatch.sh GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o \
    GITHUB_OUTPUT=$work/out "$here/executor-guard.sh" "$@" >"$work/log" 2>&1 || code=$?
  echo "$code" >"$work/status"
  cat "$work/out"
}
status() { cat "$work/status"; }
handed_over() { grep -q "issue edit 5 -R o/r --add-label needs-human" "$work/calls"; }
stopped() { grep -q "issue create -R o/r --label factory-stopped" "$work/calls"; }
yes_no() { if "$@"; then echo yes; else echo no; fi; }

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

# --- the stop ---

reset
VERIFIED=ok
export VERIFIED
stop_issue open
out=$(guard build 5 '' 1)
expect "while a factory-stopped issue is open, nothing starts and nothing fails" "0 " "$(status) $out"
expect "and nothing is handed over" no "$(yes_no handed_over)"
reset
rm "$work/stops.json"
guard build 5 '' 1 >/dev/null
expect "stop issues it can't list fail the run, and hand it over" "1 yes" "$(status) $(yes_no handed_over)"
reset
rm "$work/events.json"
guard build 5 '' 1 >/dev/null
expect "a hand-back time it can't read fails the run, and hands it over" "1 yes" "$(status) $(yes_no handed_over)"

# --- a Work item's limits ---

reset
{ many 20 'build #5 -'; echo 'Some pull request title'; } | runs
expect_in "twenty runs for the Work item, this one included, are within its limit" "$(guard build 5 '' 1)" ok=true
many 21 'build #5 -' | runs
guard build 5 '' 1 >/dev/null
expect "the twenty-first run for one Work item fails" 1 "$(status)"
expect_in "naming the limit" "$(cat "$work/log")" "past the limit of 20 for one Work item"
expect "and hands it over" yes "$(yes_no handed_over)"
expect_in "mentioning the Owner" "$(cat "$work/calls")" "--body @o, the factory's guards refused"
reset
many 21 '@30 build #5 -' | runs
handed_back 10
expect_in "runs from before the Owner handed it back don't count" "$(guard build 5 '' 1)" ok=true
reset
many 21 'review #55 0123456' | runs
expect_in "another Work item's runs don't count as its own" "$(guard build 5 '' 1)" ok=true
reset
many 2 'review #5 0123456' | runs
expect_in "a step on one commit runs twice, this one included" "$(guard review 5 "$head" '')" ok=true
many 3 'review #5 0123456' | runs
guard review 5 "$head" '' >/dev/null
expect "a third run of one step on one commit fails" 1 "$(status)"
expect_in "naming it" "$(cat "$work/log")" "it has run \`review #5 0123456\` 3 times, past the limit of 2"
expect "and hands it over" yes "$(yes_no handed_over)"
reset
many 3 '@30 review #5 0123456' | runs
handed_back 10
guard review 5 "$head" '' >/dev/null
expect "the same step after the Owner hands it back is a new count" 0 "$(status)"
reset
many 3 '@30 review #5 0123456' | runs
handed_back 10 9
guard review 5 "$head" '' >/dev/null
expect "so is a hand-back on the Ticket's pull request" 0 "$(status)"
reset
many 21 '@30 ci-fix #5 -' | runs
handed_back 10 9
COUNTED=1 guard ci-fix 5 "$head" 1 >/dev/null
expect "which restarts the Work item's 24 hours too" 0 "$(status)"
reset
many 3 'review #5 0123456' | runs
handed_back 30 9
guard review 5 "$head" '' >/dev/null
expect "a hand-back before the runs still leaves them counted" "1 yes" "$(status) $(yes_no handed_over)"
reset
rm "$work/events-9.json"
guard review 5 "$head" '' >/dev/null
expect "a pull request's hand-back time it can't read fails the run, and hands it over" "1 yes" "$(status) $(yes_no handed_over)"
reset
many 3 'build #5 -' | runs
expect_in "builds, named before there's a commit, don't count as repeats" "$(guard build 5 '' 1)" ok=true
reset
many 5 'mention #5 0123456' | runs
echo '{"number": 9, "user": {"login": "claude[bot]"}, "head": {"ref": "claude/issue-5-x", "repo": {"full_name": "o/r"}}}' >"$work/pull.json"
expect_in "nor do mentions, which answer each @claude without pushing" "$(guard mention 5 "$head" '')" ok=true

# --- the factory's limits ---

reset
many 25 'review #7 0123456' | runs
expect_in "twenty-five runs in 60 minutes are within the factory's limit" "$(guard build 5 '' 1)" ok=true
many 26 'review #7 0123456' | runs
guard build 5 '' 1 >/dev/null
expect "the twenty-sixth stops the factory" "1 yes" "$(status) $(yes_no stopped)"
expect_in "naming the limit" "$(cat "$work/log")" "26 Executor runs in 60 minutes, past the limit of 25"
expect_in "mentioning the Owner" "$(cat "$work/calls")" "--body @o, the factory's guards stopped the factory"
expect "without handing the Work item over" no "$(yes_no handed_over)"
reset
many 26 'review #7 0123456' | runs
echo '[{"number": 78, "state": "open", "closed_at": null}]' >"$work/stopped-since.json"
out=$(guard build 5 '' 1)
expect "past the limit, a stop another guard has just opened is left as the only one, and nothing fails" "0  no" "$(status) $out $(yes_no stopped)"
reset
many 26 'review #7 0123456' | runs
touch "$work/create-fails"
guard build 5 '' 1 >/dev/null
expect "a stop whose issue can't be opened hands the Work item over instead" "1 yes" "$(status) $(yes_no handed_over)"
expect_in "saying the stop isn't held" "$(cat "$work/calls")" "couldn't open the \`factory-stopped\` issue"
reset
many 26 '@70 review #7 0123456' | runs
expect_in "runs older than 60 minutes don't count toward the hour" "$(guard build 5 '' 1)" ok=true
reset
many 150 '@120 review #7 0123456' | runs
expect_in "a hundred and fifty in 24 hours are within the factory's limit" "$(guard build 5 '' 1)" ok=true
many 151 '@120 review #7 0123456' | runs
guard build 5 '' 1 >/dev/null
expect "the hundred and fifty-first stops the factory" "1 yes" "$(status) $(yes_no stopped)"
reset
many 26 '@30 review #7 0123456' | runs
stop_issue closed 10
expect_in "runs from before the last stop ended don't count" "$(guard build 5 '' 1)" ok=true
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
# batch-update's own hold on the Spec doesn't stop `batch-pr`, whose step reads it again; any other
# hold does, and that hold stops every other step (ADR-0128).
by_update() {
  reset
  labels 50 needs-human
  jq -n '[{event: "labeled", actor: {login: "github-actions[bot]"}, label: {name: "needs-human"}, created_at: "2026-12-01T09:00:00Z"}]' >"$work/events.json"
  jq -n '[{user: {login: "github-actions[bot]"}, created_at: "2026-12-01T09:00:01Z", body: "<!-- factory-batch-update -->\n@o, main changed workflows."}]' >"$work/comments.json"
}
by_update
out=$(guard batch-pr 50 "$head" '')
expect_in "batch-pr goes ahead on batch-update's own hold" "$out" "ok=true"
by_update
out=$(guard batch-update 50 "$head" '')
expect "batch-update doesn't" "0 " "$(status) $out"
by_update
jq '.[0].actor.login = "o"' "$work/events.json" >"$work/edit.json" && mv "$work/edit.json" "$work/events.json"
out=$(guard batch-pr 50 "$head" '')
expect "nor batch-pr on the Owner's label" "0 " "$(status) $out"
by_update
rm "$work/comments.json"
out=$(guard batch-pr 50 "$head" '')
expect "nor on a hold it can't read" "0 " "$(status) $out"

reset
many 21 'batch-update #5 0123456' | runs
guard batch-update 5 "$head" '' >/dev/null
expect "the batch merger's runs count toward the limits" 1 "$(status)"

reset
echo '[{"number": 12, "head": {"ref": "batch/50", "repo": {"full_name": "o/r"}}}]' >"$work/open.json"
many 21 '@30 batch-update #50 0123456' | runs
handed_back 10 12
guard batch-update 50 "$head" '' >/dev/null
expect "a hand-back on the Batch pull request restarts the Spec's counts" 0 "$(status)"
reset
echo '[{"number": 9, "head": {"ref": "claude/issue-5-x", "repo": {"full_name": "o/r"}}}]' >"$work/open.json"
many 21 '@30 batch-merge #5 0123456' | runs
handed_back 10 9
guard batch-merge 5 "$head" '' >/dev/null
expect "and one on a Ticket's pull request into its Batch restarts the Ticket's" 0 "$(status)"
reset
echo '[{"number": 12, "head": {"ref": "batch/50", "repo": {"full_name": "o/r"}}}]' >"$work/open.json"
rm "$work/events-12.json"
guard batch-update 50 "$head" '' >/dev/null
expect "a Batch pull request's hand-back time it can't read fails the run" 1 "$(status)"

finish "executor-guard.sh: all checks passed"
