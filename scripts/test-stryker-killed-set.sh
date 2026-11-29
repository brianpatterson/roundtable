#!/usr/bin/env bash
# The killed-set check on Mutation pull requests (ADR-0083): tools/stryker/killed-set.test.mjs.
# Run from anywhere: scripts/test-stryker-killed-set.sh
set -euo pipefail
node --test "$(dirname "$0")/../tools/stryker/killed-set.test.mjs"
