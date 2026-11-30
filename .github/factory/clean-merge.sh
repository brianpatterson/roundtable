#!/usr/bin/env bash
# Sourced, not run: merging main into a branch where nothing but git's merge takes part, for
# merge-main.sh (ADR-0072) and batch-merge.sh (ADR-0082), so hardening added here reaches both.
#
#   clean_checkout <branch> <name>  a new repository of its own, in a new directory named after
#                                   <name>, with origin's main and <branch>, on <branch>
#   merge_main <committer>          merges origin/main with no hooks; on a conflict, aborts, lists the
#                                   files in MERGE_CONFLICTS, and returns 1
#   push_branch <token> <branch>    pushes HEAD to <branch> with the token, never --force
#
# REPO_URL is where to fetch and push. MERGE_DIR picks the directory (tests).

# No git config but this repository's, which these functions write: code from a branch may have run
# on this runner and left a ~/.gitconfig (a proxy, a credential helper, an fsmonitor). Likewise a
# new directory, never one that may exist.
clean_checkout() {
  local dir
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  dir=${MERGE_DIR:-$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/$2.XXXXXX")}
  mkdir "$dir" 2>/dev/null || [ -z "$(ls -A "$dir")" ]
  cd "$dir" || return
  git init -q
  git remote add origin "${REPO_URL:?}"
  git fetch -q origin "+refs/heads/main:refs/remotes/origin/main" "+refs/heads/$1:refs/remotes/origin/$1"
  git checkout -q -b "$1" "origin/$1"
}

# shellcheck disable=SC2034 # MERGE_CONFLICTS is read by the caller
merge_main() {
  MERGE_CONFLICTS=
  if ! git -c user.name="$1" -c user.email=factory@invalid -c core.hooksPath=/dev/null \
    merge --no-edit -q origin/main >&2; then
    MERGE_CONFLICTS=$(git diff --name-only --diff-filter=U)
    git merge --abort
    return 1
  fi
}

# Not --force: if the branch moved meanwhile, the push fails and the branch keeps the new commit.
push_branch() {
  local auth
  auth=$(printf 'x-access-token:%s' "$1" | base64 | tr -d '\n')
  git -c "http.extraheader=AUTHORIZATION: basic $auth" push -q origin "HEAD:refs/heads/$2"
}
