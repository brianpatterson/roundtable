#!/usr/bin/env bash
# Checks the Owner's wiring of the Conductor (ADR-0075, ADR-0077) against the Conductor itself, so
# the two can't drift apart: every workflow act.ts starts an Executor through takes its five inputs
# and names its run from `name` (gather finds queued and running Executors by those names), runs
# the Executor's guards and wakes the Conductor when it ends; the dispatch budget the guards enforce
# is the one policy.ts stops asking at; and the one switch turns the Conductor on and today's
# deciding paths off. Run from anywhere: .github/factory/test-conductor-wiring.sh
# shellcheck source=.github/factory/testlib.sh
. "$(dirname "$0")/testlib.sh"

root="$here/../.."
workflows="$root/.github/workflows"
conductor="$root/tools/conductor"

# act.ts's WORKFLOWS table: the workflow each kind of Executor is started through.
table=$(sed -n '/^export const WORKFLOWS/,/^};/p' "$conductor/act.ts" | grep -oE "[a-z-]+\.yml" | sort -u)
[ "$(wc -l <<<"$table" | tr -d ' ')" -ge 4 ] || fail "read $(wc -l <<<"$table") workflows from act.ts's WORKFLOWS: has its shape changed?"

# The inputs act sends (act.ts's `inputs` object in actionWrites).
sent=$(sed -n '/const inputs = {/,/};/p' "$conductor/act.ts" | grep -oE '^ +[a-z]+:' | tr -d ' :' | sort)
expect "act sends item, kind, sha, attempt and name" "$(printf '%s\n' attempt item kind name sha)" "$sent"

for file in $table; do
  path="$workflows/$file"
  [ -f "$path" ] || { fail "act.ts starts Executors through $file, which doesn't exist"; continue; }
  dispatch=$(sed -n '/^  workflow_dispatch:/,/^[a-z]/p' "$path")
  for input in $sent; do
    grep -qE "^      $input:$" <<<"$dispatch" || fail "$file doesn't take the \`$input\` input act sends (GitHub refuses a dispatch with one it doesn't declare)"
  done
  grep -qx 'run-name: ${{ inputs.name }}' "$path" || fail "$file doesn't name its run from inputs.name, so the Conductor can't see it running"
  grep -q '\.github/factory/executor-guard\.sh "\$KIND" "\$ITEM" "\$SHA" "\$ATTEMPT"' "$path" || fail "$file doesn't run the Executor's guards"
  grep -q 'gh workflow run conductor.yml' "$path" || fail "$file doesn't wake the Conductor when it ends"
done

# The budget: budget.sh against policy.ts's `budget`.
# shellcheck source=.github/factory/budget.sh
. "$here/budget.sh"
policy=$(grep -oE 'budget: \{ item: [0-9]+, all: [0-9]+ \}' "$conductor/policy.ts")
expect "the guards' budget is policy.ts's" "budget: { item: $BUDGET_ITEM, all: $BUDGET_ALL }" "$policy"

# The switch: the Conductor runs only when it's on.
grep -q "if: vars.FACTORY_CONDUCTOR == 'on'" "$workflows/conductor.yml" || fail "conductor.yml runs whatever FACTORY_CONDUCTOR says"
grep -q 'node tools/conductor/main.ts run$' "$workflows/conductor.yml" || fail "conductor.yml doesn't run the Conductor"

# ...and today's deciding paths only when it's off. Each is the job (or step) and the line that must
# hold the check, found from its own text.
# Read into a variable first: under pipefail, `grep -q` quitting early fails the `sed` it reads.
off() { # off <workflow> <a line of the job or step that must check the switch is off>
  local job
  job=$(sed -nE "/$2/,/^    runs-on:|^        run:|^        env:/p" "$workflows/$1")
  grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$job" || fail "$1: \`$2\` still decides while the Conductor is on"
}
off factory.yml '^  gate:'
off factory.yml '^  implement:'
off factory.yml '^  verify:'
off factory.yml '^  select-fix:'
off review.yml '^  select:'
off rework.yml '^  select:'
off resolve-conflicts.yml '^  select:'
step=$(grep -B4 'run: .github/factory/dispatch.sh$' "$workflows/dispatcher.yml")
grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$step" || fail "dispatcher.yml still dispatches while the Conductor is on"
step=$(grep -B4 'run: .github/factory/sweep-prs.sh$' "$workflows/sweeper.yml")
grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$step" || fail "sweeper.yml still sweeps while the Conductor is on"
step=$(grep -A3 'name: Wake the Conductor' "$workflows/sweeper.yml")
grep -q "vars.FACTORY_CONDUCTOR == 'on'" <<<"$step" || fail "the clock doesn't wake the Conductor through the sweeper"

# The Conductor sets the `factory` status while it's on (ADR-0077): each place an Executor sets it
# checks the switch itself, not only that its selector ran.
for file in review.yml rework.yml; do
  job=$(sed -n '/^  status:/,/^    runs-on:/p' "$workflows/$file")
  grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$job" || fail "$file's status job sets the factory status while the Conductor does"
done
step=$(grep -A1 'name: Mark the commit as under review' "$workflows/review.yml")
grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$step" || fail "review.yml marks the commit as under review while the Conductor sets the status"

# The Conductor's dispatches come from github-actions[bot], which the Claude action must admit.
for file in factory.yml review.yml rework.yml resolve-conflicts.yml; do
  while IFS= read -r line; do
    [[ "$line" == *github-actions\[bot\]* ]] || fail "$file: \`${line# *}\` doesn't admit the Conductor's dispatches"
  done < <(grep -E '^ +allowed_bots:' "$workflows/$file")
done

finish "The Conductor's wiring matches act.ts, policy.ts and the switch"
