#!/usr/bin/env bash
# Checks the Owner's wiring of the Conductor (ADR-0075, ADR-0077) against the Conductor itself, so
# the two can't drift apart: every workflow act.ts starts an Executor through takes its five inputs
# and names its run from `name` (gather finds queued and running Executors by those names), runs
# the Executor's guards and wakes the Conductor when it ends; the run limits the guards enforce
# are the ones policy.ts shows in `why`; and the one switch turns the Conductor on and today's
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

# The kinds: the guard counts the run limits by the run names run-name.ts makes, every kind of them.
kinds=$(sed -n '/^export const RUN_KINDS = \[/,/\] as const;/p' "$conductor/run-name.ts" | grep -oE "'[a-z-]+'" | tr -d "'" | sort)
guarded=$(grep -oE "^pattern='\^\([a-z|-]+\)" "$here/executor-guard.sh" | sed -E "s/^pattern='\^\(//; s/\)$//" | tr '|' '\n' | sort)
expect "the guard's run names are run-name.ts's kinds" "$kinds" "$guarded"

# Mutation merge after every pass: conductor.yml starts it by dispatch, whatever the pass did, and
# it has no `workflow_run` trigger, which passes started with GITHUB_TOKEN never fire (#338).
grep -q 'run: gh workflow run mutation-merge.yml' "$workflows/conductor.yml" || fail "conductor.yml doesn't start Mutation merge after each pass"
sed -n '/^  mutation-merge:/,/^  [a-z]/p' "$workflows/conductor.yml" | grep -qx '    if: always()' || fail "conductor.yml's mutation-merge job doesn't run after every pass (if: always())"
grep -q '^  workflow_run:' "$workflows/mutation-merge.yml" && fail "mutation-merge.yml still has a workflow_run trigger, which would run it twice after a pass a human's event started"

# A pull request's events wake it through the relay (ADR-0116): GitHub refuses `pull_request_target`
# in public repositories by default, so the Conductor must not depend on it, and the relay must
# take every event the Conductor reacts to and hold no permissions.
grep -q '^  pull_request_target:' "$workflows/conductor.yml" && fail "conductor.yml wakes on pull_request_target, which GitHub refuses here (ADR-0116)"
pick_all=$(sed -n '/^      - id: pick/,/^      - id: disables/p' "$workflows/review.yml")
relay=$(grep -oE '^name: .*' "$workflows/pull-request-event.yml" | sed 's/^name: //')
grep -qE "^    workflows: \[.*\b$relay\b.*\]" "$workflows/conductor.yml" || fail "conductor.yml doesn't wake when the \`$relay\` relay ends"
expect "the relay takes the pull request events the Conductor reacts to" \
  "    types: [opened, edited, synchronize, reopened, closed, labeled, unlabeled, ready_for_review]" \
  "$(sed -n '/^  pull_request:/{n;p;}' "$workflows/pull-request-event.yml")"
grep -qx 'permissions: {}' "$workflows/pull-request-event.yml" || fail "the relay asks for token permissions it doesn't need"
grep -q 'actions/checkout' "$workflows/pull-request-event.yml" && fail "the relay checks out code, which it must never do"
grep -q 'secrets\.' "$workflows/pull-request-event.yml" && fail "the relay reads a secret, which it must never hold"
# The Conductor leaves the relay's check run out of CI (evidence.ts's RELAY_CHECK), so the two names
# must match: a renamed job would read as "CI passed" on a head where CI never started.
expect "the relay's job is the check run the mergers leave out of CI" \
  "$(grep -oE '^relay_check=[a-z-]+$' "$here/merge-gates.sh" | sed 's/^relay_check=//')" \
  "$(sed -n '/^jobs:/{n;p;}' "$workflows/pull-request-event.yml" | sed -E 's/^  ([a-z-]+):$/\1/')"
expect "the relay's job is the check run the Conductor leaves out of CI" \
  "$(grep -oE "^export const RELAY_CHECK = '[a-z-]+';" "$conductor/evidence.ts" | sed -E "s/.*'(.*)'.*/\1/")" \
  "$(sed -n '/^jobs:/{n;p;}' "$workflows/pull-request-event.yml" | sed -E 's/^  ([a-z-]+):$/\1/')"

# The Owner's `review` label reaches Review through the same relay (ADR-0117): no workflow may wake
# on `pull_request_target`, Review wakes when the relay ends, the relay names its run the way
# Review's `select` reads it, and the pick step checks the label against the pull request's events.
grep -lq '^  pull_request_target:' "$workflows"/*.yml && fail "$(grep -l '^  pull_request_target:' "$workflows"/*.yml | xargs -n1 basename | tr '\n' ' ')wakes on pull_request_target, which GitHub refuses here (ADR-0117)"
grep -qE "^    workflows: \[.*\b$relay\b.*\]" "$workflows/review.yml" || fail "review.yml doesn't wake when the \`$relay\` relay ends, so the Owner's review label does nothing"
grep -q "format('#{0} {1}{2}', github.event.pull_request.number, github.event.action," "$workflows/pull-request-event.yml" ||
  fail "the relay's run name isn't \`#<number> <action> <label>\`, which review.yml reads"
grep -q "endsWith(github.event.workflow_run.display_title, ' labeled review')" "$workflows/review.yml" ||
  fail "review.yml's select doesn't take the relay's run for the review label"
grep -q "github.event.workflow_run.path == '.github/workflows/pull-request-event.yml'" "$workflows/review.yml" ||
  fail "review.yml takes any workflow named \`$relay\` as the relay, a branch's own among them"
# Who labeled it is review-label.sh's to check (test-review-label.sh), from main's copy.
grep -q 'pr=$(.github/factory/review-label.sh "$RUN_TITLE" "$RUN_BRANCH")' <<<"$pick_all" ||
  fail "review.yml doesn't check who labeled the pull request review (review-label.sh)"
main_scripts=$(sed -n '/^  select:/,/^      - id: guard/p' "$workflows/review.yml" | sed -n '/^      - uses: actions\/checkout@v7/,$p')
grep -q 'if:' <<<"$main_scripts" &&
  fail "review.yml's select checks out main's factory scripts only for some events, so review-label.sh may be missing"

# The run limits: limits.sh against policy.ts's `limits` (ADR-0093).
# shellcheck source=.github/factory/limits.sh
. "$here/limits.sh"
policy=$(grep -oE 'limits: \{ repeat: [0-9]+, item: [0-9]+, hour: [0-9]+, day: [0-9]+ \}' "$conductor/policy.ts")
expect "the guards' run limits are policy.ts's" "limits: { repeat: $LIMIT_REPEAT, item: $LIMIT_ITEM, hour: $LIMIT_HOUR, day: $LIMIT_DAY }" "$policy"

# The switch: the Conductor runs only when it's on.
grep -q "if: vars.FACTORY_CONDUCTOR == 'on'" "$workflows/conductor.yml" || fail "conductor.yml runs whatever FACTORY_CONDUCTOR says"
grep -q 'node tools/conductor/main.ts run$' "$workflows/conductor.yml" || fail "conductor.yml doesn't run the Conductor"
grep -q 'FACTORY_BATCHES: ${{ vars.FACTORY_BATCHES }}' "$workflows/conductor.yml" || fail "conductor.yml doesn't pass the Conductor the FACTORY_BATCHES switch (ADR-0082)"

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
off rework.yml '^  select:'
off resolve-conflicts.yml '^  select:'
step=$(grep -B4 'run: .github/factory/dispatch.sh$' "$workflows/dispatcher.yml")
grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$step" || fail "dispatcher.yml still dispatches while the Conductor is on"
step=$(grep -B4 'run: .github/factory/sweep-prs.sh$' "$workflows/sweeper.yml")
grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$step" || fail "sweeper.yml still sweeps while the Conductor is on"
step=$(grep -A3 'name: Wake the Conductor' "$workflows/sweeper.yml")
grep -q "vars.FACTORY_CONDUCTOR == 'on'" <<<"$step" || fail "the clock doesn't wake the Conductor through the sweeper"

# Review and `@claude` still run from their own events on the pull requests that aren't the
# Conductor's Work items (the Owner's own), which it never sees: only its own are left to it, by
# gather's rule (PULL_REQUEST_LABELS, or Dependabot's).
labels=$(grep -oE "PULL_REQUEST_LABELS = \[[^]]*\]" "$conductor/gather.ts")
expect "gather's Work items are the pull requests labeled factory or autofix" "PULL_REQUEST_LABELS = ['factory', 'autofix']" "$labels"
grep -q "!author.startsWith('dependabot')" "$conductor/gather.ts" || fail "gather no longer takes Dependabot's pull requests as Work items: update review.yml and factory.yml's rule"
pick=$(sed -n '/^      - id: pick/,/^      - uses:/p' "$workflows/review.yml")
grep -q '\[ "$CONDUCTOR" = on \]' <<<"$pick" || fail "review.yml reviews the Conductor's Work items from its own triggers while it's on"
grep -q 'any(. == "factory" or . == "autofix"))' <<<"$pick" || fail "review.yml's rule for the Conductor's Work items lacks gather's labels"
grep -q 'test("dependabot")' <<<"$pick" || fail "review.yml's rule for the Conductor's Work items lacks Dependabot's"
implement=$(sed -n '/^  implement:/,/^    runs-on:/p' "$workflows/factory.yml")
for part in "contains(github.event.issue.labels.*.name, 'factory')" "contains(github.event.issue.labels.*.name, 'autofix')" "contains(github.event.issue.user.login, 'dependabot')"; do
  grep -qF "$part" <<<"$implement" || fail "factory.yml's implement doesn't leave the Conductor's Work items to it: no $part"
done

# The Conductor sets the `factory` status on its Work items while it's on (ADR-0077): Rework's
# status job checks the switch itself; Review's places check that the review isn't the Conductor's.
job=$(sed -n '/^  status:/,/^    runs-on:/p' "$workflows/rework.yml")
grep -q "vars.FACTORY_CONDUCTOR != 'on'" <<<"$job" || fail "rework.yml's status job sets the factory status while the Conductor does"
job=$(sed -n '/^  status:/,/^    runs-on:/p' "$workflows/review.yml")
grep -q "needs.select.outputs.conductor != 'true'" <<<"$job" || fail "review.yml's status job sets the factory status on the Conductor's Work items"
step=$(grep -A1 'name: Mark the commit as under review' "$workflows/review.yml")
grep -q "steps.pick.outputs.conductor != 'true'" <<<"$step" || fail "review.yml marks the Conductor's Work items as under review"

# The Conductor's dispatches come from github-actions[bot], which the Claude action must admit.
for file in factory.yml review.yml rework.yml resolve-conflicts.yml; do
  while IFS= read -r line; do
    [[ "$line" == *github-actions\[bot\]* ]] || fail "$file: \`${line# *}\` doesn't admit the Conductor's dispatches"
  done < <(grep -E '^ +allowed_bots:' "$workflows/$file")
done

finish "The Conductor's wiring matches act.ts, policy.ts and the switch"
