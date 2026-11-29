#!/usr/bin/env bash
# Tests sandbox-placeholders.sh: `clear` removes only empty regular files by the sandbox's names,
# at the root, and `list` removes nothing.
# Run from anywhere: .github/factory/test-sandbox-placeholders.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

tree=$work/tree
mkdir -p "$tree/apps"
cd "$tree" || exit 1
: >.npmrc
: >yarn.lock
printf 'SECRET=1\n' >.env
ln -s .npmrc .yarnrc
mkdir bunfig.toml
: >apps/.npmrc       # not at the root
: >.env.example      # not one of the names
printf 'x\n' >target # what a symlink by one of the names points at
ln -sf target .gitmodules

out=$("$here/sandbox-placeholders.sh" list)
expect_in "list names an empty file" "$out" ".npmrc: a file of 0 bytes"
expect_in "list names a file with content" "$out" ".env: a file of 9 bytes"
[ -f .npmrc ] && [ -f yarn.lock ] || fail "list removed a file"

out=$("$here/sandbox-placeholders.sh" clear)
expect_in "clear says what it removed" "$out" ".npmrc: empty, removed"
[ ! -e .npmrc ] || fail "an empty .npmrc was kept"
[ ! -e yarn.lock ] || fail "an empty yarn.lock was kept"
expect "a file with content" "SECRET=1" "$(cat .env)"
expect_in "clear says it kept a file with content" "$out" ".env: a file of 9 bytes, kept"
[ -L .yarnrc ] || fail "a symlink was removed"
expect_in "clear keeps a symlink" "$out" ".yarnrc: a symlink, kept"
[ -L .gitmodules ] && [ -f target ] || fail "a symlink to a file was followed or removed"
[ -d bunfig.toml ] || fail "a directory was removed"
expect_in "clear keeps a directory" "$out" "bunfig.toml: not a regular file, kept"
[ -f apps/.npmrc ] || fail "a file below the root was removed"
[ -f .env.example ] || fail "a file by another name was removed"

empty=$work/empty
mkdir "$empty"
cd "$empty" || exit 1
expect "none present" "None of the sandbox's placeholder names is here." "$("$here/sandbox-placeholders.sh" clear)"

"$here/sandbox-placeholders.sh" 2>/dev/null && fail "no mode was accepted"
"$here/sandbox-placeholders.sh" remove 2>/dev/null && fail "an unknown mode was accepted"

finish "sandbox-placeholders.sh: ok"
