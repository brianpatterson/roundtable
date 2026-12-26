#!/usr/bin/env bash
# Lists what an agent that pushes (a build, a CI fix, a mention, a rework, a conflict resolution)
# changed but never committed, so the owner and the CI fixer know the work exists: #837 shipped as a
# draft without the tests its build had written, and nobody could tell (retro #843). Tracked and
# untracked files both count; git-ignored ones (.factory/) don't.
#
#   uncommitted-work.sh <checkout>
#
# Writes the job summary, and a `note` output (Markdown, empty when everything is committed) for the
# comment on the issue or pull request. Both are public, so names that look like a credential are
# withheld (ADR-0029), and with REPORT=true (a user report's ticket) only the number of files is
# given (ADR-0041). Run from beside guard-secrets.sh and sandbox-placeholders.sh, which first
# removes the empty files Claude Code's sandbox leaves at the root (ADR-0086): the agent didn't
# write them, and every build would list them.
#
# The agent ran code in this checkout, and `git status` can run commands its config names (an
# fsmonitor, a filter), so none of its config is read (ADR-0072): git runs from a new repository
# of its own, with only the checkout's files, index, objects and current commit.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
checkout=$(cd "$1" && pwd)
source=$checkout/.git
shown=30

clean=$(mktemp -d)
trap 'rm -rf "$clean"' EXIT

# The commit the checkout is on, read as text: a commit, or a branch that's loose or packed.
head=$(cat "$source/HEAD")
if [[ "$head" == "ref: "* ]]; then
  ref=${head#ref: }
  if [ -f "$source/$ref" ]; then
    head=$(cat "$source/$ref")
  else
    head=$(awk -v ref="$ref" '$2 == ref { print $1 }' "$source/packed-refs")
  fi
fi
[[ "$head" =~ ^[0-9a-f]{40,64}$ ]] || { echo "::error::Couldn't read the commit the checkout is on."; exit 1; }

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
git init -q --bare "$clean/repo"
cp "$source/index" "$clean/index"
echo "$head" >"$clean/repo/HEAD"

(cd "$checkout" && "$here/sandbox-placeholders.sh" clear >/dev/null)
files=$(cd "$checkout" && GIT_DIR="$clean/repo" GIT_WORK_TREE="$checkout" GIT_INDEX_FILE="$clean/index" \
  GIT_OBJECT_DIRECTORY="$source/objects" git status --porcelain --untracked-files=all)

if [ -z "$files" ]; then
  echo "Everything the agent changed is committed."
  exit 0
fi

count=$(wc -l <<<"$files" | tr -d ' ')
note="**The run ended with $count file(s) changed but not committed**, so they aren't on the branch"
if [ "${REPORT:-}" = true ]; then
  note+="."
elif ! "$here/guard-secrets.sh" <<<"$files" >/dev/null; then
  note+=". Their names were withheld because they matched a credential pattern."
else
  # Fenced, so a name can't be read as Markdown or mention anyone. Each line starts with git's
  # status, and git quotes a name with a line break, so none can close the fence.
  note+=":"$'\n\n~~~\n'"$(head -n "$shown" <<<"$files")"$'\n~~~'
  [ "$count" -le "$shown" ] || note+=$'\n\n'"And $((count - shown)) more."
fi

echo "::warning::The agent left $count file(s) changed but not committed."
printf '### Left uncommitted\n\n%s\n' "$note" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
# A delimiter nobody can guess, so a file's name can't end the output early.
end="end-$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
printf 'note<<%s\n%s\n%s\n' "$end" "$note" "$end" >>"${GITHUB_OUTPUT:-/dev/null}"
