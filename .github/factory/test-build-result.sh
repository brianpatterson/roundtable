#!/usr/bin/env bash
# shellcheck disable=SC2016 # backticks are Markdown
# Checks what the build job's "Check the result" step (factory.yml) does with what its agent left,
# by running the step itself against a stand-in gh: a branch that was named but never pushed is
# built again once, then handed over saying so (retro #909), what can't be checked still goes to the
# owner, and every comment lists the uncommitted files. Run from anywhere: .github/factory/test-build-result.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

awk '/^      - name: / { on = ($0 == "      - name: Check the result"); body = 0 }
  on && body { sub(/^          /, ""); print }
  on && /^        run: \|$/ { body = 1 }' "$here/../workflows/factory.yml" >"$work/step.sh"
[ -s "$work/step.sh" ] || fail "found no \"Check the result\" step in factory.yml"

temp=$work/temp
mkdir -p "$temp" "$work/bin"
cp "$here"/{protected-changes,classify-head,hand-over,guard-secrets,guard-report-text,requeue}.sh "$temp/"
# Issue 5's branches: `pushed` is clean, `rules` changes CLAUDE.md, `gone` isn't there but had a
# pull request, `unknown` can't be compared, and any other was never pushed.
fake_gh "$work/bin/gh" <<'ROUTES'
  "api repos/o/r/compare/main...claude/issue-5-pushed") echo '{"ahead_by":1,"files":[{"filename":"docs/a.md"}]}' ;;
  "api repos/o/r/compare/main...claude/issue-5-rules") echo '{"ahead_by":1,"files":[{"filename":"CLAUDE.md"}]}' ;;
  "api repos/o/r/compare/main...feat/other") echo '{"ahead_by":1,"files":[]}' ;;
  "api repos/o/r/compare/"*) refuse ;;
  "api repos/o/r/branches/claude/issue-5-unknown") echo '{"name":"claude/issue-5-unknown"}' ;;
  "api repos/o/r/branches/"*) echo '{"message":"Branch not found","status":"404"}'; exit 1 ;;
  "pr list --head claude/issue-5-gone "*"--jq length" | "pr list --head claude/issue-5-pushed "*"--jq length") echo 1 ;;
  "pr list --head claude/issue-5-pushed "*) echo 7 ;;
  "pr list "*"--jq length") echo 0 ;;
ROUTES

check() { # check <outcome> <branch> <attempt> [<heads>]: sets calls and code
  : >"$work/calls"
  : >"$work/out"
  code=0
  PATH="$work/bin:$PATH" GH=gh RUNNER_TEMP=$temp GITHUB_OUTPUT=$work/out GITHUB_REPOSITORY=o/r GITHUB_REPOSITORY_OWNER=o \
    GITHUB_SERVER_URL=https://github.com GITHUB_RUN_ID=1 ISSUE=5 BASE=main START='' OTHERS='' REASON='' \
    REPORT="${REPORT:-}" DESCRIPTION=/dev/null UNCOMMITTED='1 file left' ATTEMPT=$3 HEADS="${4-$2}" \
    RESULT="$(jq -n --arg o "$1" --arg b "$2" '{outcome: $o, branch: $b, summary: "What I did."}')" \
    bash -e "$work/step.sh" >/dev/null 2>&1 || code=$?
  calls=$(cat "$work/calls")
}
lacks() { case "$2" in *"$3"*) fail "$1: [$3] in [$2]" ;; esac; }
never='the implementer returned `built` naming `claude/issue-5-x`, but never pushed it'

for attempt in '' 1; do
  check built claude/issue-5-x "$attempt"
  expect "built but never pushed, first build ('$attempt'): not an error" 0 "$code"
  expect_in "it says so" "$calls" "$never"
  expect_in "and that it's built again" "$calls" "builds it again"
  expect_in "and lists what was left" "$calls" "1 file left"
  lacks "its labels stay, for the Conductor" "$calls" "issue edit"
done
check built claude/issue-5-x 2
expect_in "the second goes to the owner" "$calls" "--add-label needs-human"
expect_in "no longer building, so handing it back starts the count again" "$calls" "--remove-label building"
expect_in "saying it was never pushed" "$calls" "@o, $never"
expect_in "with what was left" "$calls" "1 file left"
lacks "not that GitHub couldn't compare" "$calls" "couldn't compare"

check requeue claude/issue-5-x ''
expect_in "stopped before pushing (#875): the agent's reason" "$calls" "What I did."
expect_in "as needs-info" "$calls" "--add-label needs-info"
lacks "not a hand-over" "$calls" "needs-human"
check needs-info '' 1 ''
expect_in "no branch at all: needs-info" "$calls" "--add-label needs-info"

REPORT=true check built claude/issue-5-x 1
lacks "on a user report the agent's name for it isn't quoted" "$calls" "claude/issue-5-x"
check built 'claude/issue-5-[x](http://e)' 1 ''
lacks "nor one that isn't plainly a branch's" "$calls" "http://e"

check built claude/issue-5-unknown 1
expect "a branch GitHub can't compare fails the run" 1 "$code"
expect_in "and is still handed over" "$calls" "couldn't compare"
expect_in "with what was left" "$calls" "1 file left"
check built claude/issue-5-rules 1
expect_in "a change to the factory's rules is handed over" "$calls" "may not touch"
expect_in "with what was left" "$calls" "1 file left"
check built claude/issue-5-gone 1
expect_in "a pull request whose branch is gone is handed over" "$calls" "a branch that's gone"
check built claude/issue-5-pushed 1 'claude/issue-5-pushed feat/other'
expect_in "a pushed branch of another name is handed over" "$calls" "isn't one of this ticket's branches"
check built claude/issue-5-x 1 'claude/issue-5-pushed claude/issue-5-x'
expect_in "another branch of the ticket was pushed: needs-info, not a rebuild" "$calls" "--add-label needs-info"

check built claude/issue-5-pushed 1
expect "a pushed branch passes" 0 "$code"
expect_in "and its pull request is reported" "$calls" "Pull request #7"
expect "and passed on" "branch=claude/issue-5-pushed" "$(cat "$work/out")"

finish "The build's result is checked, built again or handed over as it should be"
