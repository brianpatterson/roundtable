#!/usr/bin/env bash
# Posts the factory reviewer's review on a pull request, with a verdict this script derives from its
# blocking findings (ADR-0026, ADR-0046, ADR-0053).
#
# One review comment per pull request, marked `<!-- factory-review -->`, edited in place on every
# re-review. GitHub sends no event a watcher can see for an edit, so a re-review that asks for
# changes also posts a short new comment, marked `<!-- factory-review-changes -->`, pointing at the
# review. The Claude desktop app's Auto-fix wakes on new comments, not edits. At most one such
# comment exists: every review deletes the earlier ones, so a `ready` re-review leaves none.
# A first review needs none (it's a new comment already), nor does a repeat of the same verdict on
# the same commit (a `review` label re-run).
#
# On the owner's own pull requests (not FACTORY), a `ready` review with minor findings also posts
# a short new comment, marked `<!-- factory-review-minor -->`, so Auto-fix fixes them too
# (ADR-0101); on the factory's, Rework's minor pass does. Each such review in a row gets a fresh
# one, numbered "Auto-fix pass N of 3", up to three (ADR-0104): a reviewer nearly always finds
# something minor, so the cap ends the fix-and-review loop, and what's left after the third is
# filed as a follow-up ticket when the pull request merges (file-review-follow-up.sh), except
# findings marked (no ticket) (ADR-0106). A first
# review with minor findings gets one too, so the comment Auto-fix sees says there's work.
#
#   GITHUB_REPOSITORY  owner/name
#   PR, SHA            the pull request and the commit reviewed
#   RESULT             the reviewer's structured output: {blocking: <number>, review}
#   GITHUB_OUTPUT      where the verdict and the number of minor findings are written
#                      (`verdict=ready|changes`, `minor=<number>`), when set
#   FACTORY            true on the factory's own pull requests (labeled `factory`): no minor comment
#   GH                 overrides gh (tests)
#
# The reviewer doesn't choose the verdict (ADR-0053): any blocking finding means changes. It counts
# its blocking findings, and this script also counts the findings the review marks **blocking**
# (`1. **blocking**:`) and takes the larger, so a miscount can't turn a blocker into "ready".
# The minor findings (`1. **minor**`, marked `(no ticket)` or not) are counted for Rework's one minor pass (ADR-0053). Nits
# (`1. **nit**:`) are optional and never counted (ADR-0101).
#
# The caller has already passed RESULT through guard-secrets.sh.
set -euo pipefail

GH=${GH:-gh}
repo=$GITHUB_REPOSITORY

reported=$(jq -r '.blocking | select(type == "number" and . >= 0 and . == floor)' <<<"$RESULT")
[ -n "$reported" ] || { echo "::error::The reviewer returned no count of blocking findings." >&2; exit 1; }
review=$(jq -r '.review | select(type == "string")' <<<"$RESULT")
# finding <severity> [text]: how many findings of that severity the review (or the text) lists.
finding() { grep -cE '^[[:space:]]*([0-9]+\.|[-*]) \*\*'"$1"'\*\*' <<<"${2-$review}" || true; }
marked=$(finding blocking)
minor=$(finding minor)
blocking=$((reported > marked ? reported : marked))

if [ "$blocking" -gt 0 ]; then
  verdict=changes heading='✋ Changes needed'
else
  verdict=ready heading='✅ Ready for you'
fi
[ -z "${GITHUB_OUTPUT:-}" ] || printf 'verdict=%s\nminor=%s\n' "$verdict" "$minor" >>"$GITHUB_OUTPUT"

marker='<!-- factory-review -->'
nudge_marker='<!-- factory-review-changes -->'
minor_marker='<!-- factory-review-minor -->'
# Only the workflow's own comments: anyone can comment on a pull request in a public repository.
comments=$("$GH" api "repos/$repo/issues/$PR/comments" --paginate \
  --jq '.[] | select(.user.login == "github-actions[bot]") | {id, body}')
# The first is the review: it posts one and edits it after (ADR-0046), and the mergers read that one
# (merge-gates.sh), so a later comment that opens with the marker never takes its place.
existing=$(jq -rs --arg m "$marker" '[.[] | select(.body | startswith($m))] | first | .id // empty' <<<"$comments")
previous=$(jq -rs --arg m "$marker" '[.[] | select(.body | startswith($m))] | first | .body // empty' <<<"$comments")
nudges=$(jq -r --arg m "$nudge_marker" --arg n "$minor_marker" 'select(.body | startswith($m) or startswith($n)) | .id' <<<"$comments")
# Auto-fix passes on minor findings in a row, before what's left waits for the follow-up ticket
# (all but findings marked (no ticket), ADR-0106).
max_minor_passes=3
pass_marker='<!-- factory-review-pass'

# This review's place in a run of ready reviews with minor findings on the owner's pull request
# (ADR-0104), or empty when it isn't in one. A run starts at 1 after any review that wasn't ready
# with minor findings. The review records its pass on a hidden last line, which outlives the minor
# comment and keeps counting past the cap, so a capped run stays capped. A review from before that
# line reads the pass from the minor comment ("Auto-fix pass N of"), 1 when that is unnumbered or
# gone.
pass=
if [ "$verdict" = ready ] && [ "$minor" -gt 0 ] && [ "${FACTORY:-}" != true ]; then
  pass=1
  case "$previous" in
    "$marker"$'\n'"### Factory review: ✅ Ready for you"*)
      if [ "$(finding minor "$previous")" -gt 0 ]; then
        last=$(sed -nE 's/^<!-- factory-review-pass ([0-9]+) -->$/\1/p' <<<"$previous" | tail -n 1)
        [ -n "$last" ] || last=$(jq -rs --arg n "$minor_marker" \
          '[.[] | select(.body | startswith($n)) | (.body | capture("Auto-fix pass (?<n>[0-9]+) of").n // "1")] | first // "1"' <<<"$comments")
        # A re-run on the same commit keeps its pass. Past the cap the count stops growing: one
        # more than the cap is enough to stay quiet.
        case "$previous" in
          *"<sub>Commit $SHA,"*) pass=$last ;;
          *) pass=$((last < max_minor_passes ? last + 1 : max_minor_passes + 1)) ;;
        esac
      fi ;;
  esac
fi

body=$(printf '%s\n### Factory review: %s\n\n%s\n\n<sub>Commit %s, reviewed by the factory'"'"'s reviewer agent (ADR-0026). It never approves; the owner merges.</sub>\n' \
  "$marker" "$heading" "$review" "$SHA")
[ -z "$pass" ] || body+=$'\n'"$pass_marker $pass -->"

# The short comment for minor findings on the owner's pull request (ADR-0101), while this review's
# pass is within max_minor_passes (ADR-0104).
minor_nudge() {
  [ -n "$pass" ] && [ "$pass" -le "$max_minor_passes" ] || return 0
  local link="${GITHUB_SERVER_URL:-https://github.com}/$repo/pull/$PR"
  [ -z "$existing" ] || link="$link#issuecomment-$existing"
  "$GH" pr comment "$PR" -R "$repo" --body "$(printf '%s\nReviewed %s: ✅ ready, with %s minor finding(s) to fix before merging (Auto-fix pass %s of %s). See [the factory review](%s). Whatever is still open when this merges is filed as a follow-up ticket, except findings marked (no ticket).\n' \
    "$minor_marker" "${SHA:0:7}" "$minor" "$pass" "$max_minor_passes" "$link")"
}

if [ -z "$existing" ]; then
  "$GH" pr comment "$PR" -R "$repo" --body "$body"
  minor_nudge
  exit 0
fi

"$GH" api -X PATCH "repos/$repo/issues/comments/$existing" -f body="$body" >/dev/null

# The same verdict on the same commit (a `review` label re-run) says nothing new: leave the
# comments as they are.
case "$previous" in
  "$marker"$'\n'"### Factory review: $heading"*"<sub>Commit $SHA,"*) exit 0 ;;
esac

for id in $nudges; do
  "$GH" api -X DELETE "repos/$repo/issues/comments/$id" >/dev/null
done

if [ "$verdict" = changes ]; then
  link="${GITHUB_SERVER_URL:-https://github.com}/$repo/pull/$PR#issuecomment-$existing"
  "$GH" pr comment "$PR" -R "$repo" --body "$(printf '%s\nRe-reviewed %s: ✋ changes needed. See [the factory review](%s).\n' \
    "$nudge_marker" "${SHA:0:7}" "$link")"
fi
minor_nudge
