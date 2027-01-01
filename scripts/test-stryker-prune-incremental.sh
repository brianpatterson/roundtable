#!/usr/bin/env bash
# What the nightly mutation run forgets before it reuses results (ADR-0139):
# tools/stryker/prune-incremental.test.mjs.
# Run from anywhere: scripts/test-stryker-prune-incremental.sh
set -euo pipefail
node --test "$(dirname "$0")/../tools/stryker/prune-incremental.test.mjs"
