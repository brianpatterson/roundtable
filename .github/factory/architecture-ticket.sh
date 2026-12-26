#!/usr/bin/env bash
# Files what an architecture review found (ADR-0031, ADR-0067). A review of a Batch has one ticket,
# filed before the agent starts and rewritten in place with how it ended (ADR-0132), so a review
# that failed shows on the Batch instead of leaving nothing behind:
#
#   architecture-ticket.sh start <ref> <spec>   file the Batch's ticket as a sub-issue of its Spec, or
#                                               take up the one an earlier run left without findings.
#                                               Writes `ticket=<n>` and `run=true|false` to
#                                               $GITHUB_OUTPUT: `run=false` when the ticket already
#                                               holds findings, which a second review never replaces;
#                                               no `ticket` when the Spec is closed (its Batch merged)
#   architecture-ticket.sh fill <ticket> <spec>  stdin: the review's result. Writes its Strong
#                                               candidates into the ticket, or, with none, says so and
#                                               closes it
#   architecture-ticket.sh fail <ticket> <spec> <reason>
#                                               says why the review failed, and hands the ticket to the
#                                               Owner (`needs-human`), which also keeps the factory from
#                                               building a ticket that asks for nothing
#   architecture-ticket.sh report               what the workflow runs once the review ended, however
#                                               it did: fill, fail or standalone, from REVIEW (its
#                                               job's result), RESULT, SUSPICIOUS and FLAGGED
#                                               (report-denials.sh's), TICKET (empty outside a Batch)
#                                               and SPEC. A suspicious run's findings are never
#                                               published (ADR-0029). Exits 1 when the review failed
#   architecture-ticket.sh standalone           stdin: the result of a review outside a Batch (weekly,
#                                               by hand, or a Batch that merged meanwhile). Files each
#                                               Strong candidate as an issue of its own
#
# The ticket's first line, `<!-- factory-architecture batch/<spec> <state> -->`, is how a later run
# finds it and knows what it holds: started, failed, none or findings. Only the workflow's own
# issues count.
#
# Env: GITHUB_REPOSITORY, RUN_URL; ORIGIN (standalone: which run this was); GH overrides gh (tests).
# Holds no secrets and runs no agent; everything from the agent passes guard-secrets.sh first.
set -euo pipefail

GH=${GH:-gh}
export GH
here=$(cd "$(dirname "$0")" && pwd)
repo=${GITHUB_REPOSITORY:?}
number='^[1-9][0-9]*$'
# shellcheck source=.github/factory/hand-over.sh
. "$here/hand-over.sh"

usage() {
  echo "usage: architecture-ticket.sh start <ref> <spec> | fill <ticket> <spec> | fail <ticket> <spec> <reason> | report | standalone" >&2
  exit 2
}

output() { echo "$1" >>"${GITHUB_OUTPUT:-/dev/null}"; }
marker() { echo "<!-- factory-architecture batch/$1 $2 -->"; } # marker <spec> <state>
footer() { echo "<sub>The architecture review of \`batch/$1\` ([run](${RUN_URL:?})), ADR-0132.</sub>"; }

# One candidate's sections, under headings of level $h.
# shellcheck disable=SC2016 # jq and Markdown, not shell
section='
  def section($h):
    "\($h) Problem\n\n\(.problem)\n\n" +
    "\($h) Proposed change\n\n\(.solution)\n\n" +
    "\($h) Benefits\n\n\(.benefits)\n\n" +
    "\($h) Files\n\n" + (.files | map("- `\(.)`") | join("\n")) + "\n\n" +
    (if .adr_conflict != "" then "\($h) ADR conflict\n\n\(.adr_conflict)\n\n" else "" end) +
    "\($h) Decisions, with recommendations\n\nThe questions the skill would have asked you. Labeling this `ready` accepts every recommendation; to change one, say so in a comment first.\n\n" +
    (.questions | map("- **\(.question)** Recommended: \(.recommendation)") | join("\n")) + "\n\n" +
    "\($h) Acceptance criteria\n\n" +
    (.acceptance_criteria | map("- \(.)") | join("\n")) + "\n" +
    "- Given the deepened module, then it is tested through its interface, and the tests of the shallow modules it replaces are deleted, not kept alongside: each behavior they checked is checked by a test at the new interface. Every other existing test still passes.\n" +
    "- Given the decisions above, then the change follows each recommendation unless a comment from the owner changes it.\n\n" +
    "\($h) Out of scope\n\n\(.out_of_scope)\n\n" +
    "\($h) Docs impact\n\nAn ADR if this changes a module'"'"'s interface across modules or departs from an existing ADR; `docs/architecture.md` if components move." +
    (if (.glossary | length) > 0 then " Proposed `GLOSSARY.md` entries:\n\n" + (.glossary | map("- \(.)") | join("\n")) else "" end);
'

# Whether the ticket is a sub-issue of the Spec, which is what makes the Batch wait for it.
in_batch() { # in_batch <ticket> <spec>
  local subs
  subs=$("$GH" api "repos/$repo/issues/$2/sub_issues?per_page=100") || return 1
  jq --argjson n "$1" 'any(.[]; .number == $n)' <<<"$subs"
}

start() {
  local ref=$1 spec=$2 batch found ticket='' state='' url body linked
  batch=$("$here/join-batch.sh" which "$ref" "$spec")
  if [ -z "$batch" ]; then
    echo "#$spec has no open Batch: findings are filed on their own."
    output run=true
    return
  fi

  found=$("$GH" api --paginate "repos/$repo/issues?labels=architecture&state=all&per_page=100")
  found=$(jq -rs --arg m "<!-- factory-architecture batch/$spec " \
    '[add // [] | .[] | select(.user.login == "github-actions[bot]" and ((.body // "") | startswith($m)))] | first // empty
      | "\(.number) \(.state) \(.body | ltrimstr($m) | split(" ")[0])"' <<<"$found")
  read -r ticket _ state <<<"$found" || true
  if [ "$state" = findings ]; then
    echo "::notice::#$ticket already holds the findings of batch/$spec's architecture review: one ticket per Batch (ADR-0132), so nothing more runs."
    output run=false
    return
  fi

  body="$(marker "$spec" started)
The architecture review of \`batch/$spec\` is running: [follow it](${RUN_URL:?}). This ticket will hold what it finds, or say that it failed.

**Don't label it \`ready\` yet.** The Batch waits for this ticket.

$(footer "$spec")"
  # `ticket` is output as soon as it's known, so that when a later call fails, `report` still has a
  # ticket to write the failure on.
  if [ -n "$ticket" ]; then
    output "ticket=$ticket"
    output run=true
    case "$found" in *" closed "*) "$GH" issue reopen "$ticket" -R "$repo" >/dev/null ;; esac
    "$GH" issue edit "$ticket" -R "$repo" --body "$body" --remove-label needs-human >/dev/null
    echo "Taking up #$ticket, which an earlier run left without findings."
  else
    url=$("$GH" issue create -R "$repo" --title "Architecture review of batch/$spec" \
      --label architecture --label enhancement --body "$body")
    ticket=${url##*/}
    output "ticket=$ticket"
    output run=true
    echo "Filed $url"
  fi
  linked=$(in_batch "$ticket" "$spec")
  [ "$linked" = true ] || "$here/join-batch.sh" link "$ticket" "$spec"
}

fill() {
  local ticket=$1 spec=$2 result strong body whole
  result=$(cat)
  "$here/guard-secrets.sh" <<<"$result" || return 1
  strong=$(jq -c '[.candidates[] | select(.strength == "Strong")]' <<<"$result")

  if [ "$strong" = '[]' ]; then
    body="$(marker "$spec" none)
The architecture review of \`batch/$spec\` found nothing it would defend as clearly worth doing now, so this closes itself and the Batch goes on.

$(jq -r 'if .candidates == [] then "It raised no weaker candidates either." else
        "Weaker candidates, detailed in the run'"'"'s architecture-report artifact:\n\n" + (.candidates | map("- **\(.strength)**: \(.title)") | join("\n")) end' <<<"$result")

$(footer "$spec")"
    "$GH" issue edit "$ticket" -R "$repo" --body "$body" --remove-label needs-human >/dev/null
    "$GH" issue close "$ticket" -R "$repo" --reason completed >/dev/null
    echo "No Strong candidates: #$ticket says so and is closed."
    return
  fi

  # Whether the factory can build the whole ticket, read from every finding's files; one that names
  # none makes that unknown.
  whole=$(jq -c '{files: (if any(.[]; .files == []) then [] else [.[].files[]] | unique end)}' <<<"$strong" |
    "$here/buildable.sh" candidate | jq -r .buildable)
  body=$(jq -r --arg marker "$(marker "$spec" findings)" --arg whole "$whole" --arg spec "$spec" \
    --arg top "$(jq -r .top_recommendation <<<"$result")" --arg footer "$(footer "$spec")" "$section"'
      length as $n |
      "\($marker)\n\($whole)\n\n" +
      "What the architecture review of `batch/\($spec)` found. Not labeled `ready`: that is the owner'"'"'s call, and the Batch waits until this closes.\n\n" +
      (to_entries | map("\(.key + 1). \(.value.title)") | join("\n")) + "\n\n" +
      "**Top recommendation:** \($top)\n\n" +
      "- **Build it:** label it `ready`. " + (if $n > 1 then "One pull request into `batch/\($spec)` builds every finding, in the order that suits them." else "Its pull request goes into `batch/\($spec)`." end) + "\n" +
      (if $n > 1 then "- **Split it into several pull requests:** file a finding as an issue of its own, a sub-issue of #\($spec) and not of this one, and comment here that it moved, before labeling either `ready`. A finding that moved or that you decline in a comment is not part of this ticket.\n" else "" end) +
      "- **Build it by hand:** open as many pull requests into `batch/\($spec)` as it needs, then close this.\n" +
      "- **Decline it:** close this with the reason, so a later review doesn'"'"'t suggest it again.\n\n" +
      (to_entries | map("## \(.key + 1). \(.value.title)\n\n" + (.value | section("###"))) | join("\n\n")) +
      "\n\n\($footer)"' <<<"$strong")
  "$here/guard-secrets.sh" <<<"$body" || return 1
  "$GH" issue edit "$ticket" -R "$repo" --body "$body" --remove-label needs-human >/dev/null
  echo "#$ticket holds $(jq length <<<"$strong") finding(s)."
}

failed() {
  local ticket=$1 spec=$2 reason=$3 body waits="The Batch waits for this ticket."
  "$here/guard-secrets.sh" <<<"$reason" || reason="The review failed; the run says why."
  case "$(in_batch "$ticket" "$spec" || true)" in
    true) ;;
    false) waits="It couldn't be joined to the Batch, which therefore **doesn't wait for it**: add it as a sub-issue of #$spec." ;;
    *) waits="Check that it is a sub-issue of #$spec, or the Batch doesn't wait for it: GitHub couldn't say." ;;
  esac
  body="$(marker "$spec" failed)
**The architecture review of \`batch/$spec\` failed, so it has no findings yet.** $waits

$reason

- **Try again:** [the run](${RUN_URL:?})'s **Re-run all jobs**, or \`gh workflow run architecture.yml -f spec=$spec -f ref=batch/$spec\`. It fills in this ticket rather than filing another.
- **Go on without it:** close this ticket.

$(footer "$spec")"
  "$GH" issue edit "$ticket" -R "$repo" --body "$body" >/dev/null
  hand_over_to_owner "$ticket" "the architecture review of \`batch/$spec\` failed ([run]($RUN_URL)). The description says why, and how to run it again or go on without it."
}

standalone() {
  local result candidate title existing body
  result=$(cat)
  "$here/guard-secrets.sh" <<<"$result" || return 1
  while read -r candidate; do
    title="Architecture: $(jq -r .title <<<"$candidate")"
    # The weekly and per-batch runs can both find a candidate (ADR-0067): skip one an open issue
    # tracks, or one closed in the last 30 days, by exact title.
    existing=$("$here/find-architecture-issue.sh" "$title")
    if [ -n "$existing" ]; then
      echo "#$existing already tracks \"$title\", or closed it in the last 30 days."
      continue
    fi
    # It opens with whether the factory can build it (buildable.sh).
    body=$("$here/buildable.sh" candidate <<<"$candidate" | jq -r --arg run "${RUN_URL:?}" --arg origin "${ORIGIN:?}" "$section"'
      "\(.buildable)\n\n" + section("###") +
      "\n\n<sub>From the architecture review run \($origin) ([run](\($run)), ADR-0031, ADR-0067). Not labeled `ready`: that is the owner'"'"'s call.</sub>"')
    "$here/guard-secrets.sh" <<<"$body" || continue
    "$GH" issue create -R "$repo" --title "$title" --label architecture --label enhancement --body "$body"
  done < <(jq -c '.candidates[] | select(.strength == "Strong")' <<<"$result")
}

report() {
  local ticket=${TICKET:-} review=${REVIEW:-} result=${RESULT:-} reason='' calls
  if [ "${SUSPICIOUS:-}" = true ]; then
    calls=$(jq -r 'map("- `\(.)`") | join("\n")' <<<"${FLAGGED:-[]}")
    reason="It tried tool calls that reach for credentials or the factory's own rules, and was refused, so its findings were withheld (ADR-0029). Read the run before trusting another.${calls:+

$calls}"
  elif [ "$review" = skipped ]; then
    reason="The review never started: this run's \`start\` job says why."
  elif [ "$review" = cancelled ]; then
    reason="The review was cancelled, or ran out of time."
  elif [ "$review" != success ]; then
    reason="The review stopped before it finished: the errors on the run say why."
  elif [ -z "$result" ]; then
    reason="The review finished without returning any result."
  # As a command of its own, so an error partway through it stops it.
  elif [ -z "$ticket" ]; then
    "$0" standalone <<<"$result"
  elif ! "$0" fill "$ticket" "${SPEC:?}" <<<"$result"; then
    reason="The review finished, but its findings couldn't be written here: this run's \`report\` job says why."
  fi

  if [ -z "$reason" ]; then
    {
      echo '## Architecture review'
      echo
      jq -r '.candidates[] | "- **\(.strength)**: \(.title)"' <<<"$result"
      echo
      echo "**Top recommendation:** $(jq -r .top_recommendation <<<"$result")"
      echo
      echo "The full report is this run's architecture-report artifact."
    } >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
    return
  fi
  [ -z "$ticket" ] || "$0" fail "$ticket" "${SPEC:?}" "$reason"
  echo "::error::The architecture review failed. $(head -n 1 <<<"$reason")"
  return 1
}

case "${1:-}" in
  start) [[ $# = 3 && $3 =~ $number ]] || usage ;;
  fill) [[ $# = 3 && $2 =~ $number && $3 =~ $number ]] || usage ;;
  fail) [[ $# = 4 && $2 =~ $number && $3 =~ $number ]] || usage ;;
  report | standalone) [ $# = 1 ] || usage ;;
  *) usage ;;
esac
command=$1
shift
case "$command" in
  fail) failed "$@" ;;
  *) "$command" "$@" ;;
esac
