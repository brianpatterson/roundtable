#!/usr/bin/env bash
# The killed-set check's base side from the nightly mutation run (ADR-0090), for CI's `killed-set`
# job. From the repository's root, with GITHUB_REPOSITORY set and a gh that can read Actions:
#
#   tools/stryker/killed-set-nightly.sh <app> <merge base> <files> <dir> <test file>...
#
# Finds the newest completed mutation.yml run on main, started by its schedule or by hand (never a
# pull request's run, whose branch a fork could name main), on an ancestor of the merge base. When
# none of the given test files changed since that run's commit, downloads the app's shard reports
# into <dir>, one folder per shard, and writes <dir>/nightly.json with each of the comma-separated
# <files> whose source in a report is the file at the merge base (killed-set.mjs nightly).
#
# Prints `run=<id>` and `remaining=<files left for the base's run>`, for $GITHUB_OUTPUT. When the
# nightly can't stand in for any file it prints nothing, says why on stderr and exits 0: the
# base's tests then run on every file, as ADR-0083 had it.
set -euo pipefail

[ $# -ge 5 ] || {
  echo "usage: killed-set-nightly.sh <app> <merge base> <files> <dir> <test file>..." >&2
  exit 2
}
app=$1 base=$2 files=$3 dir=$4
shift 4
comparator="$(cd "$(dirname "$0")" && pwd)/killed-set.mjs"

none() {
  echo "$1: the base's tests run on every file." >&2
  exit 0
}

runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/mutation.yml/runs?branch=main&status=completed&per_page=30" \
  --jq ".workflow_runs[] | select((.event == \"schedule\" or .event == \"workflow_dispatch\") and .head_repository.full_name == \"$GITHUB_REPOSITORY\") | \"\(.id) \(.head_sha)\"") ||
  none "Can't list the nightly mutation runs"

run='' sha=''
while read -r id commit; do
  if [ -n "$id" ] && git merge-base --is-ancestor "$commit" "$base" 2>/dev/null; then
    run=$id sha=$commit
    break
  fi
done <<<"$runs"
[ -n "$run" ] || none "No nightly mutation run on main before the merge base"

# A kill by any other test is the head's too; only these tests can hide a lost one.
git diff --quiet "$sha" "$base" -- "$@" ||
  none "A test file this pull request touches changed after the nightly run on $sha"

gh run download "$run" -R "$GITHUB_REPOSITORY" -p "$app-mutation-report-*" -D "$dir" >&2 ||
  none "No report from nightly run $run"
reports=()
for report in "$dir"/*/mutation.json; do
  [ -e "$report" ] && reports+=("$report")
done
[ "${#reports[@]}" -gt 0 ] || none "Nightly run $run has no $app report"

remaining=$(cd "apps/$app" && node "$comparator" nightly . "$base" "$files" "$dir/nightly.json" "${reports[@]}") ||
  none "Can't read nightly run $run's reports"

echo "Nightly run $run (on $sha) stands in for the base on: $(jq -r '.files | keys | join(" ")' "$dir/nightly.json")" >&2
echo "Left for the base's tests: ${remaining:-none}" >&2
echo "run=$run"
echo "remaining=$remaining"
