#!/usr/bin/env bash
# Whether a build that returned `requeue` is built again, rather than sent back with `needs-info`
# (ADR-0122). The implementer returns it when GitHub refused its push because main changed
# `.github/` while it worked: the App may not push a branch that would undo that (#590), and its
# sandbox can't merge it in. Its word alone isn't enough: GitHub must show main changed a workflow
# (`.github/workflows/`, the only change that refuses the App's push) since the commit the build
# started from.
#
#   requeue.sh <outcome> <base branch> <start commit>
#
# Exits 0 to build it again: the outcome is `requeue`, the base is `main` (a Batch branch takes
# main in itself, ADR-0082), there's a start commit, and protected-changes.sh lists a workflow
# among the protected files that differ between it and main. Exits 1 otherwise, also when GitHub couldn't say. Run from
# beside protected-changes.sh. Needs GITHUB_REPOSITORY; GH overrides the gh binary (tests).
set -euo pipefail

outcome=${1-} base=${2-} start=${3-}
[ "$outcome" = requeue ] && [ "$base" = main ] && [ -n "$start" ] || exit 1

moved=0
files=$("$(dirname "$0")/protected-changes.sh" "$start" main) || moved=$?
[ "$moved" = 1 ] && grep -q '^\.github/workflows/' <<<"$files"
