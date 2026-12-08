#!/usr/bin/env bash
# Checks when a build's `requeue` is trusted (ADR-0122): only on main, from a start commit, when
# GitHub shows main changed a workflow since; anything else is
# `needs-info`, a compare GitHub can't answer included.
# Run from anywhere: .github/factory/test-requeue.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "api repos/o/r/compare/s-workflow...main") answer workflow.json ;;
  "api repos/o/r/compare/s-docs...main") answer docs.json ;;
  "api repos/o/r/compare/s-claude...main") answer claude.json ;;
  "api repos/o/r/compare/s-factory...main") answer factory.json ;;
  "api repos/o/r/compare/s-renamed...main") answer renamed.json ;;
ROUTES
echo '{"files":[{"filename":".github/workflows/conductor.yml"}]}' >"$work/workflow.json"
echo '{"files":[{"filename":"docs/roadmap.md"}]}' >"$work/docs.json"
echo '{"files":[{"filename":"docs/CLAUDE.md","previous_filename":"CLAUDE.md"}]}' >"$work/claude.json"
echo '{"files":[{"filename":".github/factory/reviewer.md"}]}' >"$work/factory.json"
echo '{"files":[{"filename":"docs/ci.yml","previous_filename":".github/workflows/ci.yml"}]}' >"$work/renamed.json"

decide() { # decide <outcome> <base> <start>: requeue or needs-info
  if GH="$work/gh" GITHUB_REPOSITORY=o/r "$here/requeue.sh" "$@" 2>/dev/null; then
    echo requeue
  else
    echo needs-info
  fi
}

expect "main changed a workflow since the start: build it again" requeue "$(decide requeue main s-workflow)"
expect "a workflow renamed away counts" requeue "$(decide requeue main s-renamed)"
expect "CLAUDE.md alone doesn't refuse a push: needs-info" needs-info "$(decide requeue main s-claude)"
expect "nor another file under .github/: needs-info" needs-info "$(decide requeue main s-factory)"
expect "main changed only other files: needs-info" needs-info "$(decide requeue main s-docs)"
expect "GitHub can't compare: needs-info" needs-info "$(decide requeue main s-unknown)"
expect "into a Batch branch: needs-info" needs-info "$(decide requeue batch/x s-workflow)"
expect "no start commit: needs-info" needs-info "$(decide requeue main '')"
expect "another outcome: needs-info" needs-info "$(decide needs-info main s-workflow)"
expect "no outcome: needs-info" needs-info "$(decide '' main s-workflow)"

finish "requeue.sh trusts a requeue only when main changed a workflow since the build started"
