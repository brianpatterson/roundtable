#!/usr/bin/env bash
# The shell and workflow checks, run by `pnpm check` and by CI's `check` job alike, so a branch
# that passes `pnpm check` passes these in CI too. PR 340 failed CI on a ShellCheck finding that
# `pnpm check` never ran. Three steps, all run, then it fails if any did:
#   1. ShellCheck on every tracked `*.sh`, the factory's guards included. .shellcheckrc lists the
#      notes switched off and why.
#   2. actionlint on the workflows: expressions, job references, action inputs, and ShellCheck on
#      each `run:` script. The pinned image when docker is up (CI), else an `actionlint` on PATH,
#      else skipped with a notice (a factory agent's sandbox has neither; CI runs it).
#   3. Every test-*.sh in .github/factory/, scripts/ and deploy/, so a new one runs without being
#      listed anywhere: a factory ticket can add one, and its sandbox can't edit the workflows
#      (retro #281). Each script's header names what it pins and the ADR behind it. Run through
#      bash: a factory agent's new test has its executable bit only in git, not on disk.
#      Each runs hermetic, as in a factory agent's sandbox: without the job's GITHUB_OUTPUT,
#      GITHUB_STEP_SUMMARY and GITHUB_ENV (read-only there; here a test would write into CI's own
#      outputs) and with git's safe.bareRepository=explicit (a bare repository is addressed with
#      --git-dir, never found by `git -C`). So CI fails a test the sandbox would (retro #394).
#      scripts/test-hermetic.sh fails if this environment stops being set.
# On GitHub Actions each failure is an error annotation and each test a collapsed group.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

# Dependabot doesn't update an image run this way: bump the tag and digest together.
ACTIONLINT_IMAGE=rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667

ci=${GITHUB_ACTIONS:-}
failed=0

fail() { # fail <file> <message>
  failed=1
  if [ -n "$ci" ]; then echo "::error file=$1::$2"; else echo "FAILED: $2" >&2; fi
}

group() { [ -z "$ci" ] || echo "::group::$1"; }
endgroup() { [ -z "$ci" ] || echo "::endgroup::"; }

group ShellCheck
git ls-files -z '*.sh' | xargs -0 shellcheck || fail scripts/check-scripts.sh "ShellCheck found problems (above)"
endgroup

group actionlint
if docker info >/dev/null 2>&1; then
  docker run --rm -v "$PWD":/repo:ro -w /repo "$ACTIONLINT_IMAGE" -color ||
    fail scripts/check-scripts.sh "actionlint found problems (above)"
elif command -v actionlint >/dev/null; then
  actionlint -color || fail scripts/check-scripts.sh "actionlint found problems (above)"
else
  echo "actionlint skipped: no docker and no actionlint on PATH. CI runs it."
fi
endgroup

hermetic() { # hermetic <test>
  # Added after any git settings the caller passes this way, not in place of them.
  local n=${GIT_CONFIG_COUNT:-0}
  env -u GITHUB_OUTPUT -u GITHUB_STEP_SUMMARY -u GITHUB_ENV \
    GIT_CONFIG_COUNT=$((n + 1)) "GIT_CONFIG_KEY_$n=safe.bareRepository" "GIT_CONFIG_VALUE_$n=explicit" \
    bash "$1"
}

for test in .github/factory/test-*.sh scripts/test-*.sh deploy/test-*.sh; do
  group "$test"
  if [ -n "$ci" ]; then
    hermetic "$test" || fail "$test" "$test failed"
  else
    # Locally only a failure's output is shown: the passing ones would bury it.
    out=$(hermetic "$test" 2>&1) || {
      printf '%s\n' "$out" >&2
      fail "$test" "$test failed"
    }
  fi
  endgroup
done

[ "$failed" -eq 0 ] && echo "Shell and workflow checks passed."
exit "$failed"
