#!/usr/bin/env bash
# The tickets built beside this one while it ran, whose pull requests aren't this agent's: the other
# lane's (ADR-0080), since each lane goes its own way, and in the nightly lane every other Mutation
# ticket, since that lane builds them all at once (ADR-0123). The build job's check of what its
# agent published names their branches as theirs rather than its own agent's. A ticket counts only
# when both hold:
#
# - a build run for it (named `build #<n> …` by the Conductor, tools/conductor/run-name.ts) was
#   still running at SINCE or after it, so it overlapped this run; an agent can't start one;
# - it's in the other lane, or both are in the nightly lane: `ready.nightly` from
#   `dispatch.sh --state`.
#
# One in the owner's lane beside one of the owner's is never listed, since that lane builds one
# ticket at a time; one that can't be read isn't listed, so its branch is checked as foreign
# (nothing fails open). #647 and #648, built at once, each handed the other's pull request over.
#
#   other-lane-builds.sh <issue> <since> [<run id>]
#       prints the ticket numbers, one per line. <since> is this run's start (ISO 8601); <run id>,
#       this run's own, is left out of the runs read.
#
# Reads GITHUB_REPOSITORY. Calls $GH (default gh) and $DISPATCH (default dispatch.sh beside it),
# so a test's stand-ins answer.
set -euo pipefail

GH=${GH:-gh}
DISPATCH=${DISPATCH:-$(dirname "$0")/dispatch.sh}
: "${GITHUB_REPOSITORY:?}"
issue=$1 since=$2 self=${3:-}

lane() { # lane <number>: true for the nightly lane, false for the owner's; fails if unreadable
  local nightly
  nightly=$("$DISPATCH" --state "$1" | jq '.ready.nightly // false') || return 1
  case "$nightly" in true | false) echo "$nightly" ;; *) return 1 ;; esac
}

mine=$(lane "$issue") || exit 0

"$GH" run list -R "$GITHUB_REPOSITORY" --workflow factory.yml --event workflow_dispatch --limit 50 \
  --json databaseId,displayTitle,status,updatedAt \
  --jq ".[] | select((.databaseId | tostring) != \"$self\")
        | select(.status != \"completed\" or .updatedAt >= \"$since\")
        | .displayTitle | capture(\"^build #(?<n>[0-9]+)( |$)\")? | .n" |
  sort -un | while read -r number; do
  [ "$number" != "$issue" ] || continue
  theirs=$(lane "$number" 2>/dev/null) || continue
  # The other lane's, or another Mutation ticket in the nightly lane, which builds them all at once.
  if [ "$theirs" != "$mine" ] || [ "$mine" = true ]; then echo "$number"; fi
done
