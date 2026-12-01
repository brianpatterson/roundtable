#!/usr/bin/env bash
# Checks that scripts/check-scripts.sh runs every test-*.sh hermetic, as a factory agent's sandbox
# would: without the job's GITHUB_OUTPUT, GITHUB_STEP_SUMMARY and GITHUB_ENV, and with git's
# safe.bareRepository=explicit. check-scripts.sh runs this test the same way, so it fails there if
# that environment ever stops being set (retro #394). Run on its own, outside check-scripts.sh, it
# fails wherever those variables are set or git allows implicit bare repositories.
set -euo pipefail

failures=0
fail() { echo "FAIL: $1"; failures=$((failures + 1)); }

for var in GITHUB_OUTPUT GITHUB_STEP_SUMMARY GITHUB_ENV; do
  [ -z "${!var+set}" ] || fail "$var is set: a test could write to the job's own file"
done
bare=$(git config safe.bareRepository || true)
[ "$bare" = explicit ] || fail "git's safe.bareRepository is '$bare', not explicit"

[ "$failures" -eq 0 ] || exit 1
echo "check-scripts.sh runs the tests hermetic."
