#!/usr/bin/env bash
# Merges main into a factory branch the implementer pushed without it, when main gained only
# changes to the files the agent's sandbox can't write (`.github/`, `.claude/`, `CLAUDE.md`), so
# its own `git merge origin/main` was refused (ADR-0072, retro #241). The build job runs it from
# main, after the agent. It fetches the branch and main into a new repository of its own, outside
# the workspace, so nothing the agent left there (hooks, config) takes part, and only git touches
# the branch's files: nothing from it runs.
#
#   merge-main.sh <branch>
#
# REPO_URL is where to fetch and push (default: this repository on GitHub, which is public).
#
# Leaves the branch alone, exiting 0, when it already has main, when main also changed files the
# agent could have merged itself, or when the merge conflicts (the conflict resolver takes that,
# ADR-0058). Otherwise it commits the merge and pushes it with a fresh Claude App token
# (claude-app-token.sh, beside this script), revoked after the push: a push made with the job's own
# token starts no CI. Exits 1 only when it merged but couldn't push. CURL and EXCHANGE_URL: see
# claude-app-token.sh (tests).
set -euo pipefail

branch=${1:?branch}
# shellcheck source=.github/factory/claude-app-token.sh
. "$(dirname "$0")/claude-app-token.sh"
# shellcheck source=.github/factory/clean-merge.sh
. "$(dirname "$0")/clean-merge.sh"
protected='^(\.github/|\.claude/|CLAUDE\.md$)'
REPO_URL=${REPO_URL:-https://github.com/${GITHUB_REPOSITORY:?}.git}

# A new repository of its own (clean-merge.sh): the agent's code ran on this runner and could have
# left a ~/.gitconfig for the step that holds the OIDC request token.
clean_checkout "$branch" merge-main

if git merge-base --is-ancestor origin/main HEAD; then
  echo "$branch already has main."
  exit 0
fi

# Both names of a renamed file count, as in protected-changes.sh.
base=$(git merge-base HEAD origin/main)
# On its own, so a failed comparison stops the script rather than reading as "nothing else changed".
changed=$(git diff --no-renames --name-only "$base" origin/main)
if others=$(grep -Ev "$protected" <<<"$changed"); then
  echo "Main also changed $(wc -l <<<"$others" | tr -d ' ') file(s) outside .github/, .claude/ and CLAUDE.md; leaving $branch as it is."
  exit 0
fi

if ! merge_main factory; then
  echo "Merging main into $branch conflicts; leaving it to the conflict resolver."
  exit 0
fi

trap revoke_claude_app_token EXIT
claude_app_token || {
  echo "::error::Couldn't get a Claude App token to push the merge of main into $branch."
  exit 1
}
token=$CLAUDE_APP_TOKEN

if ! push_branch "$token" "$branch"; then
  echo "::error::Merged main into $branch but couldn't push it."
  exit 1
fi
echo "Merged main into $branch and pushed it: main had changed only .github/, .claude/ or CLAUDE.md."
