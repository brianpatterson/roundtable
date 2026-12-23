#!/usr/bin/env bash
# An Executor's own guards (ADR-0075, ADR-0076): run first in every Executor the Conductor starts,
# before anything acts. They don't ask whether the step is wise, which is the Conductor's call;
# they refuse the steps whose breach does harm rather than waste a run, independently of
# `decide`, so a wrong decision can't build an unapproved Ticket or retry without end:
#
# - the factory isn't stopped: no open `factory-stopped` issue (ADR-0093);
# - the run limits (limits.sh, ADR-0093), counted from the Executor runs' names, this run included:
#   the same name (kind, Work item, commit) at most LIMIT_REPEAT times and the Work item at most
#   LIMIT_ITEM runs in 24 hours, both since the Owner last handed it (or its pull request) back; and the factory at most
#   LIMIT_HOUR runs in any 60 minutes and LIMIT_DAY in 24 hours, since the last stop ended. Past
#   a Work item's limit it's handed over; past the factory's, the guard stops the factory;
# - a build: the Owner's `ready`, nothing edited since, nothing blocking it, and the dispatcher's
#   own check (`dispatch.sh --verify`), and at most two builds;
# - on a pull request: it's open, not `needs-human` (nor its Ticket), still at the commit the
#   Conductor decided on, and for a CI fix, Rework or conflict, under the two Attempts that
#   `attempt.sh next` counts from the factory's own comments;
# - a batch merger's step (ADR-0082): not `needs-human`, except that `batch-pr` goes ahead on a Spec
#   only `batch-update` handed over (`held_by_batch_update`, ADR-0128). batch-merge.sh reads every
#   gate of its step itself, that hold and whether every Ticket is closed among them, on the head it
#   was started for.
#
# A head that moved, a Work item already `needs-human`, or a stopped factory is a race, not a
# fault: it prints why and leaves `ok` unset, and the Executor does nothing. Anything else refused
# is the Conductor asking for what the guards forbid: it labels the Work item `needs-human` with
# the reason, in a comment that mentions the Owner, and exits 1. The mention is what tells the
# Owner: GitHub sends nothing for a label, and emails a failed run only to whoever started it,
# here github-actions[bot] (ADR-0093).
#
# Usage: executor-guard.sh <kind> <item> <sha> <attempt>, the Conductor's dispatch inputs.
# Writes `ok=true` and the run's facts (pr, branch, sha, attempt, main) to GITHUB_OUTPUT.
# Environment: GITHUB_REPOSITORY (and GITHUB_REPOSITORY_OWNER, else the repository's owner part);
# GH, ATTEMPT_SH, DISPATCH_SH and NOW for tests.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
GH=${GH:-gh}
ATTEMPT_SH=${ATTEMPT_SH:-$here/attempt.sh}
DISPATCH_SH=${DISPATCH_SH:-$here/dispatch.sh}
repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}
# shellcheck source=.github/factory/limits.sh
. "$here/limits.sh"
# shellcheck source=.github/factory/hand-over.sh
. "$here/hand-over.sh"

kind=${1:-} item=${2:-} sha=${3:-} attempt=${4:-}

output() { [ -z "${GITHUB_OUTPUT:-}" ] || echo "$1" >>"$GITHUB_OUTPUT"; }

# Hands the Work item to the Owner and fails the run.
refuse() {
  echo "::error::Refused $kind #$item: $1"
  hand_over_to_owner "$item" "the factory's guards refused to start the $kind Executor: $1. Over to you; remove \`needs-human\` to hand it back. ADR-0075." || true
  exit 1
}

# Leaves the run with nothing to do.
skip() {
  echo "Skipped $kind #$item: $1."
  exit 0
}

case "$kind" in
  build | ci-fix | review | rework | conflict | mention | batch-open | batch-merge | batch-update | batch-pr) ;;
  *) refuse "\`$kind\` isn't a kind of Executor" ;;
esac
[[ "$item" =~ ^[1-9][0-9]*$ ]] || refuse "\`$item\` isn't a Work item's number"
[[ -z "$sha" || "$sha" =~ ^[0-9a-f]{40}$ ]] || refuse "\`$sha\` isn't a commit"
[[ -z "$attempt" || "$attempt" =~ ^([1-9]|minor)$ ]] || refuse "\`$attempt\` isn't an Attempt"
if [ "$kind" = build ] || [ "$kind" = batch-open ]; then
  [ -z "$sha" ] || refuse "a $kind Executor is started before there's a branch, not at a commit"
else
  [ -n "$sha" ] || refuse "a $kind Executor needs the commit it was started for"
fi

now=${NOW:-$(date +%s)}
iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ; }
# The later of two ISO times (an empty one is earliest): they compare as text.
later() { if [[ "$1" > "$2" ]]; then echo "$1"; else echo "$2"; fi; }
day_ago=$(iso $((now - 86400)))
hour_ago=$(iso $((now - 3600)))

# The stop (ADR-0093): while a `factory-stopped` issue is open, nothing starts. The last one closed
# is where the factory's counts start again, so the runs that tripped it don't trip it once more.
stops=$("$GH" api "repos/$repo/issues?labels=factory-stopped&state=all&per_page=100" --paginate \
  --jq '.[] | [.number, .state, (.closed_at // "")] | @tsv') ||
  refuse "GitHub couldn't list the \`factory-stopped\` issues, so the guards can't tell whether the factory is stopped"
stopped=$(awk -F'\t' '$2 == "open" { print $1; exit }' <<<"$stops")
[ -z "$stopped" ] || skip "the factory is stopped (#$stopped); the Owner closes that issue to start it again"
stop_ended=$(awk -F'\t' '$3 != "" { print $3 }' <<<"$stops" | sort | tail -1)

# When the Owner last handed <number> back, by removing `needs-human`: a Work item's counts start
# again there.
handed_back_at() {
  "$GH" api "repos/$repo/issues/$1/events?per_page=100" --paginate \
    --jq '.[] | select(.event == "unlabeled" and .label.name == "needs-human") | .created_at' | sort | tail -1
}
handed_back=$(handed_back_at "$item") ||
  refuse "GitHub couldn't say when it was last handed back, so its run limits can't be counted"

# The runs: started by workflow_dispatch in the last 24 hours, named `<kind> #<item> <sha7>`
# (tools/conductor/run-name.ts), as `<created_at>\t<name>`. Only a collaborator can start one, so a
# name can't be forged by a pull request's title, which its CI runs carry.
listed=$("$GH" api "repos/$repo/actions/runs?event=workflow_dispatch&created=%3E%3D$day_ago&per_page=100" \
  --paginate --jq '.workflow_runs[] | [.created_at, .display_title] | @tsv') ||
  refuse "GitHub couldn't list the recent runs, so the run limits can't be checked"
pattern='^(build|ci-fix|review|rework|conflict|mention|batch-open|batch-merge|batch-update|batch-pr) #[1-9][0-9]* ([0-9a-f]{7}|-)$'
runs=$(while IFS=$'\t' read -r at name; do
  if [[ $name =~ $pattern ]]; then printf '%s\t%s\n' "$at" "$name"; fi
done <<<"$listed")
# count <since> [<name>|#<item>]: the runs created at or after <since>, all of them, those of one
# name, or those of one Work item.
count() {
  awk -F'\t' -v since="$1" -v of="${2:-}" '
    $1 >= since && (of == "" || $2 == of || (substr(of, 1, 1) == "#" && index($2, " " of " ") > 0)) { n++ }
    END { print n + 0 }' <<<"$runs"
}

# Stops the factory: one `factory-stopped` issue, mentioning the Owner, and a failed run. Guards
# run at once in a loop across Work items, so it looks again just before opening one: if another
# guard has just stopped the factory, this run is the race, and the Owner gets one issue to close.
stop() {
  local again listing
  again=$("$GH" api "repos/$repo/issues?labels=factory-stopped&state=open&per_page=100" \
    --jq '[.[] | select(.state == "open")][0].number // empty') || again=
  [ -z "$again" ] || skip "the factory has just been stopped (#$again); the Owner closes that issue to start it again"
  echo "::error::Stopped the factory: $1"
  listing=$(awk -F'\t' -v since="$hour_since" '$1 >= since { printf "- `%s` at %s\n", $2, $1 }' <<<"$runs")
  "$GH" label create factory-stopped -R "$repo" --color B60205 \
    --description "The factory started too many Executor runs; close to start it again (ADR-0093)" >/dev/null 2>&1 || true
  # Without the issue nothing latches the stop, and the factory would start again quietly once the
  # runs age out: hand this Work item over instead, so the Owner is still told.
  "$GH" issue create -R "$repo" --label factory-stopped --title "The factory stopped: $1" --body "$(owner_mention), the factory's guards stopped the factory: $1. Nothing starts while this issue is open; close it to start the factory again, and its counts start again from then. If this was real work, raise the limits in \`.github/factory/limits.sh\` (ADR-0093).

The Executor runs of the last 60 minutes:

$listing" >/dev/null ||
    refuse "the guards stopped the factory ($1), but GitHub couldn't open the \`factory-stopped\` issue that keeps it stopped, so nothing holds the stop: open one by hand (ADR-0093)"
  exit 1
}

hour_since=$(later "$hour_ago" "$stop_ended")
day_since=$(later "$day_ago" "$stop_ended")
hour=$(count "$hour_since")
day=$(count "$day_since")
[ "$hour" -le "$LIMIT_HOUR" ] || stop "$hour Executor runs in 60 minutes, past the limit of $LIMIT_HOUR"
[ "$day" -le "$LIMIT_DAY" ] || stop "$day Executor runs in 24 hours, past the limit of $LIMIT_DAY"

# The Work item's limits, counted since it was last handed back. A step on a pull request checks
# them once the pull request is known, since the Owner may hand back either it or its Ticket.
item_limits() {
  local item_since name same mine
  item_since=$(later "$day_ago" "$handed_back")
  name="$kind #$item ${sha:0:7}"
  [ -n "$sha" ] || name="$kind #$item -"
  # A mention answers each `@claude` without pushing, and a run before there's a commit (a build)
  # is named `-` every time, so their names repeat in normal work; the other limits count them.
  if [ "$kind" != mention ] && [ -n "$sha" ]; then
    same=$(count "$item_since" "$name")
    [ "$same" -le "$LIMIT_REPEAT" ] || refuse "it has run \`$name\` $same times, past the limit of $LIMIT_REPEAT for one step on one commit (ADR-0093)"
  fi
  mine=$(count "$item_since" "#$item")
  [ "$mine" -le "$LIMIT_ITEM" ] || refuse "it has had $mine Executor runs in 24 hours, past the limit of $LIMIT_ITEM for one Work item (ADR-0093)"
}

labels_of() { "$GH" issue view "$1" -R "$repo" --json labels --jq '[.labels[].name] | join(" ")'; }

# The latest open pull request on a branch the factory names for Work item <n>: a Ticket's
# `claude/issue-<n>-…`, or a Spec's Batch, `batch/<n>`, in this repository (tools/conductor/gather.ts).
branch_pr() {
  "$GH" api "repos/$repo/pulls?state=open&per_page=100" --paginate \
    --jq ".[] | select(.head.repo.full_name == \"$repo\" and (.head.ref == \"batch/$1\" or (.head.ref | startswith(\"claude/issue-$1-\")))) | .number" |
    sort -n | tail -1
}

# Counts from the later hand-back of the Work item and of pull request <pr>, as the Conductor does.
add_pr_hand_back() {
  local back
  [ -n "$1" ] && [ "$1" != "$item" ] || return 0
  back=$(handed_back_at "$1") ||
    refuse "GitHub couldn't say when pull request #$1 was last handed back, so its run limits can't be counted"
  handed_back=$(later "$handed_back" "$back")
}

# The batch merger's steps: it reads its gates itself (batch-merge.sh).
case "$kind" in
  batch-*)
    [ -z "$attempt" ] || refuse "a $kind Executor isn't an Attempt"
    batch_pr=$(branch_pr "$item") || refuse "GitHub couldn't list the open pull requests"
    add_pr_hand_back "$batch_pr"
    item_limits
    case " $(labels_of "$item") " in
      *" needs-human "*)
        { [ "$kind" = batch-pr ] && held_by_batch_update "$item"; } ||
          skip "it's waiting for the Owner (\`needs-human\`)"
        ;;
    esac
    output ok=true
    output "sha=$sha"
    echo "Verified $kind #$item${sha:+ at ${sha:0:7}}."
    exit 0
    ;;
esac

if [ "$kind" = build ]; then
  [ "${attempt:-1}" -le 2 ] 2>/dev/null || refuse "a Ticket gets two builds, and this would be build $attempt (ADR-0075)"
  item_limits
  case " $(labels_of "$item") " in *" needs-human "*) skip "it's waiting for the Owner (\`needs-human\`)" ;; esac
  verified=$(mktemp)
  trap 'rm -f "$verified"' EXIT
  GITHUB_OUTPUT=$verified GH=$GH "$DISPATCH_SH" --verify "$item" || refuse "the dispatcher's check couldn't read it"
  grep -qx 'ok=true' "$verified" || refuse "the dispatcher's own check says it can't start now (its comment says why)"
  output ok=true
  output "attempt=${attempt:-1}"
  echo "Verified build #$item."
  exit 0
fi

# The pull request: the Work item's own number, or the open one that closes its Ticket (the latest).
# GitHub links a pull request to the issue it closes only on the default branch, so one into a
# Batch branch is found as the Conductor finds it: by the branch the factory named for the Ticket,
# `claude/issue-<n>-…`, in this repository (tools/conductor/gather.ts, ADR-0082).
if "$GH" api "repos/$repo/pulls/$item" --jq .number >/dev/null 2>&1; then
  pr=$item
else
  pr=$("$GH" api graphql -F owner="${repo%/*}" -F name="${repo#*/}" -F number="$item" -f query='
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) { closedByPullRequestsReferences(first: 10, includeClosedPrs: false) { nodes { number } } }
      }
    }' --jq '[.data.repository.issue.closedByPullRequestsReferences.nodes[].number] | max // empty') ||
    refuse "GitHub couldn't say which pull request closes it"
  if [ -z "$pr" ]; then
    pr=$(branch_pr "$item") || refuse "GitHub couldn't list the open pull requests"
  fi
  [ -n "$pr" ] || refuse "no open pull request closes it, and none is on a \`claude/issue-$item-\` or \`batch/$item\` branch"
fi
add_pr_hand_back "$pr"
item_limits

info=$("$GH" pr view "$pr" -R "$repo" --json state,headRefOid,headRefName,isCrossRepository,labels) ||
  refuse "GitHub couldn't read pull request #$pr"
[ "$(jq -r .state <<<"$info")" = OPEN ] || skip "pull request #$pr isn't open"
[ "$(jq -r .isCrossRepository <<<"$info")" = false ] || refuse "pull request #$pr is from a fork"
[ "$(jq -r .headRefOid <<<"$info")" = "$sha" ] || skip "pull request #$pr has moved past ${sha:0:7}"
if jq -e '[.labels[].name] | index("needs-human")' <<<"$info" >/dev/null ||
  { [ "$pr" != "$item" ] && case " $(labels_of "$item") " in *" needs-human "*) true ;; *) false ;; esac; }; then
  skip "it's waiting for the Owner (\`needs-human\`)"
fi
branch=$(jq -r .headRefName <<<"$info")

case "$kind" in
  # An answer runs the branch's code with the Claude token, so only on the factory's own pull
  # request: opened by claude[bot] from a claude/ branch in this repository (ADR-0034), as
  # `implement` lifts its restriction. Any other, a Dependabot bump included, is the Owner's.
  mention)
    own=$("$GH" api "repos/$repo/pulls/$pr" --jq '[.user.login, .head.repo.full_name // "", .head.ref] | @tsv') ||
      refuse "GitHub couldn't say who opened pull request #$pr"
    IFS=$'\t' read -r author head_repo head_ref <<<"$own"
    [ "$author" = "claude[bot]" ] && [ "$head_repo" = "$repo" ] && [[ "$head_ref" == claude/* ]] ||
      refuse "pull request #$pr isn't the factory's own, so Claude doesn't run its code to answer \`@claude\` there (ADR-0034)"
    ;;
  ci-fix | rework | conflict)
    main=
    if [ "$kind" = conflict ]; then
      main=$("$GH" api "repos/$repo/commits/main" --jq .sha) || refuse "GitHub couldn't read main's head"
    fi
    pass=
    [ "$attempt" != minor ] || pass=minor
    counted=$(EXPECT_SHA=$sha MAIN=$main PASS=$pass GH=$GH "$ATTEMPT_SH" next "$kind" "$pr") ||
      refuse "the factory's Attempts couldn't be counted"
    case "$counted" in
      minor)
        [ "$attempt" = minor ] || refuse "the Conductor asked for Attempt $attempt where the count says the Minor pass"
        ;;
      [1-9])
        [ "$attempt" = "$counted" ] ||
          echo "::warning::The Conductor asked for Attempt ${attempt:-none}; the factory's comments count this as Attempt $counted, which this run uses."
        attempt=$counted
        ;;
      limit) refuse "it has had two ${kind} Attempts since the last human push (attempt.sh handed it over)" ;;
      spent) refuse "Rework's Minor pass since the last human push is spent (ADR-0053)" ;;
      *) skip "attempt.sh found nothing to try (its log says why)" ;;
    esac
    output "main=$main"
    ;;
esac

output ok=true
output "pr=$pr"
output "branch=$branch"
output "sha=$sha"
output "attempt=$attempt"
echo "Verified $kind #$item: pull request #$pr at ${sha:0:7}${attempt:+, attempt $attempt}."
