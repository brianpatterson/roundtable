#!/usr/bin/env bash
# shellcheck disable=SC2015 # `check && pass || fail`: fail runs when either half fails, as a test wants
# Checks protected-changes.sh, which every agent job runs on what its agent pushed (ADR-0029): which
# files count, and that it exits 2 whenever GitHub couldn't say, and 3 only when GitHub has no such
# branch (retro #909). Run from anywhere: .github/factory/test-protected-changes.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

fake_gh "$work/gh-compare" <<'ROUTES'
  "api repos/o/r/compare/a...b" | "api repos/o/r/compare/a...x/y%23z%25") answer compare.json ;;
  "api repos/o/r/branches/b" | "api repos/o/r/branches/x/y%23z%25")
    [ -f "$GH_FIXTURES/branch.json" ] || refuse
    cat "$GH_FIXTURES/branch.json"
    if grep -q '"status"' "$GH_FIXTURES/branch.json"; then exit 1; fi
    ;;
ROUTES
protected() { # protected <compare JSON, or "fails"> [<head>]: sets code and out
  if [ "$1" = fails ]; then rm -f "$work/compare.json"; else echo "$1" >"$work/compare.json"; fi
  code=0
  out=$(GH=$work/gh-compare GITHUB_REPOSITORY=o/r "$here/protected-changes.sh" a "${2:-b}" 2>/dev/null) || code=$?
}
protected '{"files":[{"filename":"docs/a.md"},{"filename":"apps/web/x.ts"}]}'
[ "$code" = 0 ] && [ -z "$out" ] || fail "no protected file: exit 0, nothing printed ($code: $out)"
protected '{"files":[]}'
[ "$code" = 0 ] || fail "no changes at all: exit 0 ($code)"
protected '{"files":[{"filename":"docs/a.md"},{"filename":".github/workflows/ci.yml"},{"filename":"CLAUDE.md"},{"filename":".claude/settings.json"}]}'
[ "$code" = 1 ] && [ "$out" = $'.github/workflows/ci.yml\nCLAUDE.md\n.claude/settings.json' ] ||
  fail "protected files: exit 1, each printed ($code: $out)"
protected '{"files":[{"filename":"docs/CLAUDE.md"},{"filename":"apps/.github/x"}]}'
[ "$code" = 0 ] || fail "only paths at the root count ($code)"
protected '{"files":[{"filename":"docs/ci.yml","previous_filename":".github/workflows/ci.yml","status":"renamed"}]}'
[ "$code" = 1 ] && [ "$out" = .github/workflows/ci.yml ] || fail "a file moved out of .github/ counts by its old name ($code: $out)"
protected '{"files":[{"filename":".claude/x.json","previous_filename":"docs/x.json","status":"renamed"}]}'
[ "$code" = 1 ] && [ "$out" = .claude/x.json ] || fail "a file moved into .claude/ counts by its new name ($code: $out)"
protected '{"files":[{"filename":"docs/b.md","previous_filename":"docs/a.md","status":"renamed"}]}'
[ "$code" = 0 ] || fail "a rename outside the protected paths passes ($code)"
protected fails
[ "$code" = 2 ] || fail "a failed compare: exit 2, never a pass ($code)"
protected '{"message":"Not Found"}'
[ "$code" = 2 ] || fail "an answer without files: exit 2 ($code)"
protected "$(jq -n '{files: [range(300) | {filename: "f\(.)"}]}')"
[ "$code" = 2 ] || fail "300 files, the compare's limit: exit 2, since more may be unlisted ($code)"

# A failed compare of a branch GitHub doesn't have: nothing is published under that name.
missing='{"message":"Branch not found","status":"404"}'
echo "$missing" >"$work/branch.json"
protected fails
[ "$code" = 3 ] && [ -z "$out" ] || fail "GitHub has no such head: exit 3 ($code: $out)"
protected fails 'x/y#z%'
[ "$code" = 3 ] || fail "a # or % in the name is asked about as it is ($code)"
protected '{"files":[{"filename":"CLAUDE.md"}]}' 'x/y#z%'
[ "$code" = 1 ] || fail "in the compare too ($code)"
echo '{"name":"b"}' >"$work/branch.json"
protected fails
[ "$code" = 2 ] || fail "the head is there, so the compare failed for another reason: exit 2 ($code)"
echo '{"message":"Server Error","status":"500"}' >"$work/branch.json"
protected fails
[ "$code" = 2 ] || fail "GitHub can't say whether the head is there: exit 2 ($code)"
echo '{"message":"Not Found","status":"404"}' >"$work/branch.json"
protected fails
[ "$code" = 2 ] || fail "a 404 for the repository, not the branch: exit 2 ($code)"

finish "protected-changes.sh tells none, some, unknown and never pushed apart"
