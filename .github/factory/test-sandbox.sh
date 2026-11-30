#!/usr/bin/env bash
# Checks sandbox.sh (ADR-0084): what it runs can write /tmp and the paths it's given only, not
# the rest of the working tree or anything outside; reaches no daemon's socket; sees no variable
# it wasn't given; and leaves no process behind. Needs bubblewrap and unprivileged user
# namespaces; where they're missing (macOS, or inside a factory agent's own sandbox, both of
# which run it through `pnpm check`) it says so and skips, except where REQUIRE_BUBBLEWRAP=1:
# CI's check job sets that after setting both up with isolate-agent, so this runs on every commit.
# Run from anywhere: .github/factory/test-sandbox.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

if ! command -v bwrap >/dev/null || ! bwrap --ro-bind / / --unshare-pid -- true 2>/dev/null; then
  if [ "${REQUIRE_BUBBLEWRAP:-}" = 1 ]; then
    echo "::error::no working bubblewrap, so sandbox.sh is unchecked; run isolate-agent first."
    exit 1
  fi
  echo "SKIP: no working bubblewrap here."
  finish "sandbox.sh not checked (no bubblewrap)"
  exit 0
fi

# Not under /tmp, which the sandbox replaces with its own (sandbox.sh refuses to run from there).
home=$(mktemp -d "${HOME:?}/sandbox-test.XXXXXX")
trap 'rm -rf "$work" "$home"' EXIT
repo="$home/repo"
mkdir -p "$repo/.git" "$repo/.github" "$repo/.claude" "$repo/src"
echo main >"$repo/CLAUDE.md"
outside="$work/outside"
mkdir -p "$outside"

mkdir -p "$repo/node_modules/.bin"
in_sandbox() { (cd "$repo" && SECRET=s3cret KEPT=k SANDBOX_KEEP=KEPT SANDBOX_WRITE="reports .stryker-tmp" "$here/sandbox.sh" bash -c "$1" 2>&1); }

in_sandbox 'echo ok > reports/a.txt && echo ok > .stryker-tmp/b && echo ok > /tmp/t' >/dev/null
expect "it writes the paths it's given" "ok" "$(cat "$repo/reports/a.txt" 2>/dev/null)"
expect "all of them" "ok" "$(cat "$repo/.stryker-tmp/b" 2>/dev/null)"
for path in src/a.txt node_modules/.bin/vitest package.json .git/hooks-x .github/x .claude/settings.local.json CLAUDE.md "$outside/x"; do
  in_sandbox "echo planted >> '$path'" >/dev/null || true
done
[ ! -e "$repo/src/a.txt" ] || fail "it wrote to the working tree outside the paths it was given"
[ ! -e "$repo/node_modules/.bin/vitest" ] || fail "it wrote into node_modules"
[ ! -e "$repo/package.json" ] || fail "it created a file in the working tree"
[ ! -e "$repo/.git/hooks-x" ] || fail "it wrote into .git"
[ ! -e "$repo/.github/x" ] || fail "it wrote into .github"
[ ! -e "$repo/.claude/settings.local.json" ] || fail "it wrote into .claude"
expect "CLAUDE.md is unchanged" "main" "$(cat "$repo/CLAUDE.md")"
[ ! -e "$outside/x" ] || fail "it wrote outside the working directory"

expect "only the variables it was given" "|k|true" "$(in_sandbox 'echo "${SECRET:-}|${KEPT:-}|${CI:-}"')"
expect_in "no runner or GitHub variable" "$(in_sandbox 'env')" "PATH="
case "$(in_sandbox 'env')" in *SECRET* | *GITHUB_* | *ACTIONS_*) fail "a variable leaked into the sandbox" ;; esac

# No daemon's socket: the Docker socket would let it start a container outside the sandbox.
if [ -e /var/run/docker.sock ] || [ -e /run/docker.sock ]; then
  expect "no Docker socket" "none" "$(in_sandbox '[ -e /var/run/docker.sock ] || [ -e /run/docker.sock ] && echo there || echo none')"
fi
expect "/run is empty" "0" "$(in_sandbox 'find /run/ /var/run/ -mindepth 1 | wc -l | tr -d " "')"

# What it's told to hide reads as empty; the rest of the disk stays readable.
hidden="$home/hidden"
mkdir -p "$hidden/dir"
echo secret >"$hidden/dir/token"
echo secret >"$hidden/file"
hide() { (cd "$repo" && SANDBOX_HIDE="$hidden/dir $hidden/file $hidden/missing" "$here/sandbox.sh" bash -c "$1" 2>&1); }
expect "a hidden directory is empty" "0" "$(hide "ls -A '$hidden/dir' | wc -l | tr -d ' '")"
expect "a hidden file is empty" "" "$(hide "cat '$hidden/file'")"
expect "what isn't hidden is readable" "main" "$(hide 'cat CLAUDE.md')"
(cd "$repo" && SANDBOX_HIDE="$home" "$here/sandbox.sh" true 2>/dev/null) && fail "it hides the working directory"
(cd "$repo" && SANDBOX_HIDE="relative" "$here/sandbox.sh" true 2>/dev/null) && fail "it accepts a relative path to hide"
ln -s "$hidden/dir" "$hidden/link"
(cd "$repo" && SANDBOX_HIDE="$hidden/link" "$here/sandbox.sh" true 2>/dev/null) && fail "it hides through a symlink"

# With SANDBOX_NET=none, only its own loopback.
expect "no network but loopback" "lo" "$(cd "$repo" && SANDBOX_NET=none "$here/sandbox.sh" awk 'NR > 2 { sub(":", "", $1); print $1 }' /proc/net/dev 2>&1)"
(cd "$repo" && SANDBOX_NET=host "$here/sandbox.sh" true 2>/dev/null) && fail "it accepts an unknown SANDBOX_NET"

# A process left running in the background dies with the sandbox.
in_sandbox "(sleep 30; echo late > '$repo/reports/late') >/dev/null 2>&1 & disown; echo started" >/dev/null
sleep 1
pgrep -f "sleep 30" >/dev/null && fail "a background process outlived the sandbox"

in_sandbox 'exit 3' >/dev/null && fail "it doesn't pass the command's exit status on"
(cd "$repo" && SANDBOX_KEEP='bad;name' "$here/sandbox.sh" true 2>/dev/null) && fail "it accepts a bad variable name"
(cd "$repo" && SANDBOX_WRITE='../outside' "$here/sandbox.sh" true 2>/dev/null) && fail "it accepts a path out of the working tree"
(cd "$repo" && SANDBOX_WRITE='/etc' "$here/sandbox.sh" true 2>/dev/null) && fail "it accepts an absolute path"
(cd "$work" && "$here/sandbox.sh" true 2>/dev/null) && fail "it runs from under /tmp, where its working directory would vanish"

finish "sandbox.sh runs a command that writes only the paths it is given, with no sockets, no inherited variables, nothing it was told to hide, no network when told so, and no survivors"
