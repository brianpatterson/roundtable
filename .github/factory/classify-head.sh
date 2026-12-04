#!/usr/bin/env bash
# What a branch the build job found is, for its check of what its agent published (ADR-0047,
# ADR-0080), and the base to check it for changes to the factory's rules against:
#
#   classify-head.sh <issue> <head> <base> [<other>...]
#       prints `own <base>` for one of the ticket's own branches (claude/issue-<issue>-…);
#       `other <its base>` for a branch of a ticket the other lane built beside this run (an
#       <other>, from other-lane-builds.sh), with the base that ticket builds into
#       (`batch-merge.sh base`), or <base> when that can't be read, which can only hand over more;
#       and `foreign` for anything else, which the check hands to the owner.
#
# The prefix keeps its trailing `-`, so ticket 49's branches are never ticket 492's. Calls
# $BATCH_MERGE (default batch-merge.sh beside it), so a test's stand-in answers.
set -euo pipefail

BATCH_MERGE=${BATCH_MERGE:-$(dirname "$0")/batch-merge.sh}
issue=$1 head=$2 base=$3
shift 3

case "$head" in "claude/issue-$issue-"*)
  echo "own $base"
  exit 0
  ;;
esac
for other in "$@"; do
  [[ "$other" =~ ^[0-9]+$ ]] || continue
  case "$head" in "claude/issue-$other-"*)
    theirs=$("$BATCH_MERGE" base "$other" 2>/dev/null) && [ -n "$theirs" ] || theirs=$base
    echo "other $theirs"
    exit 0
    ;;
  esac
done
echo foreign
