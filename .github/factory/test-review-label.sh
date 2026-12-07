#!/usr/bin/env bash
# Checks which pull request the Owner's `review` label, relayed, asks the reviewer for (ADR-0117),
# against a stand-in gh. Run from anywhere: .github/factory/test-review-label.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "pr view 7 "*) answer pr.json ;;
  "api --paginate repos/owner/repo/issues/7/events"*) answer events.json ;;
ROUTES

run() { # run <title> <branch>; sets out (what it printed) and why (what it said on stderr)
  out=$(GH="$work/gh" GITHUB_REPOSITORY=owner/repo GITHUB_REPOSITORY_OWNER=owner \
    "$here/review-label.sh" "$1" "$2" 2>"$work/why") || fail "review-label.sh failed: $(cat "$work/why")"
  why=$(cat "$work/why")
}

pr() { # pr <state> <head branch> <label>…
  local state=$1 head=$2
  shift 2
  jq -n --arg state "$state" --arg head "$head" --args \
    '{state: $state, headRefName: $head, labels: [$ARGS.positional[] | {name: .}]}' "$@" >"$work/pr.json"
}

event() { # event <minute> <labeled|unlabeled> <label> <actor>
  printf '{"event":"%s","label":{"name":"%s"},"actor":{"login":"%s"},"created_at":"2026-12-07T10:%02d:00Z"}' "$2" "$3" "$4" "$1"
}

pages() { # pages '<event>,<event>' '<event>' …: one JSON array per page, as --paginate reads them
  : >"$work/events.json"
  local page
  for page in "$@"; do echo "[$page]" >>"$work/events.json"; done
}

pr OPEN feature review
pages "$(event 1 labeled review owner)"
run '#7 labeled review' feature
expect "the Owner's label on an open pull request on the relay's branch is a review" 7 "$out"

run '#7 labeled bug' feature
expect "another label isn't" '' "$out"
expect_in 'and says so' "$why" 'Not a review label'
run '#7 labeled review and more' feature
expect "a title with more after the label isn't" '' "$out"

run '#7 labeled review' other
expect "a relay run from another branch than the pull request's isn't" '' "$out"
expect_in 'and says so' "$why" "isn't open on other"

pr CLOSED feature review
run '#7 labeled review' feature
expect "a closed pull request isn't" '' "$out"

pr OPEN feature bug
run '#7 labeled review' feature
expect "one whose review label is gone isn't" '' "$out"

pr OPEN feature review
pages "$(event 1 labeled review stranger)"
run '#7 labeled review' feature
expect "someone else's label isn't" '' "$out"
expect_in 'and says whose' "$why" "stranger's, not the Owner's"

pages "$(event 1 labeled review owner),$(event 2 unlabeled review stranger),$(event 3 labeled review stranger)"
run '#7 labeled review' feature
expect "the Owner's label that someone else took off and put back isn't the Owner's" '' "$out"

pages "$(event 1 labeled review stranger),$(event 2 labeled bug owner)" "$(event 3 labeled review owner)"
run '#7 labeled review' feature
expect "the Owner's label on the second page of events, after someone else's, is" 7 "$out"

pages "$(event 3 labeled review stranger)" "$(event 1 labeled review owner)"
run '#7 labeled review' feature
expect "the latest label counts, whatever order the pages come back in" '' "$out"

pages ''
run '#7 labeled review' feature
expect "no label event at all isn't" '' "$out"
expect_in 'and says so' "$why" "nobody's"

finish "review-label.sh asks for a review only on the Owner's own review label."
