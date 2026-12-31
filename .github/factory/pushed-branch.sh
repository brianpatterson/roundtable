#!/usr/bin/env bash
# The branch an agent says it built, for the build job's check of what it published (ADR-0047),
# unless GitHub shows it was never pushed. An agent that stops early still names its local branch,
# and comparing one GitHub doesn't have fails, which the check reads as a push it couldn't verify:
# #875 and #897 went to the owner that way, without the agent's reason for stopping.
#
#   pushed-branch.sh <branch>
#
# Prints the branch, or nothing when GitHub's list of refs that start with its name doesn't have
# it. Also prints it when GitHub couldn't say: the check then hands it over, as a check that can't
# run mustn't pass. The list, not the branch itself: GitHub answers 404 for a branch it doesn't
# have and for one a token can't read, and an empty list only for the first. Needs
# GITHUB_REPOSITORY; GH overrides the gh binary (tests).
set -euo pipefail

GH=${GH:-gh}
: "${GITHUB_REPOSITORY:?}"
branch=${1-}
[ -n "$branch" ] || exit 0

# The name is the agent's: encoded, so a `#` or `%` in it can't ask about another branch.
path=$(jq -rn --arg b "$branch" '$b | @uri | gsub("%2F"; "/")')
if refs=$("$GH" api "repos/$GITHUB_REPOSITORY/git/matching-refs/heads/$path" 2>/dev/null) &&
  jq -e --arg ref "refs/heads/$branch" \
    'type == "array" and all(.[]; .ref | type == "string") and all(.[]; .ref != $ref)' <<<"$refs" >/dev/null 2>&1; then
  echo "The agent named $branch, which isn't on GitHub: it was never pushed." >&2
  exit 0
fi
echo "$branch"
