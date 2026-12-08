#!/usr/bin/env bash
# Merges the factory's pull requests for nightly Mutation tickets that change only a module's test
# files, and perhaps add checked disable comments (ADR-0080, ADR-0083, ADR-0084), so the Owner doesn't have to. No agent, and it never checks out a pull request:
# every gate is read from GitHub. One that changes anything else gets one comment saying why, and
# stays the Owner's to merge, as before.
#
#   mutation-merge.sh        decide every open pull request claude[bot] opened against main
#   mutation-merge.sh <pr>   decide that one
#
# A pull request merges when all of these hold, else the first that doesn't is the reason:
#   - it's the factory's: claude[bot]'s, from claude/issue-<n>-… in this repository, against main,
#     not a draft, closing Ticket <n>; and Ticket <n> is open, in the nightly lane (the workflow's
#     own `ready` on a `mutation` ticket it opened), with nothing voiding that Approval
#     (`dispatch.sh --state`), and neither is labeled `needs-human`;
#   - scope: every file is added or modified, and is a module's test file (`$scope`), and no added
#     line skips a test, touches a Stryker comment or names Stryker's reports (`$forbidden`);
#     otherwise it's the Owner's. The one exception is the ticket's own file, when all it does is
#     add disable comments the disable check tests (`$disable`);
#   - it contains main's head; if not, main is merged in (update-branch) and the pull request waits
#     for CI and Review on the new head;
#   - every check run on the head completed and passed, CI's `check` and `mutation` among them, and
#     `mutation` succeeded (not skipped);
#   - CI's run on the head left Stryker's report on the ticket's file (`mutation-check`): the
#     `mutation` job succeeds even when Stryker doesn't, and uploads the report only when it ran.
#     Without one, it's the Owner's;
#   - if a removed line held a test or an assertion (`$removed`), CI's run on the head also left
#     `killed-set-kept` (its `killed-set` job, a check run the first condition waits for): every mutant the base's tests detect, the head's still do (ADR-0083).
#     Without it, it's the Owner's;
#   - the head's combined commit status is success (the `factory` status says it's the Owner's turn);
#   - the reviewer's latest comment (github-actions[bot]'s `factory-review`) opens with the ✅ Ready
#     heading post-review.sh writes, and names the head commit;
#   - if it adds disable comments, the head's latest `stryker-disables` status, set by the Review
#     workflow's disable check, is success: every disabled mutant survived the verifier's tests
#     (ADR-0084). A failure is the Owner's; none yet waits;
#   - GitHub says it's mergeable.
#
# It merges and updates branches with a Claude App token (claude-app-token.sh): a merge made with
# the job's own token would start neither CI nor Deploy on main. Everything else uses GH_TOKEN.
# Env: GITHUB_REPOSITORY; DRY_RUN=true prints what it would do and writes nothing; GH, DISPATCH_SH,
# CURL and EXCHANGE_URL override the tools (tests).
set -euo pipefail

GH=${GH:-gh}
here=$(cd "$(dirname "$0")" && pwd)
DISPATCH_SH=${DISPATCH_SH:-$here/dispatch.sh}
# shellcheck source=.github/factory/claude-app-token.sh
. "$here/claude-app-token.sh"
# shellcheck source=.github/factory/merge-gates.sh
. "$here/merge-gates.sh"
repo=${GITHUB_REPOSITORY:?}
marker='<!-- mutation-merge -->'
# The files a Mutation pull request may change without the Owner: a module's own test files. Not
# helpers, setup, configs, apps/api/test/ or e2e/, which every test (or CI) runs.
scope='^apps/(web|api)/src/.+\.test\.tsx?$'
# Added lines that skip or focus a test, or touch a Stryker comment (a disable is the Owner's) or
# Stryker's reports, which the killed-set check reads (a test that writes one could fake it).
forbidden='\.(skip|todo|only)\b|\b(skipIf|runIf)\b|Stryker|reports/mutation|mutation\.json|killed-set'
# Removed lines that held a test or an assertion: fine only if the killed-set check shows they
# detected nothing the remaining tests don't (ADR-0083).
removed='\b(it|test|describe)(\.each)?\(|\bexpect\('
# The only change a Mutation pull request may make to the ticket's file without the Owner: added
# disable comments naming their mutators (never `all`), which the disable check tests: a `next-line`
# one or a block `disable`, each with a reason, and a `restore`. This reads lines one at a time; the
# check decides whether each block `disable` has its `restore` (ADR-0084, ADR-0087). And blank lines.
disable='^\+\s*$|^\+\s*// Stryker (disable (next-line )?(?!(?i:all)\b)[A-Za-z]+(,(?!(?i:all)\b)[A-Za-z]+)*: \S|restore (?!(?i:all)\b)[A-Za-z]+(,(?!(?i:all)\b)[A-Za-z]+)*$)'

trap revoke_claude_app_token EXIT

# gh with the Claude App token, fetched once.
as_app() {
  if [ -z "${CLAUDE_APP_TOKEN:-}" ]; then
    claude_app_token || {
      echo "::error::Couldn't get a Claude App token."
      return 1
    }
  fi
  GH_TOKEN=$CLAUDE_APP_TOKEN "$GH" "$@"
}

say() { echo "#$1: $2"; }

# How many unexpired artifacts named $1 the workflow runs $2 (ids, one per line) left. Fails
# when a read does: the caller assigns the count first, so set -e stops the decision.
artifacts() {
  local name=$1 run n count=0
  for run in $2; do
    n=$("$GH" api "repos/$repo/actions/runs/$run/artifacts" \
      --jq "[.artifacts[] | select(.name == \"$name\" and (.expired | not))] | length") || return 1
    [[ $n =~ ^[0-9]+$ ]] || return 1
    count=$((count + n))
  done
  echo "$count"
}

# Tells the Owner, once per head commit, why the factory leaves this one to them, and marks the head
# with a `mutation-merge` status, which is how the Conductor and dispatch.sh tell a Mutation pull
# request that is theirs from one about to merge: only the first is Parked (ADR-0115).
to_owner() {
  local number=$1 sha=$2 reason=$3 seen marked
  say "$number" "the Owner's ($reason)"
  if [ "${DRY_RUN:-}" != true ]; then
    marked=$("$GH" api "repos/$repo/commits/$sha/statuses?per_page=100" \
      --jq '[.[] | select(.context == "mutation-merge" and .creator.login == "github-actions[bot]")] | length')
    [ "$marked" != 0 ] || "$GH" api -X POST "repos/$repo/statuses/$sha" -f state=success \
      -f context=mutation-merge -f description="Yours to merge: the factory won't merge it itself" >/dev/null
  fi
  seen=$("$GH" api --paginate "repos/$repo/issues/$number/comments?per_page=100" \
    --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\")) and (.body | contains(\"$sha\"))) | .id")
  [ -z "$seen" ] || return 0
  [ "${DRY_RUN:-}" != true ] || return 0
  "$GH" issue comment "$number" -R "$repo" --body "$marker
The factory won't merge this Mutation pull request itself: $reason. It's yours to merge, as before ([ADR-0080](../blob/main/docs/adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)).

<sub>Head $sha.</sub>" >/dev/null
}

decide() {
  local number=$1 pr sha branch ticket state labels files outside flagged removes behind checks failed status review mergeable runs reports kept title source disables verified

  pr=$("$GH" api "repos/$repo/pulls/$number")
  sha=$(jq -r .head.sha <<<"$pr")
  branch=$(jq -r .head.ref <<<"$pr")

  # Not the factory's Mutation pull request: say so and leave it.
  if ! jq -e --arg repo "$repo" '.state == "open" and .draft == false and .base.ref == "main"
      and .user.login == "claude[bot]" and .head.repo.full_name == $repo' <<<"$pr" >/dev/null ||
    ! [[ $branch =~ ^claude/issue-([0-9]+)- ]]; then
    say "$number" "skip (not an open factory pull request against main)"
    return 0
  fi
  ticket=${BASH_REMATCH[1]}
  if ! "$GH" pr view "$number" -R "$repo" --json closingIssuesReferences \
    --jq '[.closingIssuesReferences[].number]' | jq -e --argjson t "$ticket" 'index($t) != null' >/dev/null; then
    say "$number" "skip (it doesn't close #$ticket)"
    return 0
  fi
  state=$("$DISPATCH_SH" --state "$ticket")
  if ! jq -e '.open and .ready.approved == true and .ready.nightly == true
      and (.edited_after_ready | not) and .held == null' <<<"$state" >/dev/null; then
    say "$number" "skip (#$ticket isn't an open Mutation ticket in the nightly lane)"
    return 0
  fi
  labels=$(jq -c '[.labels[].name]' <<<"$pr")
  if jq -e 'index("needs-human") != null' <<<"$labels" >/dev/null; then
    say "$number" "skip (it's labeled needs-human)"
    return 0
  fi

  # Scope: a module's test files only, added or modified, nothing skipped, no Stryker comment.
  files=$("$GH" api --paginate "repos/$repo/pulls/$number/files?per_page=100" \
    --jq '.[] | {filename, status, patch}' | jq -sc .)
  # ...and the ticket's own file, when all it gains is disable comments: decided by the disable
  # check, once Review has run. Which file comes from the Ticket's title, as CI and Review read it.
  title=$("$GH" issue view "$ticket" -R "$repo" --json title --jq .title)
  source=
  # The same pattern as CI's `mutation-target` job and Review's `select` (test-mutation-merge.sh checks).
  if [[ "$title" =~ ^Mutation:\ test\ \`apps/(web|api)/(src/[A-Za-z0-9_./-]+\.tsx?)\`$ ]] && [[ "$title" != *..* ]]; then
    source=apps/${BASH_REMATCH[1]}/${BASH_REMATCH[2]}
  fi
  disables=$(jq -r --arg src "$source" --arg ok "$disable" '[.[] | select(.filename == $src and .status == "modified"
      and .patch != null and ([.patch | split("\n")[] | select(startswith("+"))] | length > 0)
      and ([.patch | split("\n")[] | select(startswith("-") or (startswith("+") and (test($ok) | not)))] | length == 0))]
      | length' <<<"$files")
  if [ "$disables" -gt 0 ]; then
    files=$(jq -c --arg src "$source" 'map(select(.filename != $src))' <<<"$files")
  fi
  # A `*.verify.test.*` file is the disable verifier's name (ADR-0084); one of the pull request's own
  # could stand in for its tests.
  outside=$(jq -r --arg scope "$scope" '[.[] | select((.status == "added" or .status == "modified")
      and (.filename | test($scope)) and (.filename | test("\\.verify\\.test\\.") | not) | not)
      | "`\(.filename)` (\(.status))"] | join(", ")' <<<"$files")
  if [ -n "$outside" ]; then
    to_owner "$number" "$sha" "it changes more than a module's test files: $outside"
    return 0
  fi
  flagged=$(jq -r --arg bad "$forbidden" '[.[] | select(.patch == null or
      ([.patch | split("\n")[] | select(startswith("+") and test($bad))] | length > 0)) | "`\(.filename)`"]
      | join(", ")' <<<"$files")
  if [ -n "$flagged" ]; then
    to_owner "$number" "$sha" "an added line skips or focuses a test, touches a Stryker comment or names Stryker's reports, or GitHub showed no diff, in $flagged"
    return 0
  fi
  # Removed tests or assertions: decided by the killed-set check, once CI has run.
  removes=$(jq -r --arg bad "$removed" '[.[] | select([.patch | split("\n")[]
      | select(startswith("-") and test($bad))] | length > 0) | "`\(.filename)`"] | join(", ")' <<<"$files")

  # Tested against what it merges into: a pull request behind main gets main merged in first.
  behind=$("$GH" api "repos/$repo/compare/main...$sha" --jq .behind_by)
  if [ "$behind" -gt 0 ]; then
    say "$number" "update (it's $behind commit(s) behind main: merging main in, then CI and Review run again)"
    [ "${DRY_RUN:-}" = true ] ||
      as_app api -X PUT "repos/$repo/pulls/$number/update-branch" -f expected_head_sha="$sha" >/dev/null
    return 0
  fi

  checks=$(check_runs "$sha")
  if ! jq -e 'any(.name == "check") and any(.name == "mutation") and all(.status == "completed")' \
    <<<"$checks" >/dev/null; then
    say "$number" "wait (checks are still running, or CI's check and mutation haven't run)"
    return 0
  fi
  failed=$(failed_checks "$checks")
  if [ -n "$failed" ]; then
    say "$number" "wait (a check failed: $failed)"
    return 0
  fi
  if ! jq -e 'any(.name == "mutation" and .conclusion == "success")' <<<"$checks" >/dev/null; then
    say "$number" "wait (CI's mutation check didn't succeed)"
    return 0
  fi
  # The report is uploaded only when Stryker wrote one (`if-no-files-found: ignore`), and
  # killed-set-kept only when the killed-set check passed.
  runs=$("$GH" api "repos/$repo/actions/runs?head_sha=$sha&event=pull_request&per_page=100" \
    --jq '.workflow_runs[] | select(.name == "CI") | .id')
  reports=$(artifacts mutation-check "$runs")
  kept=$(artifacts killed-set-kept "$runs")
  if [ "$reports" -eq 0 ]; then
    to_owner "$number" "$sha" "CI's Stryker run on the ticket's file left no report, so nothing checked its mutants"
    return 0
  fi
  if [ -n "$removes" ] && [ "$kept" -eq 0 ]; then
    to_owner "$number" "$sha" "a removed line held a test or an assertion, in $removes, and CI's killed-set check didn't show that the remaining tests still detect every mutant they detected"
    return 0
  fi
  # The disable check's verdict (review.yml): before the combined status, which its failure would
  # hold at `failure` for good. None yet means the check hasn't finished on this commit, unless the
  # review of it is already out: Review sets the status before it reviews, so then the check never
  # ran (a failed read in `select`, a relabelled run) and none will come.
  if [ "$disables" -gt 0 ]; then
    verified=$("$GH" api "repos/$repo/commits/$sha/statuses?per_page=100" \
      --jq '[.[] | select(.context == "stryker-disables" and .creator.login == "github-actions[bot]")][0].state // ""')
    if [ -z "$verified" ]; then
      ready=0
      reviewed_ready "$number" "$sha" || ready=$?
      [ "$ready" -le 1 ] || return 1
      if [ "$ready" -eq 0 ]; then
        to_owner "$number" "$sha" "it adds Stryker disable comments to \`$source\`, and the disable check didn't run on this commit, though its review did (ADR-0084)"
      else
        say "$number" "wait (the disable check hasn't finished on $sha)"
      fi
      return 0
    fi
    # A failed check is the review's to act on first (ADR-0121): a disabled mutant Stryker shows
    # killed is a blocking finding, and Rework takes it. Only a review that passes it anyway (the
    # check gave no verdict) leaves it to the Owner.
    if [ "$verified" != success ]; then
      ready=0
      reviewed_ready "$number" "$sha" || ready=$?
      [ "$ready" -le 1 ] || return 1
      if [ "$ready" -eq 0 ]; then
        to_owner "$number" "$sha" "it adds Stryker disable comments to \`$source\`, and the disable check didn't show every mutant they hide surviving the verifier's tests (ADR-0084)"
      else
        say "$number" "wait (the disable check failed on $sha: its review asks for changes, or hasn't finished)"
      fi
      return 0
    fi
  fi
  status=$("$GH" api "repos/$repo/commits/$sha/status" --jq .state)
  if [ "$status" != success ]; then
    say "$number" "wait (the head's commit status is $status)"
    return 0
  fi
  ready=0
  reviewed_ready "$number" "$sha" || ready=$?
  [ "$ready" -le 1 ] || return 1
  if [ "$ready" -ne 0 ]; then
    say "$number" "wait (the reviewer hasn't said ✅ Ready for $sha)"
    return 0
  fi
  mergeable=$(jq -r .mergeable <<<"$pr")
  if [ "$mergeable" != true ]; then
    say "$number" "wait (GitHub says mergeable: $mergeable)"
    return 0
  fi

  if [ "$disables" -gt 0 ]; then
    say "$number" "merge ($sha: tests and checked disable comments, CI and Review passed, up to date with main)"
  else
    say "$number" "merge ($sha: tests only, CI and Review passed, up to date with main)"
  fi
  [ "${DRY_RUN:-}" = true ] ||
    as_app pr merge "$number" -R "$repo" --squash --match-head-commit "$sha" >/dev/null
}

# One pull request: any read that fails stops its decision (set -e), and writes nothing more.
if [ -n "${1:-}" ]; then
  decide "$1"
  exit 0
fi

# Every one, each in its own process: inside `decide … ||`, bash would ignore set -e, and a failed
# read would pass for an empty answer.
failed=0
for number in $("$GH" pr list -R "$repo" --state open --base main --author app/claude --limit 100 \
  --json number --jq '.[].number'); do
  "$0" "$number" || {
    echo "::error::Couldn't decide #$number."
    failed=1
  }
done
exit "$failed"
