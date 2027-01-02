#!/usr/bin/env bash
# Which strings the API's Stryker ignorer hides (ADR-0027): tools/stryker/effect-ignorer.test.mjs.
# Run from anywhere: scripts/test-stryker-effect-ignorer.sh
set -euo pipefail
node --test "$(dirname "$0")/../tools/stryker/effect-ignorer.test.mjs"
