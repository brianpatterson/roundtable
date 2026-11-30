#!/usr/bin/env bash
# Checks tools/stryker/killed-set-nightly.sh, which takes the killed-set check's base side from the
# nightly mutation run (ADR-0090), against a stand-in gh and a scratch repository: which run it
# picks, when it stands in for nothing, and which files it leaves to the base's run. Run from
# anywhere: scripts/test-stryker-killed-set-nightly.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/../.github/factory/testlib.sh"
script="$(cd "$(dirname "$0")/../tools/stryker" && pwd)/killed-set-nightly.sh"

# `gh run download` puts each artifact a pattern matches in its own folder under -D, as the real
# one does (checked against run 46432829829, with one artifact and with several).
mkdir -p "$work/bin"
fake_gh "$work/bin/gh" <<'ROUTES'
  "api repos/o/r/actions/workflows/mutation.yml/runs?"*) answer runs.json ;;
  "run download "*)
    [ -d "$GH_FIXTURES/artifacts" ] || refuse
    record
    mkdir -p "${9}"
    cp -R "$GH_FIXTURES/artifacts/." "${9}" ;;
ROUTES

# The repository: the nightly's commit, then a merge base that changed b.ts, then one that also
# changed the test file; and a commit on another branch, after the nightly, that isn't an ancestor.
repo=$work/repo
mkdir -p "$repo/apps/api/src"
git() { command git -C "$repo" -c user.name=t -c user.email=t@t "$@"; }
git init -q
printf a >"$repo/apps/api/src/a.ts"
printf b >"$repo/apps/api/src/b.ts"
printf c >"$repo/apps/api/src/c.ts"
printf t >"$repo/apps/api/src/a.test.ts"
git add .
git commit -qm nightly
nightly=$(git rev-parse HEAD)
printf b2 >"$repo/apps/api/src/b.ts"
git commit -qam base
base=$(git rev-parse HEAD)
printf t2 >"$repo/apps/api/src/a.test.ts"
git commit -qam tests
tests_changed=$(git rev-parse HEAD)
elsewhere=$(git commit-tree -p "$nightly" -m elsewhere "$(git rev-parse "$nightly^{tree}")")

# Newest first, as GitHub lists them: a pull request's run, a fork's run on its own main, a run on
# a commit the merge base doesn't have, then the one to pick, then an older one.
jq -n --arg nightly "$nightly" --arg elsewhere "$elsewhere" '{workflow_runs: [
  {id: 5, event: "pull_request", head_sha: $nightly, head_repository: {full_name: "o/r"}},
  {id: 4, event: "schedule", head_sha: $nightly, head_repository: {full_name: "fork/r"}},
  {id: 3, event: "schedule", head_sha: $elsewhere, head_repository: {full_name: "o/r"}},
  {id: 2, event: "workflow_dispatch", head_sha: $nightly, head_repository: {full_name: "o/r"}},
  {id: 1, event: "schedule", head_sha: $nightly, head_repository: {full_name: "o/r"}}
]}' >"$work/runs.json"

shard() { # shard <n> <file=source>...: a shard's report, one killed mutant per file
  local dir=$work/artifacts/api-mutation-report-$1 files='{}'
  shift
  mkdir -p "$dir"
  for pair in "$@"; do
    files=$(jq --arg f "${pair%%=*}" --arg s "${pair#*=}" '.[$f] = {source: $s, mutants: [{mutatorName: "StringLiteral",
      replacement: "\"\"", status: "Killed", location: {start: {line: 1, column: 1}, end: {line: 1, column: 2}}}]}' <<<"$files")
  done
  jq -n --argjson files "$files" '{files: $files}' >"$dir/mutation.json"
}
shard 1 src/a.ts=a src/b.ts=b
shard 2 src/z.ts=z

run() { # run <merge base> [dir]; sets status, out (stdout) and err (stderr)
  status=0
  out=$(cd "$repo" && PATH="$work/bin:$PATH" GITHUB_REPOSITORY=o/r GH_FIXTURES="$work" \
    "$script" api "$1" src/a.ts,src/b.ts,src/c.ts "${2:-$work/out}" apps/api/src/a.test.ts 2>"$work/err") || status=$?
  err=$(cat "$work/err")
}

run "$base"
expect "succeeds" 0 "$status"
expect "picks the newest run on main's own code before the merge base" "run=2
remaining=src/b.ts,src/c.ts" "$out"
expect "keeps only the file unchanged since the nightly" src/a.ts "$(jq -r '.files | keys | join(",")' "$work/out/nightly.json")"
expect_in "says what stands in" "$err" "stands in for the base on: src/a.ts"
expect_in "downloads only the app's shards" "$(cat "$work/calls")" "run download 2 -R o/r -p api-mutation-report-* -D $work/out"

run "$tests_changed" "$work/out2"
expect "a changed test file: nothing" "0 []" "$status [$out]"
expect_in "a changed test file: says why" "$err" "A test file this pull request touches changed"
[ ! -e "$work/out2" ] || fail "a changed test file: downloads nothing"

run "$elsewhere" "$work/out3"
expect "the elsewhere commit is its own ancestor: picks run 3" "run=3" "$(head -1 <<<"$out")"

jq '.workflow_runs |= map(select(.id == 3))' "$work/runs.json" >"$work/only3.json"
mv "$work/runs.json" "$work/all.json"
cp "$work/only3.json" "$work/runs.json"
run "$base" "$work/out4"
expect "no run before the merge base: nothing" "0 []" "$status [$out]"
expect_in "no run before the merge base: says why" "$err" "No nightly mutation run on main before the merge base"

rm "$work/runs.json"
run "$base" "$work/out5"
expect "GitHub refuses the listing: nothing" "0 []" "$status [$out]"
expect_in "GitHub refuses the listing: says why" "$err" "Can't list the nightly mutation runs"

mv "$work/all.json" "$work/runs.json"
mv "$work/artifacts" "$work/gone"
run "$base" "$work/out6"
expect "no artifact: nothing" "0 []" "$status [$out]"
expect_in "no artifact: says why" "$err" "No report from nightly run 2"

# The download works but holds no report where the glob looks: another layout, or another file.
mkdir -p "$work/artifacts/api-mutation-report-1"
echo 'survivors' >"$work/artifacts/api-mutation-report-1/survivors.md"
run "$base" "$work/out8"
expect "no report in the download: nothing" "0 []" "$status [$out]"
expect_in "no report in the download: says why" "$err" "Nightly run 2 has no api report"

echo 'not json' >"$work/artifacts/api-mutation-report-1/mutation.json"
run "$base" "$work/out7"
expect "a broken report: nothing" "0 []" "$status [$out]"
expect_in "a broken report: says why" "$err" "Can't read nightly run 2's reports"

finish "killed-set-nightly.sh: picks the run, stands in per file, and falls back to the base's run."
