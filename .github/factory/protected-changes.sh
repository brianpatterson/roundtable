#!/usr/bin/env bash
# Which of the files the factory may never change (`.github/`, `.claude/`, `CLAUDE.md`) differ
# between two commits, by GitHub's three-dot compare (ADR-0029). Every agent job checks what its
# agent pushed with this, from main, after the agent.
#
#   protected-changes.sh <base> <head>
#
# Exits:
#   0  none changed
#   1  some did (printing them)
#   2  GitHub couldn't say: the compare failed, or listed 300 files, its limit, so more may be
#      unlisted. A human's to check, never "none": a check that can't run mustn't pass
#   3  the compare failed because GitHub has no branch <head>: nothing is published under that name
#      (an agent that stops early still names its local branch, retro #909). Only GitHub's own
#      "Branch not found" says so; a plain 404 can also be a token that can't read, so it's a 2
# Needs GITHUB_REPOSITORY; GH overrides the gh binary (tests).
set -euo pipefail

GH=${GH:-gh}
: "${GITHUB_REPOSITORY:?}" "${1:?base}" "${2:?head}"

# The head's name can be the agent's: encoded, so a `#` or `%` in it can't ask about another branch.
encoded() { jq -rn --arg name "$1" '$name | @uri | gsub("%2F"; "/")'; }
base=$(encoded "$1") head=$(encoded "$2")

if ! compare=$("$GH" api "repos/$GITHUB_REPOSITORY/compare/$base...$head" 2>/dev/null); then
  # On a refusal gh prints GitHub's answer on stdout.
  if ! branch=$("$GH" api "repos/$GITHUB_REPOSITORY/branches/$head" 2>/dev/null) &&
    jq -e '.status == "404" and .message == "Branch not found"' <<<"$branch" >/dev/null 2>&1; then
    echo "GitHub has no branch $2." >&2
    exit 3
  fi
  compare=
fi
if ! jq -e '.files | type == "array" and length < 300' <<<"$compare" >/dev/null 2>&1; then
  echo "GitHub couldn't list every file changed between $1 and $2." >&2
  exit 2
fi

# A renamed file is listed under its new name, with the old one in `previous_filename`: both
# count, or `git mv .github/workflows/ci.yml docs/` would pass as a change to `docs/` alone.
if files=$(jq -r '.files[] | .filename, (.previous_filename // empty)' <<<"$compare" |
  grep -E '^(\.github/|\.claude/|CLAUDE\.md$)'); then
  echo "$files"
  exit 1
fi
