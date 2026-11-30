#!/usr/bin/env bash
# Checks when the architecture review runs (ADR-0067) against a stand-in gh.
# Run from anywhere: .github/factory/test-select-architecture.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "run list -R owner/repo --workflow architecture.yml --status success"*) answer runs.json ;;
ROUTES

run() { # run <args…>; sets status, out and selected (true when the review runs)
  rm -f "$work/output"
  status=0
  out=$(GH="$work/gh" GITHUB_REPOSITORY=owner/repo GITHUB_OUTPUT="$work/output" "$here/select-architecture.sh" "$@" 2>&1) || status=$?
  selected=$(sed -n 's/^run=//p' "$work/output" 2>/dev/null || true)
}

echo '[]' >"$work/runs.json"
run schedule abc1234def
expect "runs when no review has succeeded yet" true "$selected"
expect_in "names the commit" "$out" "abc1234"

echo '[{"headSha":"old","url":"https://x/runs/1"}]' >"$work/runs.json"
run schedule abc1234def
expect "runs when main changed since the last review" true "$selected"

echo '[{"headSha":"old","url":"https://x/runs/1"},{"headSha":"abc1234def","url":"https://x/runs/2"}]' >"$work/runs.json"
run schedule abc1234def
expect "exits 0 when skipping" 0 "$status"
expect "skips when a review already succeeded on this commit" "" "$selected"
expect_in "links the review that covered it" "$out" "https://x/runs/2"

run workflow_dispatch abc1234def 42
expect "a batch's dispatch skips a commit already reviewed too" "" "$selected"

run workflow_dispatch abc1234def
expect "a dispatch by hand runs even on a commit already reviewed" true "$selected"
expect_in "and says it was started by hand" "$out" "by hand"

rm -f "$work/calls"
run workflow_dispatch abc1234def '42; rm -rf /'
expect "a spec that isn't an issue number fails" 1 "$status"
expect "and selects nothing" "" "$selected"
expect_in "naming the problem" "$out" "spec must be an issue number"

echo '[{"headSha":"abc1234def","url":"https://x/runs/3","displayTitle":"Architecture review of batch/42"}]' >"$work/runs.json"
run schedule abc1234def
expect "a Batch's review on main's commit doesn't count as a review of main" true "$selected"
echo '[{"headSha":"old","url":"https://x/runs/1"},{"headSha":"abc1234def","url":"https://x/runs/2"}]' >"$work/runs.json"

run workflow_dispatch abc1234def 42 batch/42
expect "a Batch runs even on a commit of main already reviewed" true "$selected"
expect_in "and names its branch" "$out" "batch/42"

run workflow_dispatch abc1234def 42 batch/43
expect "a ref that isn't the spec's Batch branch fails" 1 "$status"
expect "and selects nothing" "" "$selected"
expect_in "naming the problem" "$out" "ref must be the spec's Batch branch"

run workflow_dispatch abc1234def '' batch/42
expect "a ref without a spec fails" 1 "$status"

run workflow_dispatch abc1234def 42 'batch/42 --upload-pack=x'
expect "a ref with anything more fails" 1 "$status"

rm "$work/runs.json"
run schedule abc1234def
expect "fails when GitHub can't list the runs, rather than guessing" 1 "$status"
expect "and selects nothing" "" "$selected"

finish "select-architecture.sh: all checks passed."
