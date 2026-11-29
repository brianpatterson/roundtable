#!/usr/bin/env bash
# The disable check on Mutation pull requests (ADR-0084): tools/stryker/disables.test.mjs.
# Run from anywhere: scripts/test-stryker-disables.sh
set -euo pipefail
node --test "$(dirname "$0")/../tools/stryker/disables.test.mjs"
