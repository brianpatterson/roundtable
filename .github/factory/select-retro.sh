#!/usr/bin/env bash
# Decides whether a batch of factory tickets is ready for its retrospective (ADR-0064). A batch is
# a spec's parent issue and the tickets that are its sub-issues (docs/agents/issue-tracker.md).
#
#   select-retro.sh --issue N    N just closed: is its parent's batch done?
#   select-retro.sh --parent P   for P: by hand (also when P is already closed: a backfill), or
#                                from the batch merger once P's Batch pull request is open
#
# Ready when every sub-issue is closed, the factory built at least one of them (a merged pull
# request from a claude/issue-<n>- branch closed it, or the batch merger's marked comment says it
# merged the Ticket into its Batch branch, ADR-0082), and no `retro` issue covers the parent yet.
# Through --issue the parent must also still be open. Prints why, and writes `parent=<P>` to
# $GITHUB_OUTPUT when ready.
#
# A Spec whose Batch branch, batch/<P>, exists is a Batch (ADR-0082): its Tickets merge there, and
# its Batch pull request, not Retro, closes it. Through --parent it also writes `batch=batch/<P>`,
# so Retro leaves the Spec open and the architecture review reads that branch. Through --issue it is
# never ready: the batch merger closes its Tickets with the job's token, which starts no workflow,
# and starts Retro itself when it opens the Batch pull request (batch-merge.sh `pr`).
#
# A parent labeled `retro` is a retrospective whose findings were filed as its sub-issues, not a
# batch: it never gets a retrospective of its own. Through --issue, once the last of its findings
# closes, it writes `close=<P>` instead, and the workflow closes it.
#
# Holds no secrets and runs no agent. Its gh calls are all reads, so each goes through
# retry-gh.sh, which tries again when GitHub fails (a 5xx). GH overrides the gh binary (tests).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
export GH_BIN=${GH:-gh}
GH=$here/retry-gh.sh
repo=${GITHUB_REPOSITORY:?}
owner=${repo%/*}
name=${repo#*/}

say() { echo "$*"; }
ready() {
  say "Batch #$1 is ready for its retrospective."
  echo "parent=$1" >>"${GITHUB_OUTPUT:-/dev/null}"
  exit 0
}

case "${1:-}" in
  --issue)
    issue=${2:?}
    by_hand=false
    # shellcheck disable=SC2016 # GraphQL variables, not shell
    parent=$("$GH" api graphql -F owner="$owner" -F name="$name" -F number="$issue" -f query='
      query($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $number) { parent { number } } }
      }' --jq '.data.repository.issue.parent.number // empty')
    [ -n "$parent" ] || { say "#$issue has no parent issue, so it's in no batch."; exit 0; }
    ;;
  --parent)
    parent=${2:?}
    by_hand=true
    ;;
  *)
    echo "usage: select-retro.sh --issue N | --parent P" >&2
    exit 2
    ;;
esac

# The first line of the batch merger's comment that closes a Ticket merged into its Batch.
merged='<!-- factory-batch-merged -->'

# shellcheck disable=SC2016 # GraphQL variables, not shell
batch=$("$GH" api graphql -F owner="$owner" -F name="$name" -F number="$parent" -f ref="refs/heads/batch/$parent" -f query='
  query($owner: String!, $name: String!, $number: Int!, $ref: String!) {
    repository(owner: $owner, name: $name) {
      ref(qualifiedName: $ref) { name }
      issue(number: $number) {
        state
        labels(first: 20) { nodes { name } }
        subIssues(first: 100) {
          totalCount
          nodes {
            number
            state
            closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { merged headRefName } }
            comments(last: 50) { nodes { author { login } body } }
          }
        }
      }
    }
  }' --jq '.data.repository | .issue + {batch: (.ref != null)}')

if jq -e 'any(.labels.nodes[]; .name == "retro")' <<<"$batch" >/dev/null; then
  [ "$by_hand" = false ] || { say "#$parent is a retrospective, not a spec: it gets no retrospective of its own."; exit 0; }
  [ "$(jq -r .state <<<"$batch")" = OPEN ] || { say "Retrospective #$parent is already closed."; exit 0; }
  jq -e '.subIssues.totalCount <= (.subIssues.nodes | length)' <<<"$batch" >/dev/null ||
    { say "Retrospective #$parent has more than 100 findings: close it by hand."; exit 0; }
  open=$(jq -r '[.subIssues.nodes[] | select(.state != "CLOSED") | "#\(.number)"] | join(", ")' <<<"$batch")
  [ -z "$open" ] || { say "Retrospective #$parent still has open findings: $open."; exit 0; }
  say "Every finding of retrospective #$parent is closed."
  echo "close=$parent" >>"${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi

in_batch=$(jq -r .batch <<<"$batch")
if [ "$in_batch" = true ] && [ "$by_hand" = false ]; then
  say "No retrospective for #$parent yet: it is a Batch, and the batch merger starts it when it opens the Batch pull request."
  exit 0
fi

# Prints a reason not to run, or nothing. GraphQL names the workflows' bot `github-actions`.
why_not=$(jq -r --argjson by_hand "$by_hand" --arg merged "$merged" '
  [.subIssues.nodes[] | select(.state != "CLOSED") | "#\(.number)"] as $open
  | [.subIssues.nodes[] | select(.number as $n | any(.closedByPullRequestsReferences.nodes[];
        .merged and (.headRefName | startswith("claude/issue-\($n)-")))
      or any(.comments.nodes[]; .author.login == "github-actions" and (.body | startswith($merged))))] as $built
  | if .state != "OPEN" and ($by_hand | not) then "it is already closed"
    elif .subIssues.totalCount == 0 then "it has no sub-issues"
    elif .subIssues.totalCount > (.subIssues.nodes | length) then "it has more than 100 sub-issues"
    elif ($open | length) > 0 then "\($open | join(", ")) still open"
    elif ($built | length) == 0 then "the factory built none of its tickets"
    else empty end
' <<<"$batch")
[ -z "$why_not" ] || { say "No retrospective for #$parent yet: $why_not."; exit 0; }

existing=$("$GH" issue list -R "$repo" --label retro --state all --limit 500 --json number,body \
  --jq "[.[] | select(.body | contains(\"<!-- retro-of-#$parent -->\")) | .number] | first // empty")
[ -z "$existing" ] || { say "#$existing is already the retrospective of #$parent."; exit 0; }

[ "$in_batch" = false ] || echo "batch=batch/$parent" >>"${GITHUB_OUTPUT:-/dev/null}"
ready "$parent"
