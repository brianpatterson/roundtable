#!/usr/bin/env bash
# Runs a command on a pull request's code, sandboxed the way Claude Code sandboxes what its agent
# runs (ADR-0029), for a workflow step in a job that also runs an agent (ADR-0084):
#
#   sandbox.sh <command> [args...]
#
# - Its own PID namespace (bubblewrap), so nothing it starts outlives it or can read another
#   process's memory or environment, such as the runner's or the Claude action's.
# - A clean environment: only PATH, HOME, CI and the variables named in $SANDBOX_KEEP (space
#   separated). No runner, cache, OIDC or GitHub token, so it can't write the Actions cache or set
#   a step's outputs.
# - Everything read-only but the working directory and a fresh /tmp, and inside the working
#   directory, `.git`, `.github`, `.claude` and `CLAUDE.md` stay read-only: what later steps and the
#   agent read can't be changed.
#
# Needs bubblewrap and unprivileged user namespaces (the isolate-agent action sets both up).
set -euo pipefail

[ "$#" -gt 0 ] || {
  echo "usage: sandbox.sh <command> [args...]" >&2
  exit 2
}
command -v bwrap >/dev/null || {
  echo "sandbox.sh: bubblewrap is missing; refusing to run unsandboxed." >&2
  exit 1
}

work=$(pwd -P)
args=(
  --ro-bind / /
  --dev /dev
  --proc /proc
  --tmpfs /tmp
  --bind "$work" "$work"
)
for keep in .git .github .claude CLAUDE.md; do
  [ ! -e "$work/$keep" ] || args+=(--ro-bind "$work/$keep" "$work/$keep")
done
args+=(
  --unshare-pid
  --die-with-parent
  --new-session
  --clearenv
  --setenv PATH "$PATH"
  --setenv HOME "${HOME:-/tmp}"
  --setenv CI true
)
for name in ${SANDBOX_KEEP:-}; do
  [[ $name =~ ^[A-Z_][A-Z0-9_]*$ ]] || {
    echo "sandbox.sh: not a variable name: $name" >&2
    exit 2
  }
  [ -z "${!name+x}" ] || args+=(--setenv "$name" "${!name}")
done

exec bwrap "${args[@]}" --chdir "$work" -- "$@"
