#!/usr/bin/env bash
# The factory's sweeper (ADR-0040): every open factory pull request (labeled `factory` or
# `autofix`) is either moving or labeled `needs-human`, never stuck in silence. Each workflow reacts
# to one event (CI failed, CI passed, the reviewer asked for changes), so a run that ends any other
# way, or a workflow that never starts, leaves a pull request waiting with nobody told. This looks
# at each one's state and either waits, reruns a cancelled CI once, starts the conflict resolver
# (ADR-0058), or hands it to a human.
#
#   sweep-prs.sh            sweep every open factory pull request (needs GH_TOKEN, GITHUB_REPOSITORY)
#   sweep-prs.sh --decide   read one state as JSON on stdin, print the decision (for the tests)
#   sweep-prs.sh --one PR   check one pull request (JSON from the list below); the sweep runs each
#                           in its own process, so one that fails doesn't stop the rest
#
# DRY_RUN=true prints what it would do and changes nothing. GH overrides the gh binary (tests).
set -euo pipefail

GH=${GH:-gh}
# shellcheck source=.github/factory/hand-over.sh
. "$(dirname "$0")/hand-over.sh"

# The decision, from a state the main loop gathers (ages in minutes):
#   {factory, reviewed, mergeable, head_age, ci: null | {status, conclusion, attempt, age}, review: null | {verdict, age}}
# `reviewed` is false for Dependabot's own bumps (labeled `autofix`), which the reviewer skips by
# design (ADR-0033): green and unreviewed is the owner's turn there, not a stall.
# `factory` is false for a pull request only labeled `autofix`: it gets no rework (ADR-0037), so a
# `changes` verdict there is the owner's turn, like `ready`, and no conflict resolver (ADR-0058).
# A factory pull request's conflict goes to the resolver, which every merge to main starts anyway;
# this catches one that run missed. The resolver counts its attempts and hands over to a human.
# Dependabot rebases its own bump when it conflicts, but stops once anyone else pushes to it
# (#349), so that conflict is left to Dependabot.
# Prints {action: wait | ok | rerun | resolve | human, reason}.
# shellcheck disable=SC2016 # jq's own $variables
decide='
  def out($a; $r): {action: $a, reason: $r};
  if .mergeable == "CONFLICTING" then
    if .factory == true then out("resolve"; "it conflicts with main, which the conflict resolver hasn'"'"'t fixed")
    elif .reviewed == false then out("ok"; "Dependabot'"'"'s own bump, which Dependabot rebases itself when it conflicts: comment @dependabot rebase if it doesn'"'"'t, and push nothing to it")
    else out("human"; "it conflicts with main, so CI can'"'"'t run on it. Merge main into the branch and resolve the conflict") end
  elif .ci == null then
    if .head_age > 30 then out("human"; "no CI run started for its latest commit in \(.head_age) minutes")
    else out("wait"; "CI hasn'"'"'t started yet") end
  elif .ci.status != "completed" then
    if .ci.age > 90 then out("human"; "CI has been \(.ci.status) for \(.ci.age) minutes")
    else out("wait"; "CI is \(.ci.status)") end
  elif .ci.conclusion == "success" then
    if .review == null then
      if .reviewed == false then out("ok"; "Dependabot'"'"'s own bump, which the reviewer skips: the owner'"'"'s turn")
      elif .ci.age > 90 then out("human"; "CI passed \(.ci.age) minutes ago and the reviewer hasn'"'"'t reviewed this commit")
      else out("wait"; "waiting for the reviewer") end
    elif .review.verdict == "ready" then out("ok"; "reviewed and ready: the owner'"'"'s turn")
    elif .factory != true then out("ok"; "changes asked on a pull request the factory doesn'"'"'t rework: the owner'"'"'s turn")
    elif .review.age > 120 then out("human"; "the reviewer asked for changes \(.review.age) minutes ago and no rework was pushed")
    else out("wait"; "waiting for the rework") end
  elif .ci.conclusion == "failure" then
    if .ci.age > 120 then out("human"; "CI failed \(.ci.age) minutes ago and the CI fixer hasn'"'"'t pushed a fix")
    else out("wait"; "the CI fixer'"'"'s turn") end
  elif .ci.attempt < 2 then
    out("rerun"; "CI ended `\(.ci.conclusion)` (a job timing out ends this way), which no factory workflow acts on")
  else
    out("human"; "CI ended `\(.ci.conclusion)` again after a rerun")
  end'

if [ "${1:-}" = --decide ]; then
  jq -c "$decide"
  exit 0
fi

: "${GITHUB_REPOSITORY:?}"
repo=$GITHUB_REPOSITORY
now=$(date -u +%s)
minutes_since() { echo $(((now - $(jq -rn --arg t "$1" '$t | fromdateiso8601')) / 60)); }

# shellcheck disable=SC2016 # backticks are Markdown
handback='To hand it back to the factory, fix what blocks it and remove `needs-human`. ADR-0040.'

if [ "${1:-}" = --one ]; then
  pr=$2
  number=$(jq -r .number <<<"$pr")
  sha=$(jq -r .sha <<<"$pr")
  committed=$("$GH" api "repos/$repo/commits/$sha" --jq .commit.committer.date)

  # The reviewer skips a pull request whose commits are all Dependabot's, with this same test
  # (review.yml); once anyone else pushes to one, it's reviewed like any other.
  reviewed=true
  if [ "$(jq -r .dependabot <<<"$pr")" = true ]; then
    reviewed=$("$GH" pr view "$number" -R "$repo" --json commits \
      --jq 'any(.commits[]; any(.authors[]; (.login // "") | test("dependabot") | not))')
  fi

  ci=$("$GH" run list -R "$repo" --workflow ci.yml --commit "$sha" --event pull_request --limit 1 \
    --json databaseId,status,conclusion,attempt,startedAt,updatedAt --jq '.[0] // empty')
  ci_state=null
  if [ -n "$ci" ]; then
    # Minutes since it finished, or, while it runs, since this attempt started (a rerun keeps the
    # first attempt's creation time).
    since=$(jq -r 'if .status == "completed" then .updatedAt else .startedAt end' <<<"$ci")
    ci_state=$(jq -c --argjson age "$(minutes_since "$since")" \
      '{status, conclusion, attempt, age: $age}' <<<"$ci")
  fi

  # The reviewer's one comment, the first the workflow opened with the marker (post-review.sh edits
  # that one, and the mergers read it, merge-gates.sh), names the commit it reviewed (review.yml).
  review=$("$GH" api "repos/$repo/issues/$number/comments" --paginate \
    --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"<!-- factory-review -->\")))
          | {verdict: (if (.body | startswith(\"<!-- factory-review -->\\n### Factory review: ✅ Ready for you\")) then \"ready\" else \"changes\" end), updated: .updated_at, sha: (.body | contains(\"$sha\"))}" |
    jq -sc 'first // empty | select(.sha) | del(.sha)')
  review_state=null
  if [ -n "$review" ]; then
    review_state=$(jq -c --argjson age "$(minutes_since "$(jq -r .updated <<<"$review")")" \
      '{verdict, age: $age}' <<<"$review")
  fi

  state=$(jq -nc --argjson pr "$pr" --argjson ci "$ci_state" --argjson review "$review_state" \
    --argjson reviewed "$reviewed" \
    --argjson head_age "$(minutes_since "$committed")" \
    '{factory: $pr.factory, reviewed: $reviewed, mergeable: $pr.mergeable, head_age: $head_age, ci: $ci, review: $review}')
  decision=$(jq -c "$decide" <<<"$state")
  action=$(jq -r .action <<<"$decision")
  reason=$(jq -r .reason <<<"$decision")
  echo "#$number ${sha:0:7}: $action ($reason)"

  [ "${DRY_RUN:-}" = true ] && exit 0
  case "$action" in
    rerun)
      run=$(jq -r .databaseId <<<"$ci")
      "$GH" run rerun "$run" -R "$repo"
      "$GH" pr comment "$number" -R "$repo" --body "The sweeper reran CI once: $reason. If it ends the same way again, this goes to a human. ADR-0040."
      ;;
    resolve)
      # GitHub keeps one pending job per concurrency group and cancels the one before: a resolver
      # queued behind a running one could replace a pending fix or rework on the same branch.
      # Whatever is already queued or running will reach this pull request, or the next sweep will.
      active=$("$GH" run list -R "$repo" --workflow resolve-conflicts.yml --limit 20 --json status \
        --jq '[.[] | select(.status != "completed")] | length')
      if [ "${active:-0}" -gt 0 ]; then
        echo "#$number: the conflict resolver is already queued or running; the next sweep checks again."
      else
        "$GH" workflow run resolve-conflicts.yml -R "$repo" --ref main -f pr="$number"
      fi
      ;;
    human)
      hand_over_to_owner "$number" "the factory is stuck on this pull request: $reason. Over to you. $handback"
      # The pull request page then shows the factory done with this commit (ADR-0063).
      SHA=$sha GH=$GH "$(dirname "$0")/factory-status.sh" success "Done: over to you, the factory is stuck (needs-human): $reason"
      ;;
  esac
  exit 0
fi

prs=$("$GH" pr list -R "$repo" --state open --limit 100 \
  --json number,labels,mergeable,headRefOid,author \
  --jq '[.[]
         | select([.labels[].name] | (index("factory") or index("autofix")) and (index("needs-human") | not))
         | {number, mergeable, sha: .headRefOid, factory: ([.labels[].name] | index("factory") != null),
            dependabot: (.author.login | test("dependabot"))}]')

failed=0
while read -r pr; do
  "$0" --one "$pr" || {
    echo "::warning::Couldn't sweep #$(jq -r .number <<<"$pr"); carrying on with the rest."
    failed=$((failed + 1))
  }
done < <(jq -c '.[]' <<<"$prs")
[ "$failed" -eq 0 ]
