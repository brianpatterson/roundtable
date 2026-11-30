#!/usr/bin/env bash
# Decides whether the architecture review runs (ADR-0067):
#
#   select-architecture.sh <event> <sha> [spec] [ref]
#
# <event> is what started the run (`schedule` or `workflow_dispatch`), <sha> the commit of main it
# would review, [spec] the spec whose batch closed, when Retro started it, and [ref] that spec's
# Batch branch, batch/<spec>, when its Tickets merged there instead of main (ADR-0082).
#
# A dispatch by hand (no spec) always runs. Otherwise it runs unless a review already succeeded on
# <sha>: the Monday backstop then costs nothing in a week whose last batch was already reviewed,
# and a batch whose last two tickets close together is reviewed once. Prints why, and writes
# `run=true` to $GITHUB_OUTPUT when it runs. A Batch always runs: its code isn't on main, so no
# review of main has read it, and Retro starts it once per Batch. A spec that isn't an issue number,
# or a ref that isn't that spec's Batch branch, fails: both go into the agent's prompt and checkout.
#
# Holds no secrets and runs no agent. GH overrides the gh binary (tests).
set -euo pipefail

GH=${GH:-gh}
event=${1:?usage: select-architecture.sh <event> <sha> [spec] [ref]}
sha=${2:?usage: select-architecture.sh <event> <sha> [spec] [ref]}
spec=${3:-}
ref=${4:-}
repo=${GITHUB_REPOSITORY:?}

run() {
  echo "$1"
  echo "run=true" >>"${GITHUB_OUTPUT:-/dev/null}"
  exit 0
}

[[ "$spec" =~ ^[0-9]*$ ]] || { echo "::error::spec must be an issue number, got [$spec]." >&2; exit 1; }

if [ -n "$ref" ]; then
  [ -n "$spec" ] && [ "$ref" = "batch/$spec" ] ||
    { echo "::error::ref must be the spec's Batch branch, batch/<spec>, got [$ref]." >&2; exit 1; }
  run "The Batch of #$spec: the review reads $ref, which main doesn't have yet."
fi

if [ "$event" = workflow_dispatch ] && [ -z "$spec" ]; then
  run "Started by hand: the review runs."
fi

# A Batch's run is dispatched on main too, so its headSha is main's: its name says it read a Batch.
done_on=$("$GH" run list -R "$repo" --workflow architecture.yml --status success --limit 100 \
  --json headSha,url,displayTitle \
  --jq "[.[] | select(.headSha == \"$sha\" and ((.displayTitle // \"\") | contains(\" of batch/\") | not)) | .url] | first // empty")
if [ -n "$done_on" ]; then
  echo "Main hasn't changed since the last architecture review ($done_on): nothing new to review."
  exit 0
fi

run "No architecture review has run on ${sha:0:7} yet."
