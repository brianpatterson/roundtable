#!/usr/bin/env bash
# Checks how classify-head.sh sorts the branches the build job found (ADR-0047, ADR-0080): the
# ticket's own, the other lane's (checked against the base it was built on), and foreign, which
# goes to the owner. Run from anywhere: .github/factory/test-classify-head.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

# A stand-in batch-merge.sh: `base <n>` prints base-<n> from $work, or fails without one.
cat >"$work/batch-merge" <<STUB
#!/usr/bin/env bash
cat "$work/base-\$2" 2>/dev/null
STUB
chmod +x "$work/batch-merge"
classify() { BATCH_MERGE=$work/batch-merge "$here/classify-head.sh" "$@"; }

echo main >"$work/base-492"
expect "this ticket's branch, against this run's base" "own batch/483" \
  "$(classify 486 claude/issue-486-new-persona batch/483 492)"
expect "the other lane's branch, against the base it was built on" "other main" \
  "$(classify 486 claude/issue-492-mutation-test batch/483 492)"
echo batch/483 >"$work/base-486"
expect "and the other way round" "other batch/483" \
  "$(classify 492 claude/issue-486-new-persona main 486)"
rm "$work/base-492"
expect "the other lane's base unreadable: this run's" "other batch/483" \
  "$(classify 486 claude/issue-492-mutation-test batch/483 492)"

expect "another ticket's branch, not building in the other lane: foreign" foreign \
  "$(classify 486 claude/issue-490-other main 492)"
expect "no other lane building: foreign" foreign "$(classify 486 claude/issue-492-mutation-test main)"
expect "a longer number isn't the other lane's ticket" foreign "$(classify 486 claude/issue-4920-x main 492)"
expect "nor a shorter one" foreign "$(classify 486 claude/issue-49-x main 492)"
expect "nor is this ticket's number inside another's" foreign "$(classify 48 claude/issue-486-x main 492)"
expect "a branch outside claude/: foreign" foreign "$(classify 486 feature/492-x main 492)"
expect "a branch named only for the ticket, without its dash: foreign" foreign "$(classify 486 claude/issue-492 main 492)"
expect "a list entry that isn't a number matches nothing" foreign "$(classify 486 claude/issue-x-y main 'x')"

finish "Branches are sorted into own, the other lane's and foreign"
