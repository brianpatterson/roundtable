#!/usr/bin/env bash
# Checks the one ticket a Batch's architecture review keeps (ADR-0132) and the issues a review
# outside a Batch files (ADR-0067), against a stand-in gh.
# Run from anywhere: .github/factory/test-architecture-ticket.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "issue view 42 -R owner/repo --json state"*) answer spec.json ;;
  "api --paginate repos/owner/repo/issues?labels=architecture&state=all&per_page=100"*) answer tickets.json ;;
  "api repos/owner/repo/issues/42/sub_issues?per_page=100") answer subs.json ;;
  "api repos/owner/repo/issues/7 --jq .id") echo 9007 ;;
  "api --method POST repos/owner/repo/issues/42/sub_issues"*) [ ! -f "$GH_FIXTURES/refuse-link" ] || refuse; record ;;
  "issue create "*) record; echo https://github.com/owner/repo/issues/7 ;;
  "issue edit "*) [ ! -f "$GH_FIXTURES/refuse-edit" ] || refuse; record ;;
  "issue list "*) answer existing.json ;;
ROUTES

run() { # run <args…>, stdin passed on; sets status, out, calls and outputs
  rm -f "$work/calls"
  : >"$work/outputs"
  status=0
  out=$(GH="$work/gh" GITHUB_REPOSITORY=owner/repo GITHUB_REPOSITORY_OWNER=owner GITHUB_OUTPUT="$work/outputs" \
    RUN_URL=https://run ORIGIN=weekly "$here/architecture-ticket.sh" "$@" 2>&1) || status=$?
  calls=$(cat "$work/calls" 2>/dev/null || true)
  outputs=$(paste -sd' ' "$work/outputs")
}

not_in() { # not_in <what> <output> <text>
  case "$2" in *"$3"*) fail "$1: [$3] is in [$2]" ;; esac
}

ticket() { # ticket <open|closed> <state>
  jq -n --arg s "$1" --arg b "<!-- factory-architecture batch/42 $2 -->"$'\nText' '[{number: 7, state: $s, body: $b, user: {login: "github-actions[bot]"}}]' >"$work/tickets.json"
}

candidate() { # candidate <title> <strength> <file>
  jq -nc --arg t "$1" --arg s "$2" --arg f "$3" '{title: $t, strength: $s, files: [$f], problem: "P", solution: "S",
    benefits: "B", adr_conflict: "", questions: [{question: "Q?", recommendation: "R"}], glossary: [], acceptance_criteria: ["Given A"], out_of_scope: "O"}'
}

result() { jq -sc '{top_recommendation: "The first.", candidates: .}'; }

# start: files the ticket before the review, once per Batch.
echo '{"state":"OPEN"}' >"$work/spec.json"
echo '[]' >"$work/tickets.json"
echo '[]' >"$work/subs.json"
run start batch/42 42 </dev/null
expect "start succeeds" 0 "$status"
expect_in "files a ticket named for the Batch" "$calls" "--title Architecture review of batch/42 --label architecture"
expect_in "that says the review is running" "$calls" "<!-- factory-architecture batch/42 started -->"
expect_in "as a sub-issue of the Spec" "$calls" "issues/42/sub_issues -F sub_issue_id=9007"
expect "and lets the review run" "ticket=7 run=true" "$outputs"

touch "$work/refuse-link"
run start batch/42 42 </dev/null
expect "a refused link fails" 1 "$status"
expect "with the ticket named, so the failure is written on it" "ticket=7 run=true" "$outputs"
rm "$work/refuse-link"

echo '[{"number":7}]' >"$work/subs.json"
ticket open failed
run start batch/42 42 </dev/null
expect "a run after a failed one takes up its ticket" "ticket=7 run=true" "$outputs"
expect_in "taking off the hand-over" "$calls" "--remove-label needs-human"
not_in "without filing another" "$calls" "issue create"
not_in "linking it again" "$calls" "--method POST"
not_in "or reopening an open one" "$calls" "issue reopen"

echo '[]' >"$work/subs.json"
run start batch/42 42 </dev/null
expect_in "one an earlier run couldn't link is linked now" "$calls" "--method POST repos/owner/repo/issues/42/sub_issues -F sub_issue_id=9007"
echo '[{"number":7}]' >"$work/subs.json"

ticket closed none
run start batch/42 42 </dev/null
expect_in "a closed ticket without findings is reopened" "$calls" "issue reopen 7"
touch "$work/refuse-edit"
run start batch/42 42 </dev/null
expect "one that's reopened but can't be rewritten fails" 1 "$status"
expect "with the ticket named, so the failure is written on it" "ticket=7 run=true" "$outputs"
rm "$work/refuse-edit"

for state in open closed; do
  ticket "$state" findings
  run start batch/42 42 </dev/null
  expect "an $state ticket that holds findings stops the run" "run=false" "$outputs"
  expect "and isn't touched" "" "$calls"
done

jq -n '{login: "github-actions[bot]"} as $bot | [{number: 9, state: "open", user: $bot, body: "<!-- factory-architecture batch/421 failed -->"}, {number: 10, state: "open", user: $bot, body: null}]' >"$work/tickets.json"
run start batch/42 42 </dev/null
expect_in "another Batch's ticket isn't this one's" "$calls" "issue create"

jq -n '[{number: 9, state: "open", user: {login: "stranger"}, body: "<!-- factory-architecture batch/42 findings -->"}]' >"$work/tickets.json"
run start batch/42 42 </dev/null
expect_in "nor is one someone else wrote" "$calls" "issue create"

ticket open failed
jq -n '[range(100) | {number: (100 + .), state: "open", user: {login: "stranger"}, body: ""}]' >"$work/page1.json"
cat "$work/page1.json" "$work/tickets.json" >"$work/both.json" && mv "$work/both.json" "$work/tickets.json"
run start batch/42 42 </dev/null
expect "one on a later page is found" "ticket=7 run=true" "$outputs"

echo '{"state":"CLOSED"}' >"$work/spec.json"
run start batch/42 42 </dev/null
expect "a Batch that merged gets no ticket, and its review still runs" "run=true" "$outputs"
expect "and nothing is filed" "" "$calls"

rm "$work/tickets.json"
echo '{"state":"OPEN"}' >"$work/spec.json"
run start batch/42 42 </dev/null
expect "fails when GitHub can't list the tickets, rather than filing a second" 1 "$status"
expect "and files nothing" "" "$calls"

# fill: every Strong candidate in the one ticket.
run fill 7 42 < <({ candidate "Deepen A" Strong apps/a.ts; candidate "Deepen B" Strong apps/b.ts; candidate "Maybe C" Speculative c.ts; } | result)
expect "fill succeeds" 0 "$status"
expect_in "marks the ticket as holding findings" "$calls" "issue edit 7 -R owner/repo --body <!-- factory-architecture batch/42 findings -->"
expect_in "says the factory can build it" "$calls" "**Factory-built?** Yes"
expect_in "holds the first finding" "$calls" $'## 1. Deepen A\n\n### Problem\n\nP'
expect_in "and the second" "$calls" $'## 2. Deepen B\n\n### Problem\n\nP'
expect_in "each with its criteria" "$calls" "- Given A"
expect_in "says how to split it" "$calls" "a sub-issue of #42 and not of this one"
expect_in "takes off a hand-over an earlier try left" "$calls" "--remove-label needs-human"
not_in "leaves out what isn't Strong" "$calls" "Maybe C"
not_in "files nothing else" "$calls" "issue create"
not_in "and leaves the ticket open" "$calls" "issue close"

run fill 7 42 < <(candidate "Deepen A" Strong apps/a.ts | result)
not_in "one finding has nothing to split" "$calls" "Split it"

run fill 7 42 < <({ candidate "Deepen A" Strong apps/a.ts; candidate "Deepen CI" Strong .github/x.sh; } | result)
expect_in "a finding the factory can't write makes the ticket the owner's" "$calls" '**Factory-built?** No: it changes `.github/x.sh`'

run fill 7 42 < <(candidate "Maybe C" Speculative c.ts | result)
expect_in "no Strong candidate says so" "$calls" "<!-- factory-architecture batch/42 none -->"
expect_in "naming the weaker ones" "$calls" "**Speculative**: Maybe C"
expect_in "and closes the ticket, so the Batch goes on" "$calls" "issue close 7"

run fill 7 42 < <(candidate "Deepen ghp_$(printf 'a%.0s' {1..36})" Strong a.ts | result)
expect "a result with a credential fails" 1 "$status"
expect "and publishes nothing" "" "$calls"

# fail: the same ticket says why, and goes to the owner.
run fail 7 42 "It ran out of time." </dev/null
expect "fail succeeds" 0 "$status"
expect_in "marks the ticket failed" "$calls" "<!-- factory-architecture batch/42 failed -->"
expect_in "with the reason" "$calls" "It ran out of time."
expect_in "and how to try again" "$calls" "gh workflow run architecture.yml -f spec=42 -f ref=batch/42"
expect_in "holds it from the factory" "$calls" "--add-label needs-human"
expect_in "and tells the owner" "$calls" "issue comment 7 -R owner/repo --body @owner, the architecture review"
not_in "without filing another" "$calls" "issue create"

expect_in "saying the Batch waits" "$calls" "The Batch waits for this ticket."

echo '[]' >"$work/subs.json"
run fail 7 42 "Why." </dev/null
expect_in "a ticket that never joined the Batch says to add it" "$calls" "add it as a sub-issue of #42"
not_in "and doesn't claim the Batch waits" "$calls" "The Batch waits"
rm "$work/subs.json"
run fail 7 42 "Why." </dev/null
expect "a link GitHub can't show doesn't stop the failure being written" 0 "$status"
expect_in "and is left to check" "$calls" "Check that it is a sub-issue of #42"
echo '[{"number":7}]' >"$work/subs.json"

# report: what the workflow's last job runs, however the review ended.
report() { # report <VAR=value…>
  local result pair
  result=$(candidate "Deepen A" Strong a.ts | result)
  rm -f "$work/summary"
  export TICKET=7 SPEC=42 REVIEW=success RESULT="$result" SUSPICIOUS=false FLAGGED='' GITHUB_STEP_SUMMARY="$work/summary"
  for pair in "$@"; do printf -v "${pair%%=*}" '%s' "${pair#*=}"; done
  run report </dev/null
}
echo '[]' >"$work/existing.json"

report TICKET=7
expect "a review that worked succeeds" 0 "$status"
expect_in "and fills in the ticket" "$calls" "batch/42 findings"
expect_in "and the run's summary" "$(cat "$work/summary")" "**Strong**: Deepen A"

for review in success failure; do
  report REVIEW="$review" SUSPICIOUS=true FLAGGED='["Bash: npx vitest (npx)"]'
  expect "a suspicious run fails ($review)" 1 "$status"
  expect_in "listing the refused calls" "$calls" '- `Bash: npx vitest (npx)`'
  expect_in "on a failed ticket" "$calls" "batch/42 failed"
  not_in "and withholds the findings" "$calls" "Deepen A"
done

report SUSPICIOUS=true
expect_in "one whose calls can't be shown still withholds" "$calls" "findings were withheld"
not_in "every finding" "$calls" "Deepen A"

report SUSPICIOUS=true TICKET=
expect "a suspicious run outside a Batch fails" 1 "$status"
expect "and files nothing" "" "$calls"

while IFS='|' read -r review expected; do
  report REVIEW="$review" RESULT=
  expect "$review fails" 1 "$status"
  expect_in "$review says why" "$calls" "$expected"
done <<'CASES'
skipped|The review never started
cancelled|cancelled, or ran out of time
failure|stopped before it finished
success|without returning any result
CASES

report RESULT='{"bad":1}'
expect "a result that can't be written fails" 1 "$status"
expect_in "and says so on the ticket" "$calls" "couldn't be written here"

report TICKET=
expect "outside a Batch it succeeds" 0 "$status"
expect_in "filing each finding on its own" "$calls" "issue create -R owner/repo --title Architecture: Deepen A"

# standalone: an issue per Strong candidate, as before.
echo '[]' >"$work/existing.json"
run standalone < <({ candidate "Deepen A" Strong a.ts; candidate "Deepen B" Strong b.ts; candidate "Maybe C" Speculative c.ts; } | result)
expect "standalone succeeds" 0 "$status"
expect "files each Strong candidate" 2 "$(grep -c '^issue create' <<<"$calls")"
expect_in "by its title" "$calls" "--title Architecture: Deepen B"
expect_in "saying which run it was" "$calls" "From the architecture review run weekly"

echo '[{"number":5,"title":"Architecture: Deepen A","state":"OPEN","closedAt":null}]' >"$work/existing.json"
run standalone < <(candidate "Deepen A" Strong a.ts | result)
expect "skips one an open issue tracks" "" "$calls"

# The findings reach `report` through its `env:`, which GitHub logs, so a suspicious run's must never
# leave the review job (ADR-0029).
expect "the review job passes on only a cleared run's findings" \
  "result: \${{ steps.denials.outcome == 'success' && steps.denials.outputs.suspicious == 'false' && steps.claude.outputs.structured_output || '' }}" \
  "$(sed -n 's/^ *\(result: .*structured_output.*\)$/\1/p' "$here/../workflows/architecture.yml")"

run fill 7 '42; x' </dev/null
expect "a spec that isn't an issue number is a usage error" 2 "$status"
run nothing </dev/null
expect "an unknown command is a usage error" 2 "$status"
expect_in "that says what is accepted" "$out" "usage: architecture-ticket.sh start"

finish "architecture-ticket.sh: all checks passed."
