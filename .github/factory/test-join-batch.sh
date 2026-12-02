#!/usr/bin/env bash
# Checks which architecture findings join a Batch, and how (ADR-0095), against a stand-in gh.
# Run from anywhere: .github/factory/test-join-batch.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "issue view 42 -R owner/repo --json state"*) answer spec.json ;;
  "api repos/owner/repo/issues/7 --jq .id") answer issue.json ;;
  "api --method POST repos/owner/repo/issues/42/sub_issues"*) [ -f "$GH_FIXTURES/refuse-link" ] && refuse; record ;;
ROUTES

run() { # run <args…>; sets status and out
  status=0
  out=$(GH="$work/gh" GITHUB_REPOSITORY=owner/repo "$here/join-batch.sh" "$@" 2>&1) || status=$?
}

echo '{"state":"OPEN"}' >"$work/spec.json"
run which batch/42 42
expect "a review of an open Spec's Batch branch joins that Batch" 42 "$out"

echo '{"state":"CLOSED"}' >"$work/spec.json"
run which batch/42 42
expect "a Batch whose Spec closed (merged) files standalone" "" "$out"
expect "and that isn't a failure" 0 "$status"
echo '{"state":"OPEN"}' >"$work/spec.json"

run which batch/43 42
expect "a ref that is another Spec's Batch branch files standalone" "" "$out"

run which '' 42
expect "a review of main (no ref) files standalone" "" "$out"

run which '' ''
expect "a weekly review (no ref, no spec) files standalone" "" "$out"

run which 'batch/42; x' '42; x'
expect "a spec that isn't an issue number files standalone" "" "$out"

rm "$work/spec.json"
run which batch/42 42
expect "fails when the Spec can't be read, rather than guessing" 1 "$status"

echo '{"id":9007}' >"$work/issue.json"
rm -f "$work/calls"
run link 7 42
expect "linking succeeds" 0 "$status"
expect "makes the issue a sub-issue of the Spec, by its id" \
  "api --method POST repos/owner/repo/issues/42/sub_issues -F sub_issue_id=9007" "$(cat "$work/calls")"
expect_in "and says so" "$out" "#7 joins #42's Batch."

touch "$work/refuse-link"
run link 7 42
expect "a refused link fails" 1 "$status"
expect_in "naming the issue and the Spec for the Owner" "$out" "::error::#7 was filed for #42's Batch"
rm "$work/refuse-link"

rm "$work/issue.json" "$work/calls"
run link 7 42
expect "an issue whose id can't be read fails" 1 "$status"
expect_in "with the same error" "$out" "add it as a sub-issue of #42 by hand"
expect "and links nothing" false "$([ -f "$work/calls" ] && echo true || echo false)"

run link 7 '42; x'
expect "a spec that isn't an issue number is a usage error" 2 "$status"

run nothing
expect "an unknown command is a usage error" 2 "$status"

finish "join-batch.sh: all checks passed."
