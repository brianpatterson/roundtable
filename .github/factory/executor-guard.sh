#!/usr/bin/env bash
# An Executor's own guards (ADR-0075, ADR-0076): run first in every Executor the Conductor starts,
# before anything acts. They don't ask whether the step is wise, which is the Conductor's call;
# they refuse the steps whose breach does harm rather than waste a run, independently of
# `decide`, so a wrong decision can't build an unapproved Ticket or retry without end:
#
# - the dispatch budget: at most BUDGET_ITEM runs named for this Work item, and BUDGET_ALL
#   Executor runs in all, started in the last 24 hours (budget.sh), this run included;
# - a build: the Owner's `ready`, nothing edited since, nothing blocking it, and the dispatcher's
#   own check (`dispatch.sh --verify`), and at most two builds;
# - on a pull request: it's open, not `needs-human` (nor its Ticket), still at the commit the
#   Conductor decided on, and for a CI fix, Rework or conflict, under the two Attempts that
#   `attempt.sh next` counts from the factory's own comments;
# - a batch merger's step (ADR-0082): not `needs-human`. batch-merge.sh reads every gate of its
#   step itself, on the head it was started for.
#
# A head that moved, or a Work item already `needs-human`, is a race, not a fault: it prints why
# and leaves `ok` unset, and the Executor does nothing. Anything else refused is the Conductor
# asking for what the guards forbid: it labels the Work item `needs-human` with the reason and
# exits 1, so the run fails and the Owner is emailed.
#
# Usage: executor-guard.sh <kind> <item> <sha> <attempt>, the Conductor's dispatch inputs.
# Writes `ok=true` and the run's facts (pr, branch, sha, attempt, main) to GITHUB_OUTPUT.
# Environment: GITHUB_REPOSITORY; GH, ATTEMPT_SH, DISPATCH_SH and NOW for tests.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
GH=${GH:-gh}
ATTEMPT_SH=${ATTEMPT_SH:-$here/attempt.sh}
DISPATCH_SH=${DISPATCH_SH:-$here/dispatch.sh}
repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}
# shellcheck source=.github/factory/budget.sh
. "$here/budget.sh"

kind=${1:-} item=${2:-} sha=${3:-} attempt=${4:-}

output() { [ -z "${GITHUB_OUTPUT:-}" ] || echo "$1" >>"$GITHUB_OUTPUT"; }

# Hands the Work item to the Owner and fails the run.
refuse() {
  echo "::error::Refused $kind #$item: $1"
  "$GH" issue edit "$item" -R "$repo" --add-label needs-human >/dev/null || true
  "$GH" issue comment "$item" -R "$repo" --body "The factory's guards refused to start the $kind Executor: $1. Over to you; remove \`needs-human\` to hand it back. ADR-0075." >/dev/null || true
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

# The budget: runs started by workflow_dispatch in the last 24 hours, named `<kind> #<item> <sha7>`
# (tools/conductor/run-name.ts). Only a collaborator can start one, so a name can't be forged by a
# pull request's title, which its CI runs carry.
since=$(date -u -d "@$((${NOW:-$(date +%s)} - 86400))" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null ||
  date -u -r "$((${NOW:-$(date +%s)} - 86400))" +%Y-%m-%dT%H:%M:%SZ)
names=$("$GH" api "repos/$repo/actions/runs?event=workflow_dispatch&created=%3E%3D$since&per_page=100" \
  --paginate --jq '.workflow_runs[].display_title') || refuse "GitHub couldn't list the recent runs, so the dispatch budget can't be checked"
pattern='^(build|ci-fix|review|rework|conflict|mention|batch-open|batch-merge|batch-update|batch-pr) #[1-9][0-9]* ([0-9a-f]{7}|-)$'
all=$(grep -cE "$pattern" <<<"$names" || true)
mine=$(grep -E "$pattern" <<<"$names" | grep -cE "^[a-z-]+ #$item " || true)
[ "$mine" -le "$BUDGET_ITEM" ] || refuse "it has had $mine Executor runs in 24 hours, past the dispatch budget of $BUDGET_ITEM (ADR-0076)"
[ "$all" -le "$BUDGET_ALL" ] || refuse "the factory has started $all Executor runs in 24 hours, past the dispatch budget of $BUDGET_ALL (ADR-0076)"

labels_of() { "$GH" issue view "$1" -R "$repo" --json labels --jq '[.labels[].name] | join(" ")'; }

# The batch merger's steps: it reads its gates itself (batch-merge.sh).
case "$kind" in
  batch-*)
    [ -z "$attempt" ] || refuse "a $kind Executor isn't an Attempt"
    case " $(labels_of "$item") " in *" needs-human "*) skip "it's waiting for the Owner (\`needs-human\`)" ;; esac
    output ok=true
    output "sha=$sha"
    echo "Verified $kind #$item${sha:+ at ${sha:0:7}}."
    exit 0
    ;;
esac

if [ "$kind" = build ]; then
  [ "${attempt:-1}" -le 2 ] 2>/dev/null || refuse "a Ticket gets two builds, and this would be build $attempt (ADR-0075)"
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
    pr=$("$GH" api "repos/$repo/pulls?state=open&per_page=100" --paginate \
      --jq ".[] | select(.head.repo.full_name == \"$repo\" and (.head.ref | startswith(\"claude/issue-$item-\"))) | .number" |
      sort -n | tail -1) || refuse "GitHub couldn't list the open pull requests"
  fi
  [ -n "$pr" ] || refuse "no open pull request closes it, and none is on a \`claude/issue-$item-\` branch"
fi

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
