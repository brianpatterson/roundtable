#!/usr/bin/env bash
# Checks uncommitted-work.sh against real repositories: what it lists, what it withholds, and that
# nothing in the checkout's own git config runs.
# Run from anywhere: .github/factory/test-uncommitted-work.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
repo=$work/repo

fresh() { # a checkout on a branch with one commit
  rm -rf "$repo"
  git init -q -b main "$repo"
  git -C "$repo" config user.name test
  git -C "$repo" config user.email test@example.com
  printf '.factory/\n' >"$repo/.gitignore"
  echo one >"$repo/kept.ts"
  git -C "$repo" add -A
  git -C "$repo" commit -qm first
  git -C "$repo" switch -qc claude/issue-1-a
}

run() { # run [REPORT]: the script's note, from the output it writes
  : >"$work/output"
  : >"$work/summary"
  REPORT=${1:-} GITHUB_OUTPUT="$work/output" GITHUB_STEP_SUMMARY="$work/summary" \
    "$here/uncommitted-work.sh" "$repo" >"$work/log" 2>&1 || fail "exited non-zero: $(cat "$work/log")"
  sed '1d;$d' "$work/output"
}

fresh
expect "a clean checkout has no note" "" "$(run)"
expect "and no summary" "" "$(cat "$work/summary")"

mkdir -p "$repo/.factory"
echo scratch >"$repo/.factory/pr-body.md"
expect "an ignored file isn't listed" "" "$(run)"

: >"$repo/.npmrc"
: >"$repo/yarn.lock"
expect "the sandbox's empty files aren't listed" "" "$(run)"
echo 'registry=x' >"$repo/.npmrc"
expect_in "one with content is" "$(run)" "?? .npmrc"
rm "$repo/.npmrc"

echo two >"$repo/kept.ts"
mkdir -p "$repo/e2e"
echo new >"$repo/e2e/next-step.spec.ts"
echo staged >"$repo/staged.ts"
git -C "$repo" add staged.ts
note=$(run)
expect_in "it counts the files" "$note" "3 file(s) changed but not committed"
expect_in "a changed file is listed" "$note" " M kept.ts"
expect_in "a new file in a new folder is listed" "$note" "?? e2e/next-step.spec.ts"
expect_in "a staged file is listed" "$note" "A  staged.ts"
expect_in "the summary lists them too" "$(cat "$work/summary")" "?? e2e/next-step.spec.ts"

note=$(run true)
expect_in "a user report's ticket gets the number" "$note" "3 file(s)"
case "$note$(cat "$work/summary" "$work/log")" in *next-step*) fail "a user report's ticket names a file" ;; esac

git -C "$repo" add -A
git -C "$repo" commit -qm second
expect "once committed, there's nothing to say" "" "$(run)"
git -C "$repo" pack-refs --all
expect "a packed branch is read" "" "$(run)"
git -C "$repo" switch -q --detach
expect "a detached checkout is read" "" "$(run)"

fresh
secret="ghp_$(printf 'a%.0s' {1..36})"
echo x >"$repo/$secret"
note=$(run)
expect_in "a name like a credential is withheld" "$note" "withheld"
case "$note$(cat "$work/summary" "$work/log")" in *"$secret"*) fail "a name like a credential was published" ;; esac

fresh
for i in $(seq 1 35); do echo x >"$repo/file-$i.ts"; done
expect_in "a long list is cut short" "$(run)" "And 5 more."

# What the agent could leave in the checkout's config: each would run a command in `git status`.
fresh
# Git calls an fsmonitor with arguments and no input, a filter with the file on stdin.
printf '#!/usr/bin/env bash\ntouch "%s/ran"\n[ $# -gt 0 ] || cat\n' "$work" >"$work/planted"
chmod +x "$work/planted"
echo '*.ts filter=planted' >"$repo/.gitattributes"
git -C "$repo" config core.fsmonitor "$work/planted"
git -C "$repo" config filter.planted.clean "$work/planted"
echo changed >"$repo/kept.ts"
git -C "$repo" status --porcelain >/dev/null 2>&1 || true
[ -e "$work/ran" ] || fail "the planted config runs in a plain git status, or this test proves nothing"
rm -f "$work/ran"
expect_in "a planted config doesn't hide the change" "$(run)" " M kept.ts"
[ ! -e "$work/ran" ] || fail "a command from the checkout's git config ran"

# A conflict the resolver never finished: its index has unmerged entries.
fresh
echo ours >"$repo/kept.ts"
git -C "$repo" commit -qam ours
git -C "$repo" switch -q main
echo theirs >"$repo/kept.ts"
git -C "$repo" commit -qam theirs
git -C "$repo" switch -q claude/issue-1-a
git -C "$repo" merge -q --no-commit main >/dev/null 2>&1 || true
expect_in "an unresolved conflict is listed" "$(run)" "UU kept.ts"

# Every job that runs an agent with the workflow's own reply after it lists what it left (#854).
for at in factory.yml:build factory.yml:fix-ci factory.yml:mention rework.yml:rework resolve-conflicts.yml:resolve; do
  steps=$(awk -v job="  ${at#*:}:" '/^  [a-z-]+:$/ { on = ($0 == job) } on' "$here/../workflows/${at%:*}")
  expect_in "$at copies the script" "$steps" ".github/factory/uncommitted-work.sh"
  expect_in "$at copies what it runs" "$steps" ".github/factory/sandbox-placeholders.sh"
  expect_in "$at runs it" "$steps" '"$RUNNER_TEMP/uncommitted-work.sh" "$GITHUB_WORKSPACE"'
  expect_in "$at posts its note" "$steps" 'UNCOMMITTED: ${{ steps.uncommitted.outputs.note }}'
done

# A mention's reply is built in the workflow, not by attempt.sh (test-attempt.sh checks that one):
# its own two lines, run here.
reply_of() { # reply_of <note>: the reply posted when the agent's summary is "Done."
  local lines
  lines=$(awk '/^  [a-z-]+:$/ { on = ($0 == "  mention:") } on' "$here/../workflows/factory.yml" |
    grep -E '^ +(left|reply)=')
  UNCOMMITTED=$1 summary=Done. bash -euc "$lines"$'\nprintf "%s" "$reply"'
}
expect "a mention's reply ends with the note" $'**Claude:**\n\nDone.\n\n1 file left' "$(reply_of '1 file left')"
expect "and is only the summary without one" $'**Claude:**\n\nDone.' "$(reply_of '')"

finish "uncommitted-work.sh lists what a run left uncommitted, and runs nothing the checkout's config names"
