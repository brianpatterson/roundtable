#!/usr/bin/env bash
# Which pull request the Owner's `review` label asks the reviewer for, from a run of the
# `Pull request event` relay (ADR-0117): Review's only gate between a pull request's event and a
# run that holds the Claude token.
#
#   review-label.sh <relay run's title> <relay run's head branch>
#
# Prints the pull request's number, or nothing (and why, on stderr) when it isn't one. The relay's
# run title names the pull request and what happened, but anyone who can push a branch can change
# the relay's file on it, so the title only points: the pull request must be open on that branch,
# still carry the label, and its own events must say the Owner added `review` last. The events are
# sorted by time, so the order GitHub's pages come back in doesn't matter.
#
# Holds no secrets and only reads. GH overrides the gh binary (tests).
set -euo pipefail

gh=${GH:-gh}
title=$1
branch=$2
repo=$GITHUB_REPOSITORY
owner=$GITHUB_REPOSITORY_OWNER

[[ "$title" =~ ^#([0-9]+)\ labeled\ review$ ]] || { echo "Not a review label: $title" >&2; exit 0; }
pr=${BASH_REMATCH[1]}

head=$("$gh" pr view "$pr" -R "$repo" --json headRefName,labels,state \
  --jq 'select(.state == "OPEN" and any(.labels[]; .name == "review")) | .headRefName')
[ "$head" = "$branch" ] || { echo "#$pr isn't open on $branch with the review label." >&2; exit 0; }

labels=$("$gh" api --paginate "repos/$repo/issues/$pr/events?per_page=100" \
  --jq '.[] | select(.event == "labeled" and .label.name == "review") | {at: .created_at, by: .actor.login}')
by=$(jq -rs 'sort_by(.at) | last | .by // empty' <<<"$labels")
[ "$by" = "$owner" ] || { echo "#$pr's review label is ${by:-nobody}'s, not the Owner's." >&2; exit 0; }

echo "$pr"
