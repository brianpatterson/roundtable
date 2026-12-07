#!/usr/bin/env bash
# Sourced, not run: the gates the factory's mergers read from GitHub before they merge a pull
# request without the Owner, for mutation-merge.sh (ADR-0080) and batch-merge.sh (ADR-0082), so a
# fix to one reaches both.
#
#   check_runs <sha>             every check run on the commit, except the relay's (below), as
#                                [{name, status, conclusion}]
#   failed_checks <checks>       the names of those that didn't pass, comma-separated; empty for none
#   reviewed_ready <pr> <sha>    whether the review says ✅ Ready for <sha>; returns 2 when the read fails
#
# Needs GH and repo.

# The opening of a review that passed, as post-review.sh writes it.
ready_review=$'<!-- factory-review -->\n### Factory review: ✅ Ready for you'
# What a check may conclude and still pass.
passing='["success","skipped","neutral"]'

# The relay's job (pull-request-event.yml, ADR-0116) runs on every pull request event to wake the
# Conductor: it isn't CI, and nothing reruns it, so a cancelled one would hold a merge forever.
# test-conductor-wiring.sh keeps this name the job's, as it does the Conductor's RELAY_CHECK.
relay_check=relay

check_runs() {
  "$GH" api --paginate "repos/${repo:?}/commits/$1/check-runs?per_page=100" \
    --jq '.check_runs[] | {name, status, conclusion}' | jq -sc --arg relay "$relay_check" 'map(select(.name != $relay))'
}

failed_checks() {
  jq -r --argjson ok "$passing" '[.[] | select(.conclusion as $c | $ok | index($c) == null) | .name] | join(", ")' <<<"$1"
}

# The review is the workflow's first comment that opens with the review marker: post-review.sh
# keeps that one comment and edits it in place (ADR-0046). Other steps post an agent's text as the
# workflow too, behind fixed text of their own so it never opens with a marker; reading the first
# also leaves out any later comment that would.
reviewed_ready() {
  local review
  review=$("$GH" api --paginate "repos/${repo:?}/issues/$1/comments?per_page=100" \
    --jq '[.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("<!-- factory-review -->"))) | .body]' |
    jq -sc 'add // [] | first // ""') || return 2
  jq -e --arg ready "$ready_review" --arg sha "$2" 'startswith($ready) and contains("<sub>Commit " + $sha + ",")' \
    <<<"$review" >/dev/null
}
