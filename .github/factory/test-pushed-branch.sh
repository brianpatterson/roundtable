#!/usr/bin/env bash
# Checks that pushed-branch.sh drops the branch an agent names only when GitHub shows it was never
# pushed (#875, #897), and keeps it whenever GitHub couldn't say, so the build job's check hands it
# to the owner (ADR-0047). Run from anywhere: .github/factory/test-pushed-branch.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh <<'ROUTES'
  "api repos/o/r/git/matching-refs/heads/claude/issue-5-x") answer refs.json ;;
  "api repos/o/r/git/matching-refs/heads/claude/issue-5-x%23y%25") answer refs.json ;;
ROUTES
pushed() { # pushed <refs JSON, or "fails"> <branch>
  if [ "$1" = fails ]; then rm -f "$work/refs.json"; else echo "$1" >"$work/refs.json"; fi
  GH=$work/gh GITHUB_REPOSITORY=o/r "$here/pushed-branch.sh" "$2" 2>/dev/null
}

expect "a pushed branch is kept" claude/issue-5-x \
  "$(pushed '[{"ref":"refs/heads/claude/issue-5-x"},{"ref":"refs/heads/claude/issue-5-xy"}]' claude/issue-5-x)"
expect "one GitHub doesn't have is dropped" "" "$(pushed '[]' claude/issue-5-x)"
expect "also when another's name starts with it" "" \
  "$(pushed '[{"ref":"refs/heads/claude/issue-5-xy"}]' claude/issue-5-x)"
expect "a failed call keeps it" claude/issue-5-x "$(pushed fails claude/issue-5-x)"
expect "an answer that isn't a list keeps it" claude/issue-5-x \
  "$(pushed '{"message":"Not Found"}' claude/issue-5-x)"
expect "an empty answer keeps it" claude/issue-5-x "$(pushed '' claude/issue-5-x)"
expect "a list of anything else keeps it" claude/issue-5-x "$(pushed '[{}]' claude/issue-5-x)"
expect "a # or % in the name is asked about as it is" 'claude/issue-5-x#y%' \
  "$(pushed '[{"ref":"refs/heads/claude/issue-5-x#y%"}]' 'claude/issue-5-x#y%')"
expect "and dropped when it isn't there" "" "$(pushed '[]' 'claude/issue-5-x#y%')"
expect "no branch named: nothing" "" "$(pushed '[]' '')"
[ ! -e "$work/calls" ] || fail "asks GitHub nothing else: $(cat "$work/calls")"

finish "A branch the agent names is dropped only when GitHub shows it was never pushed"
