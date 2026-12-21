#!/usr/bin/env bash
# Files the minor findings a merged pull request's factory review still lists as one follow-up
# ticket, so none is lost after the merge (ADR-0101). Rework's minor pass fixes the first ones on
# the factory's pull requests (ADR-0053), and Auto-fix those on the owner's (post-review.sh); what
# is left when it merges comes here. Nits are optional and never filed; blocking findings the owner
# merged over were the owner's call. Nor is a minor finding the reviewer marked `(no ticket)`
# (`1. **minor** (no ticket):`, the mark bold or not): not worth a ticket of its own (ADR-0107).
# The ticket counts them, and the review still lists them.
#
# The review's **Follow-ups** (what the reviewer found that the pull request shouldn't change: another
# change, or a §8 row to add) are filed too, as a second issue of their own, so none is lost when the
# owner merges (ADR-0125). Whether each is worth building
# stays the owner's call (retro #422): they label it `ready` or close it.
#
# Each ticket gets the `review-follow-up` label, not `ready`: the review is a model's text about the
# pull request's code, so the owner reads it and labels it `ready` before the factory builds it.
#
#   GITHUB_REPOSITORY  owner/name
#   PR, SHA            the merged pull request and its head commit
#   BASE_REF           the branch it merged into: a Batch branch, batch/<spec>, whose Spec is still
#                      open makes the ticket a sub-issue of the Spec (join-batch.sh), so it builds
#                      there, where the code its findings name is (retro #582)
#   DRY_RUN            true prints the ticket and files nothing
#   GH                 overrides gh (tests)
#
# Only a review of the head commit counts: a review of an earlier one may list findings a later
# push fixed. One ticket per pull request, however often this runs.
set -euo pipefail

GH=${GH:-gh}
here=$(cd "$(dirname "$0")" && pwd)
: "${GITHUB_REPOSITORY:?}" "${PR:?}" "${SHA:?}"
repo=$GITHUB_REPOSITORY
marker='<!-- factory-review -->'
title="Review follow-ups from #$PR"
suggested_title="Follow-ups suggested by the review of #$PR"

# The review is the first of the workflow's comments that opens with the marker (post-review.sh,
# merge-gates.sh): anyone can comment on a pull request in a public repository.
review=$("$GH" api "repos/$repo/issues/$PR/comments" --paginate \
  --jq '.[] | select(.user.login == "github-actions[bot]") | {body}' |
  jq -rs --arg m "$marker" '[.[] | select(.body | startswith($m))] | first | .body // empty')
[ -n "$review" ] || { echo "#$PR has no factory review: nothing to file."; exit 0; }
case "$review" in
  *"<sub>Commit $SHA,"*) ;;
  *) echo "#$PR's review is of an earlier commit than $SHA: its findings may be fixed. Nothing filed."; exit 0 ;;
esac

# The minor findings not marked `(no ticket)`, each with the lines that continue it, from the
# **Findings** list only (not **Follow-ups** or **OWASP Top 10**), renumbered.
section=$(awk '
  /^\*\*Findings\*\*/ { inside = 1; next }
  inside && (/^\*\*[A-Z]/ || /^#/) { inside = 0 }
  inside
' <<<"$review")
unfiled=$(grep -cE '^[[:space:]]*([0-9]+\.|[-*]) \*\*minor\*\* (\*\*)?\(no ticket\)' <<<"$section" || true)
findings=$(awk '
  /^[[:space:]]*([0-9]+\.|[-*]) \*\*(blocking|minor|nit)\*\*/ {
    keep = ($0 ~ /\*\*minor\*\*/ && $0 !~ /\*\*minor\*\* (\*\*)?\(no ticket\)/)
    if (keep) { n++; sub(/^[[:space:]]*([0-9]+\.|[-*]) /, ""); print n ". " $0 }
    next
  }
  /^[^[:space:]]/ { keep = 0 }
  keep && /[^[:space:]]/ { print }
' <<<"$section")
# The **Follow-ups** bullets, each with the lines that continue it, renumbered.
suggested=$(awk '
  /^\*\*Follow-ups\*\*/ { inside = 1; next }
  inside && (/^\*\*[A-Z]/ || /^#/ || /^<sub>/) { inside = 0 }
  !inside { next }
  /^[-*] / { n++; sub(/^[-*] /, ""); print n ". " $0; keep = 1; next }
  /^[^[:space:]]/ { keep = 0 }
  keep && /[^[:space:]]/ { print }
' <<<"$review")
[ -n "$findings" ] ||
  echo "#$PR's review lists no minor findings worth a ticket ($unfiled marked no ticket)."
[ -n "$suggested" ] || echo "#$PR's review lists no Follow-ups."
[ -n "$findings$suggested" ] || { echo "Nothing to file."; exit 0; }
note=''
[ "$unfiled" -eq 0 ] ||
  note=$(printf ' It also listed %s marked (no ticket), not filed here ([ADR-0107](%s/%s/blob/main/docs/adr/0107-file-only-minor-findings-worth-a-ticket.md)): see its review.' \
    "$unfiled" "${GITHUB_SERVER_URL:-https://github.com}" "$repo")

# A rerun files nothing twice. Each title is searched for on its own, so the lookup finds it
# however many `review-follow-up` issues there are (listing them all stopped at a limit). GitHub's
# title search is fuzzy, so the exact match is checked here. Before the first ticket the label
# doesn't exist yet, and the search finds nothing.
filed_as() {
  "$GH" issue list -R "$repo" --label review-follow-up --state all --search "\"$1\" in:title" \
    --limit 20 --json number,title |
    jq -r --arg t "$1" '[.[] | select(.title == $t) | .number] | first // empty'
}
filed=$(filed_as "$title")
[ -z "$filed" ] || [ -z "$findings" ] || { echo "#$PR's follow-ups are already #$filed."; findings=''; }
filed=$(filed_as "$suggested_title")
[ -z "$filed" ] || [ -z "$suggested" ] || { echo "#$PR's suggested follow-ups are already #$filed."; suggested=''; }

# A pull request into an open Batch: its code reaches main only with the Batch, so the ticket builds
# on the Batch branch, as a Ticket of its Spec. A Batch already merged files standalone.
spec=''
batch_note=''
if [[ ${BASE_REF:-} =~ ^batch/([1-9][0-9]*)$ ]]; then
  spec=$(GH=$GH "$here/join-batch.sh" which "$BASE_REF" "${BASH_REMATCH[1]}")
  [ -z "$spec" ] ||
    batch_note=$(printf '\n\nFiled from a pull request into batch/%s: it builds there, as a Ticket of #%s.' "$spec" "$spec")
fi

# shellcheck disable=SC2016 # backticks are Markdown
body=$(printf '### Problem\n\nThe factory review of #%s (commit %s) still listed these minor findings when it merged. Each is a change the reviewer asked for that needn'"'"'t have held up the merge ([ADR-0101](%s/%s/blob/main/docs/adr/0101-review-findings-get-fixed.md)).%s Paths and lines are as of that commit: the code may have moved.%s\n\n### Findings\n\n%s\n\n### Acceptance criteria\n\n- Given each finding above, then the change it asks for is made, or the pull request says why the finding is wrong, with `file:line`, as a rework would.\n- Given `pnpm check`, then it passes.\n\n### Modules touched\n\nThose the findings name.\n\n### Out of scope\n\nAnything the findings don'"'"'t name.\n\n### Docs impact\n\nWhat the findings name, if any.\n\n<sub>Filed when #%s merged (ADR-0101). The findings are the reviewer agent'"'"'s, so read them first: label this `ready` to have the factory build it, or close it as not planned.</sub>\n' \
  "$PR" "${SHA:0:7}" "${GITHUB_SERVER_URL:-https://github.com}" "$repo" "$note" "$batch_note" "$findings" "$PR")

# They're another change than the pull request's, so they never join its Batch. But the code they
# name is on the Batch branch until the Batch merges: built on main before then, it isn't there.
suggested_note=''
[ -z "$spec" ] ||
  suggested_note=$(printf '\n\nFiled from a pull request into batch/%s: the code these name is on that branch until its Batch merges, so label this `ready` only after it has.' "$spec")
# shellcheck disable=SC2016 # backticks are Markdown
suggested_body=$(printf '### Problem\n\nThe factory review of #%s (commit %s) listed these under **Follow-ups**: what it found that the pull request shouldn'"'"'t change, because it'"'"'s another change or a scale the architecture'"'"'s §8 should record. They aren'"'"'t findings, so nothing fixed them before the merge. Paths and lines are as of that commit: the code may have moved.%s\n\n### Follow-ups\n\n%s\n\n### Acceptance criteria\n\n- Given each follow-up above that the owner keeps, then the change it names is made, or the pull request says why it'"'"'s wrong, with `file:line`.\n- Given `pnpm check`, then it passes.\n\n### Modules touched\n\nThose the follow-ups name.\n\n### Out of scope\n\nAnything the follow-ups don'"'"'t name, and any the owner struck out.\n\n### Docs impact\n\nWhat the follow-ups name, if any.\n\n<sub>Filed when #%s merged. The follow-ups are the reviewer agent'"'"'s suggestions, so read them first: strike out what you don'"'"'t want and label this `ready` to have the factory build the rest, or close it as not planned.</sub>\n' \
  "$PR" "${SHA:0:7}" "$suggested_note" "$suggested" "$PR")

if [ "${DRY_RUN:-}" = true ]; then
  [ -z "$findings" ] || printf '%s\n\n%s\n' "$title" "$body"
  [ -z "$suggested" ] || printf '%s\n\n%s\n' "$suggested_title" "$suggested_body"
  exit 0
fi
[ -n "$findings$suggested" ] || exit 0
"$GH" label create review-follow-up -R "$repo" --force --color C5DEF5 \
  --description "Minor findings and Follow-ups from a merged pull request's review (ADR-0101, ADR-0125)" >/dev/null
if [ -n "$suggested" ]; then
  "$GH" issue create -R "$repo" --title "$suggested_title" --label review-follow-up --body "$suggested_body"
fi
[ -n "$findings" ] || exit 0
url=$("$GH" issue create -R "$repo" --title "$title" --label review-follow-up --body "$body")
echo "$url"
# A failed link prints join-batch.sh's ::error:: naming the issue and the Spec, and fails the run.
[ -z "$spec" ] || GH=$GH "$here/join-batch.sh" link "${url##*/}" "$spec"
