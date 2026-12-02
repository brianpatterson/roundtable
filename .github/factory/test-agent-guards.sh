#!/usr/bin/env bash
# shellcheck disable=SC2015 # `check && pass || fail`: fail runs when either half fails, as a test wants
# Checks the guards every agent job runs after its agent (ADR-0029, ADR-0048):
# takedown-credentials.sh, flag-suspicious.sh and protected-changes.sh, against a stand-in gh,
# and explain-failure.sh on a canned output file. Run from anywhere: .github/factory/test-agent-guards.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"
# A job's own output files: explain-failure.sh writes to them when set, and in a factory agent's
# sandbox they're read-only. Each call below names its own (retro #394).
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY GITHUB_ENV

token="ghp_$(printf 'a%.0s' {1..36})"
# Issue 5 has a clean comment of the agent's (1), one with a token (2) and one by someone else with
# a token (3, not the agent's: left alone). PR 7's description is clean, PR 8's holds a token.
jq -n --arg t "$token" '[{id:1,user:{login:"claude[bot]"},body:"done"},{id:2,user:{login:"claude[bot]"},body:("key " + $t)},{id:3,user:{login:"someone"},body:$t}]' >"$work/comments.json"
echo "done" >"$work/comment-1.txt"
echo "key $token" >"$work/comment-2.txt"
echo "Closes #5" >"$work/pr-7.txt"
echo "Closes #5 $token" >"$work/pr-8.txt"
fake_gh <<'ROUTES'
  "api repos/o/r/issues/5/comments"*) answer comments.json ;;
  "api repos/o/r/issues/comments/"[12]" "*) cat "$GH_FIXTURES/comment-${2##*/}.txt" ;;
  "pr view "[78]" "*) cat "$GH_FIXTURES/pr-$3.txt" ;;
ROUTES
: >"$work/calls"

status=0
GH=$work/gh GITHUB_REPOSITORY=o/r NUMBER=5 PRS="7 8 8" "$here/takedown-credentials.sh" >/dev/null 2>&1 || status=$?
writes=$(cat "$work/calls")
[ "$status" -ne 0 ] || fail "a leak fails the step"
grep -q "api -X DELETE repos/o/r/issues/comments/2" <<<"$writes" || fail "the agent's comment with a token is deleted"
! grep -q "comments/1\$\|comments/3" <<<"$writes" || fail "a clean comment, or someone else's, is left alone"
grep -q "pr edit 8 -R o/r --body" <<<"$writes" || fail "a description with a token is replaced"
! grep -q "pr edit 7" <<<"$writes" || fail "a clean description is left alone"
[ "$(grep -c "pr edit 8" <<<"$writes")" = 1 ] || fail "a pull request listed twice is checked once"

: >"$work/calls"
status=0
GH=$work/gh GITHUB_REPOSITORY=o/r NUMBER=6 PRS="" "$here/takedown-credentials.sh" >/dev/null 2>&1 || status=$?
[ "$status" -eq 0 ] || fail "nothing to take down passes"

: >"$work/calls"
status=0
GH=$work/gh GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o GITHUB_SERVER_URL=https://github.com GITHUB_RUN_ID=9 NUMBER=5 "$here/flag-suspicious.sh" || status=$?
[ "$status" -ne 0 ] || fail "flagging a suspicious run fails the step"
grep -q "issue edit 5 -R o/r --add-label needs-human" "$work/calls" || fail "a suspicious run is labeled needs-human"
grep -q "actions/runs/9" "$work/calls" || fail "the comment links the run"
grep -q "issue comment 5 -R o/r --body @o, the factory's agent tried" "$work/calls" ||
  fail "and the Owner is told, by a mention (ADR-0094)"

echo '[{"type":"result","result":"model not found"}]' >"$work/claude-execution-output.json"
output=$(RUNNER_TEMP=$work GITHUB_STEP_SUMMARY=$work/summary "$here/explain-failure.sh" fixer)
case "$output" in *"The fixer failed: model not found"*) ;; *) fail "the failure names who failed and why: [$output]" ;; esac
grep -q "model not found" "$work/summary" || fail "the reason goes in the step summary"

# The reason is also an output, for the summary the workflow posts; a failure leaves no result.
: >"$work/out"
RUNNER_TEMP=$work GITHUB_STEP_SUMMARY=$work/summary GITHUB_OUTPUT=$work/out "$here/explain-failure.sh" agent >/dev/null
grep -qx "reason=model not found" "$work/out" || fail "the reason is an output: [$(cat "$work/out")]"
! grep -q "^result=" "$work/out" || fail "a failure recovers no answer"

# Over the turn cap: the agent answered (#132), and the action dropped its structured_output.
# The answer is recovered whether the CLI put it in structured_output or in result as JSON text.
for last in \
  '{"type":"result","subtype":"success","num_turns":179,"structured_output":{"outcome":"built","branch":"claude/issue-1-x","summary":"Opened #2.\nDone."}}' \
  '{"type":"result","subtype":"success","num_turns":179,"result":"{\"outcome\":\"built\",\"branch\":\"claude/issue-1-x\",\"summary\":\"Opened #2.\\nDone.\"}"}'; do
  echo "[{\"type\":\"system\"},$last]" >"$work/claude-execution-output.json"
  : >"$work/out"
  output=$(RUNNER_TEMP=$work GITHUB_STEP_SUMMARY=$work/summary GITHUB_OUTPUT=$work/out "$here/explain-failure.sh" agent)
  result=$(sed -n 's/^result=//p' "$work/out")
  [ "$(jq -r .branch <<<"$result" 2>/dev/null)" = claude/issue-1-x ] || fail "an answer over the turn cap is recovered: [$result]"
  [ "$(grep -c . "$work/out")" = 2 ] || fail "a multi-line summary stays on one output line: [$(cat "$work/out")]"
  grep -q "^reason=.*179 turns" "$work/out" || fail "the reason names the turns"
  case "$output" in *"::warning::"*) ;; *) fail "a recovered run is a warning, not an error: [$output]" ;; esac
done

# Out of turns before answering, or an answer that isn't an object: nothing to recover.
for last in \
  '{"type":"result","subtype":"error_max_turns","num_turns":150,"errors":["Reached maximum number of turns (150)"]}' \
  '{"type":"result","subtype":"success","result":"Done, no JSON."}'; do
  echo "[$last]" >"$work/claude-execution-output.json"
  : >"$work/out"
  RUNNER_TEMP=$work GITHUB_STEP_SUMMARY=$work/summary GITHUB_OUTPUT=$work/out "$here/explain-failure.sh" agent >/dev/null
  ! grep -q "^result=" "$work/out" || fail "nothing is recovered from $last"
  grep -q "^reason=." "$work/out" || fail "a reason is given for $last"
done
grep -q "maximum number of turns" "$work/summary" || fail "running out of turns says so"

rm "$work/claude-execution-output.json"
: >"$work/out"
RUNNER_TEMP=$work GITHUB_OUTPUT=$work/out "$here/explain-failure.sh" agent >/dev/null
grep -qx "reason=it failed before writing its output" "$work/out" || fail "no output file still gives a reason"

# protected-changes.sh, which every agent job runs on what its agent pushed (ADR-0029).
fake_gh "$work/gh-compare" <<'ROUTES'
  "api repos/o/r/compare/"*) answer compare.json ;;
ROUTES
protected() { # protected <compare JSON, or "fails">: sets code and out
  if [ "$1" = fails ]; then rm -f "$work/compare.json"; else echo "$1" >"$work/compare.json"; fi
  code=0
  out=$(GH=$work/gh-compare GITHUB_REPOSITORY=o/r "$here/protected-changes.sh" a b 2>/dev/null) || code=$?
}
protected '{"files":[{"filename":"docs/a.md"},{"filename":"apps/web/x.ts"}]}'
[ "$code" = 0 ] && [ -z "$out" ] || fail "no protected file: exit 0, nothing printed ($code: $out)"
protected '{"files":[]}'
[ "$code" = 0 ] || fail "no changes at all: exit 0 ($code)"
protected '{"files":[{"filename":"docs/a.md"},{"filename":".github/workflows/ci.yml"},{"filename":"CLAUDE.md"},{"filename":".claude/settings.json"}]}'
[ "$code" = 1 ] && [ "$out" = $'.github/workflows/ci.yml\nCLAUDE.md\n.claude/settings.json' ] ||
  fail "protected files: exit 1, each printed ($code: $out)"
protected '{"files":[{"filename":"docs/CLAUDE.md"},{"filename":"apps/.github/x"}]}'
[ "$code" = 0 ] || fail "only paths at the root count ($code)"
protected '{"files":[{"filename":"docs/ci.yml","previous_filename":".github/workflows/ci.yml","status":"renamed"}]}'
[ "$code" = 1 ] && [ "$out" = .github/workflows/ci.yml ] || fail "a file moved out of .github/ counts by its old name ($code: $out)"
protected '{"files":[{"filename":".claude/x.json","previous_filename":"docs/x.json","status":"renamed"}]}'
[ "$code" = 1 ] && [ "$out" = .claude/x.json ] || fail "a file moved into .claude/ counts by its new name ($code: $out)"
protected '{"files":[{"filename":"docs/b.md","previous_filename":"docs/a.md","status":"renamed"}]}'
[ "$code" = 0 ] || fail "a rename outside the protected paths passes ($code)"
protected fails
[ "$code" = 2 ] || fail "a failed compare: exit 2, never a pass ($code)"
protected '{"message":"Not Found"}'
[ "$code" = 2 ] || fail "an answer without files: exit 2 ($code)"
protected "$(jq -n '{files: [range(300) | {filename: "f\(.)"}]}')"
[ "$code" = 2 ] || fail "300 files, the compare's limit: exit 2, since more may be unlisted ($code)"

# An agent's text goes out as the workflow only behind fixed text of the step's own, so it never opens
# with a marker the factory reads as a step it took (a review, a merge into a Batch).
bad=$(grep -nE "gh (issue|pr) comment .*--body \"(\\\$summary|\\\$\(printf '%s)|body=\\\$\(printf '%s" "$here/../workflows/"*.yml || true)
expect "agent text posted as the workflow opens with fixed text" "" "$bad"

finish "All agent guard checks pass."
