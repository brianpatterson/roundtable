#!/usr/bin/env bash
# Runs a command on a pull request's code, sandboxed the way Claude Code sandboxes what its agent
# runs (ADR-0029), for a workflow step in a job that also runs an agent (ADR-0084):
#
#   sandbox.sh <command> [args...]
#
# - Its own PID namespace (bubblewrap), so nothing it starts outlives it or can read another
#   process's memory or environment, such as the runner's or the Claude action's.
# - A clean environment: only PATH, CI, HOME (the sandbox's own /tmp, so tools that keep files
#   there, like Vitest's API token, work) and the variables named in $SANDBOX_KEEP (space
#   separated). No runner, cache, OIDC or GitHub token, so it can't write the Actions cache or set
#   a step's outputs.
# - Everything read-only but a fresh /tmp and the paths in $SANDBOX_WRITE (space separated,
#   relative to the working directory, created if missing). The rest of the working tree,
#   node_modules and configs included, can't be changed, so what the agent and later steps read or
#   run stays as it was.
# - No /run or /var/run: the Docker socket (the runner's user is in the docker group, and a
#   container would escape the sandbox) and every other daemon's socket are out of reach.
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
# The sandbox has its own empty /tmp, so a working directory there would vanish.
[[ $work != /tmp && $work != /tmp/* ]] || {
  echo "sandbox.sh: can't run from under /tmp ($work)" >&2
  exit 2
}
args=(
  --ro-bind / /
  --dev /dev
  --proc /proc
  --tmpfs /tmp
  --tmpfs /run
)
# Usually a link to /run; where it's a directory of its own, it gets emptied too.
[ -L /var/run ] || [ ! -d /var/run ] || args+=(--tmpfs /var/run)
for path in ${SANDBOX_WRITE:-}; do
  [[ $path =~ ^[A-Za-z0-9_.][A-Za-z0-9_./-]*$ ]] && [[ $path != *..* ]] || {
    echo "sandbox.sh: not a plain relative path: $path" >&2
    exit 2
  }
  mkdir -p "$work/$path"
  [ ! -L "$work/$path" ] || {
    echo "sandbox.sh: $path is a symlink" >&2
    exit 2
  }
  args+=(--bind "$work/$path" "$work/$path")
done
args+=(
  --unshare-pid
  --die-with-parent
  --new-session
  --clearenv
  --setenv PATH "$PATH"
  --setenv HOME /tmp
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
