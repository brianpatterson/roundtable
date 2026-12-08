#!/usr/bin/env bash
# What CI's `mutation` job mutates on a Mutation pull request (ADR-0120): tools/stryker/ticket-mutants.test.mjs.
# Run from anywhere: scripts/test-stryker-ticket-mutants.sh
set -euo pipefail
node --test "$(dirname "$0")/../tools/stryker/ticket-mutants.test.mjs"
