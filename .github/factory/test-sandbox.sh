#!/usr/bin/env bash
# Checks sandbox.sh (ADR-0084): what it runs can write the working directory and /tmp only, not
# .git, .github, .claude or anything outside; sees no variable it wasn't given; and leaves no
# process behind. Needs bubblewrap and unprivileged user namespaces; where they're missing (macOS,
# or a runner without them) it says so and skips, since CI's own runner has them.
# Run from anywhere: .github/factory/test-sandbox.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

if ! command -v bwrap >/dev/null || ! bwrap --ro-bind / / --unshare-pid -- true 2>/dev/null; then
  echo "SKIP: no working bubblewrap here."
  finish "sandbox.sh not checked (no bubblewrap)"
  exit 0
fi

repo="$work/repo"
mkdir -p "$repo/.git" "$repo/.github" "$repo/.claude" "$repo/src"
echo main >"$repo/CLAUDE.md"
outside="$work/outside"
mkdir -p "$outside"

in_sandbox() { (cd "$repo" && SECRET=s3cret KEPT=k SANDBOX_KEEP=KEPT "$here/sandbox.sh" bash -c "$1" 2>&1); }

in_sandbox 'echo ok > src/a.txt && echo ok > /tmp/t' >/dev/null
expect "it writes the working directory" "ok" "$(cat "$repo/src/a.txt" 2>/dev/null)"
for path in .git/hooks-x .github/x .claude/settings.local.json CLAUDE.md "$outside/x"; do
  in_sandbox "echo planted >> '$path'" >/dev/null || true
done
[ ! -e "$repo/.git/hooks-x" ] || fail "it wrote into .git"
[ ! -e "$repo/.github/x" ] || fail "it wrote into .github"
[ ! -e "$repo/.claude/settings.local.json" ] || fail "it wrote into .claude"
expect "CLAUDE.md is unchanged" "main" "$(cat "$repo/CLAUDE.md")"
[ ! -e "$outside/x" ] || fail "it wrote outside the working directory"

expect "only the variables it was given" "|k|true" "$(in_sandbox 'echo "${SECRET:-}|${KEPT:-}|${CI:-}"')"
expect_in "no runner or GitHub variable" "$(in_sandbox 'env')" "PATH="
case "$(in_sandbox 'env')" in *SECRET* | *GITHUB_* | *ACTIONS_*) fail "a variable leaked into the sandbox" ;; esac

# A process left running in the background dies with the sandbox.
in_sandbox "(sleep 30; echo late > '$repo/src/late') >/dev/null 2>&1 & disown; echo started" >/dev/null
sleep 1
pgrep -f "sleep 30" >/dev/null && fail "a background process outlived the sandbox"

in_sandbox 'exit 3' >/dev/null && fail "it doesn't pass the command's exit status on"
(cd "$repo" && SANDBOX_KEEP='bad;name' "$here/sandbox.sh" true 2>/dev/null) && fail "it accepts a bad variable name"

finish "sandbox.sh runs a command that writes only its working directory, with no inherited variables and no survivors"
