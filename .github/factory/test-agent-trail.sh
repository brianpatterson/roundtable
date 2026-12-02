#!/usr/bin/env bash
# Checks the agent trail (ADR-0064): it keeps what the agent did and none of what it read or said.
# Run from anywhere: .github/factory/test-agent-trail.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

repo="$work/repo"
mkdir -p "$repo/apps/api/src"

run() { # run [job]; sets status, out, trail (the file's contents, or empty)
  status=0
  out=$(RUNNER_TEMP="$work" GITHUB_WORKSPACE="$repo" "$here/agent-trail.sh" "${1:-build}" 2>&1) || status=$?
  trail=$(cat "$work/agent-trail/trail.json" 2>/dev/null || true)
}

cat >"$work/claude-execution-output.json" <<'JSON'
[
  {"type": "system", "subtype": "init"},
  {"type": "assistant", "message": {"content": [
    {"type": "text", "text": "The report says the user's name is Jane Example."},
    {"type": "tool_use", "id": "a", "name": "Read", "input": {"file_path": "apps/api/src/server.ts"}},
    {"type": "tool_use", "id": "b", "name": "Read", "input": {"file_path": "/home/runner/work/_temp/user-report/description.txt"}},
    {"type": "tool_use", "id": "c", "name": "Grep", "input": {"pattern": "Jane Example", "path": "apps/api"}},
    {"type": "tool_use", "id": "d", "name": "Bash", "input": {"command": "pnpm --filter @roundtable/api test -- rounds.test.ts && echo 'Jane Example' | wc -l"}},
    {"type": "tool_use", "id": "e", "name": "Edit", "input": {"file_path": "apps/api/src/new file.ts", "old_string": "secret", "new_string": "Jane Example"}},
    {"type": "tool_use", "id": "f", "name": "Agent", "input": {"subagent_type": "Explore", "prompt": "find Jane Example"}},
    {"type": "tool_use", "id": "g", "name": "Bash", "input": {"command": "pnpm --filter @roundtable/web test:browser"}},
    {"type": "tool_use", "id": "h", "name": "Bash", "input": {"command": "gh pr create --base main"}},
    {"type": "tool_use", "id": "i", "name": "Bash", "input": {"command": "gh pr create --base main"}},
    {"type": "tool_use", "id": "j", "name": "Bash", "input": {"command": "touch /etc/x"}},
    {"type": "tool_use", "id": "k", "name": "Bash", "input": {"command": "gh issue view 9"}},
    {"type": "tool_use", "id": "l", "name": "Read", "input": {"file_path": "missing.ts"}},
    {"type": "tool_use", "id": "m", "name": "Bash", "input": {"command": "git push origin x"}},
    {"type": "tool_use", "id": "n", "name": "Bash", "input": {"command": "git fetch origin"}}
  ]}},
  {"type": "user", "message": {"content": [
    {"type": "tool_result", "tool_use_id": "a", "content": "export const server = 1"},
    {"type": "tool_result", "tool_use_id": "d", "is_error": true, "content": "FAIL rounds.test.ts: Jane Example"},
    {"type": "tool_result", "tool_use_id": "g", "is_error": true, "content": "Claude requested permissions to use Bash, but you haven't granted it yet."},
    {"type": "tool_result", "tool_use_id": "h", "is_error": true, "content": [{"type": "text", "text": "HTTP 502: Bad Gateway for Jane Example"}]},
    {"type": "tool_result", "tool_use_id": "i", "is_error": true, "content": "a pull request for branch \"x\" into branch \"main\" already exists"},
    {"type": "tool_result", "tool_use_id": "j", "is_error": true, "content": "touch: /etc/x: Operation not permitted"},
    {"type": "tool_result", "tool_use_id": "k", "is_error": true, "content": "GraphQL: Could not resolve to an issue with the number of 9."},
    {"type": "tool_result", "tool_use_id": "l", "is_error": true, "content": "File does not exist. Permission denied."},
    {"type": "tool_result", "tool_use_id": "m", "content": "not found"},
    {"type": "tool_result", "tool_use_id": "n", "is_error": true, "content": "fatal: unable to access: Could not resolve host: github.com"}
  ]}},
  {"type": "result", "subtype": "success", "num_turns": 12, "duration_ms": 345000, "total_cost_usd": 1.5,
   "permission_denials": [{"tool_name": "Bash", "tool_use_id": "g", "tool_input": {"command": "pnpm --filter @roundtable/web test:browser"}}], "result": "Built it for Jane Example"}
]
JSON

run build
expect "a readable transcript exits 0" 0 "$status"
[ -n "$trail" ] || fail "writes a trail"
[[ "$trail" != *Jane* ]] || fail "keeps none of what the agent read, searched for, wrote or said"
[[ "$trail" != *secret* ]] || fail "keeps no edit's text"
expect "names the job" build "$(jq -r .job <<<"$trail")"
expect "keeps the outcome" success "$(jq -r .outcome <<<"$trail")"
expect "keeps the turns" 12 "$(jq -r .turns <<<"$trail")"
expect "keeps the duration" 345000 "$(jq -r .duration_ms <<<"$trail")"
expect "keeps the cost" 1.5 "$(jq -r .cost_usd <<<"$trail")"
expect "counts the denials" 1 "$(jq -r .denied <<<"$trail")"
expect "keeps every call, in order" "Read Read Grep Bash Edit Agent Bash Bash Bash Bash Bash Read Bash Bash" "$(jq -r '[.calls[].tool] | join(" ")' <<<"$trail")"
expect "shows a plain file in the repository" apps/api/src/server.ts "$(jq -r '.calls[0].target' <<<"$trail")"
expect "hides a file outside the repository" "(outside the repository)" "$(jq -r '.calls[1].target' <<<"$trail")"
expect "shows where a search looked, not what for" apps/api "$(jq -r '.calls[2].target' <<<"$trail")"
expect "shapes a command: programs and plain words" "pnpm --filter @roundtable/api test … && echo … | wc -l" "$(jq -r '.calls[3].target' <<<"$trail")"
expect "hides a path with an unusual part" "…" "$(jq -r '.calls[4].target' <<<"$trail")"
expect "names a subagent's kind only" Explore "$(jq -r '.calls[5].target' <<<"$trail")"
expect "marks a failed call" "false true" "$(jq -r '[.calls[0].error, .calls[3].error] | map(tostring) | join(" ")' <<<"$trail")"
expect "marks only the refused call denied: succeeded, failed, refused" "false false true" "$(jq -r '[.calls[0].denied, .calls[3].denied, .calls[6].denied] | map(tostring) | join(" ")' <<<"$trail")"
expect "a refused call failed too" true "$(jq -r '.calls[6].error' <<<"$trail")"
expect "every call says whether it was refused" 14 "$(jq '[.calls[] | select(.denied | type == "boolean")] | length' <<<"$trail")"
expect "classes a failed Bash call's error from a fixed list" "other permission denied HTTP 5xx already exists not permitted not found" \
  "$(jq -r '[.calls[3,6,7,8,9,10].error_class] | join(" ")' <<<"$trail")"
expect "classes only failed Bash calls" "null null null" "$(jq -c '[.calls[0,11,12].error_class] | map(tostring) | join(" ")' <<<"$trail" | tr -d '"')"
expect "every class is from the fixed list" 0 "$(jq '[.calls[].error_class | select(. != null and (IN("permission denied", "not permitted", "HTTP 5xx", "already exists", "not found", "other") | not))] | length' <<<"$trail")"
expect "a network failure isn't GitHub's not found" other "$(jq -r '.calls[13].error_class' <<<"$trail")"

# A credential that gets through the shaping anyway (here, in a file name) drops the trail.
cat >"$work/claude-execution-output.json" <<'JSON'
[{"type": "assistant", "message": {"content": [
  {"type": "tool_use", "id": "a", "name": "Read", "input": {"file_path": "ghp_abcdefghijklmnopqrstuvwxyz0123456789"}}
]}}]
JSON
run build
expect "a credential-looking trail still exits 0" 0 "$status"
expect "keeps no trail that matches a credential pattern" "" "$trail"
expect_in "says why" "$out" "credential pattern"

echo 'not json' >"$work/claude-execution-output.json"
run build
expect "an unreadable transcript exits 0" 0 "$status"
expect "leaves no trail for an unreadable transcript" "" "$trail"

rm -f "$work/claude-execution-output.json"
run build
expect "no transcript exits 0" 0 "$status"
expect "leaves no trail without a transcript" "" "$trail"

finish "All agent trail checks passed"
