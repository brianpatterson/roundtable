#!/usr/bin/env bash
# Checks codeql.yml's "Fail on findings in changed files" step, run as the workflow has it against a
# stand-in gh: each finding's file and line are in the log's text, where the CI fixer reads them
# (retro #811), and nothing in a pull request's paths or messages can start a workflow command.
# Run from anywhere: .github/factory/test-codeql-findings.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# The step's own script: what's indented under its `run: |`.
awk '/- name: Fail on findings in changed files/ { step = 1 }
  step && /^        run: \|$/ { script = 1; next }
  script && /^ {0,9}[^ ]/ { exit }
  script { sub(/^ {10}/, ""); print }' "$here/../workflows/codeql.yml" >"$work/step.sh"
grep -q 'code-scanning/alerts' "$work/step.sh" || fail "the step's script isn't where this test looks"

fake_gh <<'ROUTES'
  "api --paginate repos/o/r/pulls/7/files"*) answer files.json ;;
  "api --paginate --jq .[] repos/o/r/code-scanning/alerts?ref=refs/pull/7/merge"*) answer alerts.json ;;
ROUTES

# alert <path> <line> <message> [<category>]
alert() {
  jq -n --arg p "$1" --argjson l "$2" --arg m "$3" --arg c "${4:-/language:javascript-typescript}" \
    '{rule: {id: "js/incomplete-sanitization"}, most_recent_instance: {category: $c, location: {path: $p, start_line: $l}, message: {text: $m}}}'
}
status=0
step() {
  status=0
  # As Actions runs it: bash -e, with gh on PATH.
  PATH=$work:$PATH GITHUB_REPOSITORY=o/r PR=7 CATEGORY=/language:javascript-typescript bash -e "$work/step.sh" 2>&1 || status=$?
}

jq -n '[$ARGS.positional[] | {filename: .}]' --args src/a.ts '::warning::x.ts' 'b,c:d%.ts' >"$work/files.json"
{
  alert src/a.ts 60 'This does not escape backslashes.'
  alert src/old.ts 3 'An older alert.'
  alert src/a.ts 9 "The other language's." /language:actions
} | jq -s . >"$work/alerts.json"
output=$(step) && status=$(step >/dev/null; echo "$status")
expect "a finding fails the step" 1 "$status"
expect "its file and line as plain text, then as an annotation whose message names them too" \
  "Finding: src/a.ts:60 js/incomplete-sanitization: This does not escape backslashes.
::error file=src/a.ts,line=60::CodeQL js/incomplete-sanitization at src/a.ts:60: This does not escape backslashes." "$output"

# A path or a message that tries to start a command: the only lines that open one are the step's.
{
  alert '::warning::x.ts' 1 $'one\n::set-output name=a::b\r::stop-commands::x ##[add-mask]y'
  alert 'b,c:d%.ts' 2 '100% safe%0A::notice::z'
} | jq -s . >"$work/alerts.json"
output=$(step)
expect "one plain line and one annotation each" "4" "$(wc -l <<<"$output" | tr -d ' ')"
expect "no other line opens a command" "2" "$(tr '\r' '\n' <<<"$output" | grep -cE '^[[:space:]]*::')"
expect "nor does one within a line" "" "$(grep -F '##[' <<<"$output" || true)"
expect_in "a path starting a command is only text" "$output" "Finding: ::warning::x.ts:1 js/incomplete-sanitization: one ::set-output"
expect_in "a property and a message are escaped as the runner reads them" "$output" \
  "::error file=b%2Cc%3Ad%25.ts,line=2::CodeQL js/incomplete-sanitization at b,c:d%25.ts:2: 100%25 safe%250A::notice::z"

echo '[]' >"$work/alerts.json"
output=$(step) && status=$(step >/dev/null; echo "$status")
expect "no finding passes" "0 No CodeQL findings in the files this pull request changed." "$status $output"

# No file list isn't an empty one: #907's diff was too long for GitHub, and the step passed unread.
rm "$work/files.json"
output=$(step) && status=$(step >/dev/null; echo "$status")
expect "a file list GitHub refuses fails the step" 1 "$status"
expect "and never says there are no findings" "" "$(grep 'No CodeQL findings' <<<"$output" || true)"

finish "CodeQL's findings are readable in the log, and start no workflow command"
