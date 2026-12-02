# shellcheck shell=bash
# A Hand-over (ADR-0094): the factory gives a Work item to the Owner by labeling it `needs-human`,
# in a comment that mentions the Owner. The mention is what tells them: GitHub sends nothing for a
# label, and emails a failed run only to whoever started it, here github-actions[bot] (ADR-0093).
# Every script and workflow that labels `needs-human` goes through here. Source it:
#
#   . "$here/hand-over.sh"
#
#   hand_over_to_owner <number> <message> [<marker> [once]]
#       labels the issue or pull request `needs-human` and comments `@<owner>, <message>`, after
#       <marker> on its own line when given (a comment the factory finds again by how it starts).
#       With `once`, the comment is skipped when the latest one of github-actions[bot]'s that starts
#       with <marker> already says the same. Write <message> to follow `@<owner>, `: lowercase.
#   label_needs_human <number>
#       the label alone, for a script whose own comment carries the mention (it uses owner_mention).
#   owner_mention
#       prints `@<owner>`.
#
# Reads GITHUB_REPOSITORY, and GITHUB_REPOSITORY_OWNER when set (Actions sets it; else the
# repository's owner part). Calls $GH (default gh), so a test's stand-in sees every write.

owner_mention() {
  local repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}
  echo "@${GITHUB_REPOSITORY_OWNER:-${repo%%/*}}"
}

label_needs_human() { # label_needs_human <number>
  "${GH:-gh}" issue edit "$1" -R "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}" --add-label needs-human >/dev/null
}

hand_over_to_owner() { # hand_over_to_owner <number> <message> [<marker> [once]]
  local body comments latest status=0
  body="$(owner_mention), $2"
  [ -z "${3:-}" ] || body="$3"$'\n'"$body"
  label_needs_human "$1" || status=$?
  if [ "${4:-}" = once ]; then
    # The marker goes to jq as data (--arg), which `gh api --jq` can't take; and the pages are
    # read together, so `last` is the latest of them all, not of each page.
    latest=
    if comments=$("${GH:-gh}" api --paginate "repos/$GITHUB_REPOSITORY/issues/$1/comments?per_page=100"); then
      latest=$(jq -rs --arg m "$3" \
        '[add // [] | .[] | select(.user.login == "github-actions[bot]" and (.body | startswith($m))) | .body] | last // ""' \
        <<<"$comments") || latest=
    fi
    [ "$latest" != "$body" ] || return "$status"
  fi
  "${GH:-gh}" issue comment "$1" -R "$GITHUB_REPOSITORY" --body "$body" >/dev/null || status=$?
  return "$status"
}
