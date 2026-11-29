#!/usr/bin/env bash
# How the nightly mutation run splits an app into shards (ADR-0078): tools/stryker/shard.test.mjs.
# Run from anywhere: scripts/test-stryker-shard.sh
set -euo pipefail
node --test "$(dirname "$0")/../tools/stryker/shard.test.mjs"
