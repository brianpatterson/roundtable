#!/usr/bin/env bash
# The empty files Claude Code's sandbox leaves at the repository root, for the disable check
# (review.yml's verify job, ADR-0084).
#
#   sandbox-placeholders.sh list    prints each name present, with its type and size
#   sandbox-placeholders.sh clear   the same, and removes each one that is an empty regular file
#
# Run from the working tree's root. Both runs of the check on #331 failed its tree check on exactly
# these names, none of which this repository tracks or writes. A logged run (46314273666) showed
# where they come from: none before the agent, all 15 empty after it. The agent's commands run in
# bubblewrap (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB, ADR-0029), which can only mount /dev/null over a
# path that exists: most likely, to protect one that doesn't, it creates an empty file there
# first, and that file stays after the sandbox exits (ADR-0086). `list` before the agent stays, so a later run's
# log shows where any such file came from.
#
# Only an empty regular file is removed: it holds no setting or code, so removing it hides nothing.
# Anything else by these names (content, a symlink, a directory) is kept, and the tree check after
# fails on it as before. A tracked file removed here fails that check too, as a deletion.
set -euo pipefail

names=(
  .env .env.local
  .env.development .env.development.local
  .env.production .env.production.local
  .env.test .env.test.local
  .gitmodules .npmrc .yarnrc .yarnrc.yml bunfig.toml package-lock.json yarn.lock
)

mode=${1:-}
case "$mode" in
  list | clear) ;;
  *)
    echo "usage: sandbox-placeholders.sh list|clear" >&2
    exit 2
    ;;
esac

# What a name that stays gets after it: nothing in `list`, which removes nothing.
kept=
[ "$mode" = list ] || kept=", kept"
found=0
for name in "${names[@]}"; do
  if [ -L "$name" ]; then
    echo "$name: a symlink$kept"
  elif [ -f "$name" ]; then
    size=$(wc -c <"$name" | tr -d ' ')
    if [ "$mode" = clear ] && [ "$size" = 0 ]; then
      rm -f -- "$name"
      echo "$name: empty, removed"
    else
      echo "$name: a file of $size bytes$kept"
    fi
  elif [ -e "$name" ]; then
    echo "$name: not a regular file$kept"
  else
    continue
  fi
  found=$((found + 1))
done
[ "$found" -gt 0 ] || echo "None of the sandbox's placeholder names is here."
