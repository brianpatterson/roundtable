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
#   held_by_batch_update <number>
#       whether `needs-human` is on a Spec only because `batch-update` couldn't take main into its
#       Batch branch: the one hold the factory takes off itself, once every Ticket is closed
#       (ADR-0128). True only when all of these hold, read from GitHub:
#         - the label was last put on by the workflow (github-actions[bot]), not the Owner or an App;
#         - since then, the workflow commented with batch_update_marker, and with nothing else but
#           the Conductor's state comment: any other comment may be a second hand-over, which GitHub
#           records nowhere else, since labeling what is already labeled leaves no event.
#       False for anything it can't read, so the hold stands.
#
# Reads GITHUB_REPOSITORY, and GITHUB_REPOSITORY_OWNER when set (Actions sets it; else the
# repository's owner part). Calls $GH (default gh), so a test's stand-in sees every write.

# The first line of batch-update's hand-overs (batch-merge.sh), which held_by_batch_update and
# tools/conductor's markers.ts read. A script that sources this uses it.
batch_update_marker='<!-- factory-batch-update -->'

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

held_by_batch_update() { # held_by_batch_update <number>
  local events comments issue="repos/${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}/issues/$1"
  events=$("${GH:-gh}" api --paginate "$issue/events?per_page=100") || return 1
  comments=$("${GH:-gh}" api --paginate "$issue/comments?per_page=100") || return 1
  # The pages of each, read together: `$pages[0]` is every event, `$pages[1]` every comment.
  { jq -s 'add // []' <<<"$events" && jq -s 'add // []' <<<"$comments"; } |
    jq -es --arg m "$batch_update_marker" '. as $pages
      | ([$pages[0][] | select((.event == "labeled" or .event == "unlabeled") and .label.name == "needs-human")] | last) as $on
      | $on != null and $on.event == "labeled" and $on.actor.login == "github-actions[bot]"
        and ([$pages[1][] | select(.user.login == "github-actions[bot]" and .created_at >= $on.created_at)
              | .body | select(startswith("<!-- factory-state -->") | not)]
          | length > 0 and all(startswith($m)))' >/dev/null 2>&1
}
