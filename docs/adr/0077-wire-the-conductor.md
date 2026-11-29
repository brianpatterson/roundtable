# 0077. Wire the Conductor into today's workflows behind one switch

- **Status:** Accepted; the Owner's own pull requests stay with Review and `implement`, by [ADR-0078](0078-owner-pull-requests-outside-the-conductor.md)
- **Date:** 2026-11-28

## Context

[ADR-0075](0075-factory-conductor.md) and [ADR-0076](0076-conductor-budget-in-executors-and-its-parts.md)
designed the Conductor and left its wiring, under `.github/`, to the Owner: `conductor.yml`, a
`workflow_dispatch` entry for each Executor with its guards, and the `FACTORY_CONDUCTOR` switch.
Building it raised four questions those ADRs didn't settle:

- **The run name.** ADR-0076 names Executor runs `<kind> #<item> <sha7>`, and `gather` finds
  queued and running Executors by those names. A workflow's `run-name` can't build one from the
  commit, because GitHub's expressions have no substring function.
- **The clock.** ADR-0075 wakes the Conductor on the factory clock's 20-minute heartbeat
  ([ADR-0060](0060-factory-clock.md)). The clock is a Cloudflare Worker that dispatches the sweeper
  and the dispatcher, and Better Stack alerts when either stops pinging.
- **The `factory` status.** ADR-0075 gives it to the Conductor, but Review, Rework and the sweeper
  set it today ([ADR-0063](0063-factory-status-check.md)).
- **`@claude`.** ADR-0075 has the Conductor start the answer, but today's `implement` job runs the
  Claude action in tag mode, which needs the comment's own event. A dispatch has none.

## Options considered

1. **The clock: add `conductor.yml` to the Worker**, with its own heartbeat. This is the cleanest
   end state, but it's an infra change and a `tofu apply` before the switch can go on, and the old
   heartbeats would alert once their workflows stopped.
2. **The clock: the sweeper wakes the Conductor while it's on.** The clock and both heartbeats
   stay as they are, and the switch needs no infra change.
3. **`@claude`: leave it on its event**, outside the Conductor. Then `decide` must stop choosing
   `mention`. Otherwise it starts an Executor that does nothing, again on every wake, until the
   dispatch budget stops it.
4. **`@claude`: a `mention` Executor in agent mode**, with the Owner's latest `@claude` comment as
   its input, the way the CI fixer gets its brief.

## Decision

- **`act` sends the run name** as a fifth input, `name` (made by `makeRunName`). Every Executor's
  workflow sets `run-name: ${{ inputs.name }}`, which is empty, and so GitHub's own name, on its
  other events.
- **The Executors are today's workflows**, each with a `workflow_dispatch` entry: `factory.yml`
  (build, CI fix, `@claude`), `review.yml`, `rework.yml` and `resolve-conflicts.yml`. Each runs
  `executor-guard.sh` first, in a job with no secrets, then hands its outputs to the agent job
  that today's selector feeds, unchanged. A last `wake` job dispatches `conductor.yml`.
- **`executor-guard.sh`** enforces the dispatch budget (`budget.sh`, which
  `test-conductor-wiring.sh` holds to `policy.ts`'s numbers). It reuses today's checks rather than
  writing them again:
  - a build goes through `dispatch.sh --verify` (the Owner's `ready`, no edit since, every Blocker
    deployed), with at most two builds;
  - a CI fix, Rework or conflict goes through `attempt.sh next` (open, not `needs-human`, at the
    head it was started for, under two Attempts), and the count of the factory's own comments
    wins over the Conductor's.

  A moved head or a `needs-human` is a race, and the run does nothing. Anything else refused hands
  the Work item over and fails the run, so the Owner is emailed.

- **Option 2 for the clock.** While the switch is on, the sweeper and the dispatcher skip their
  decisions but still ping their heartbeats, and the sweeper dispatches `conductor.yml`.
- **The Conductor alone sets the `factory` status while it's on.** Review's and Rework's status
  steps skip, and so does the sweeper with its rules.
- **Option 4 for `@claude`.** The `mention` job reads only the Owner's comment, posts the agent's
  summary itself, and labels `needs-human` when the agent says so. `implement` skips while the
  switch is on. The job runs the branch's code with the Claude token, with no tag-mode
  restriction to lean on, so the guard allows it only on the factory's own pull request (opened by
  claude[bot] from a `claude/` branch here, as `implement` checks, ADR-0034). An `@claude` anywhere
  else, a Dependabot bump included, is handed to the Owner.
- **A conflict waits for CI on `main`.** The resolver merges only a `main` CI passed on
  (ADR-0058), and its guard job still checks. But a guard that merged nothing would wake the
  Conductor, which would start it again, once a minute, until `main`'s CI finished, spending the
  dispatch budget. So `gather` reads CI's latest runs on `main`, and `decide` waits while CI on
  `main`'s head hasn't passed. CI finishing on `main` wakes the Conductor. Fixtures recorded before
  this read it as unknown, which doesn't hold a conflict up, so their results stand and
  `GATHER_VERSION` stays 1.
- **One switch.** `vars.FACTORY_CONDUCTOR == 'on'` runs `conductor.yml` and the dispatch paths.
  Every deciding path of today checks `!= 'on'`: the gate, `implement`, `verify`, `select-fix`,
  Review's triggers, Rework's and the resolver's `select`, `dispatch.sh` and `sweep-prs.sh`. Unset
  is off, so merging the wiring changes nothing.

This amends ADR-0060 (while the switch is on, the clock wakes the Conductor through the sweeper)
and ADR-0063 (the Conductor sets the status). ADR-0075 and ADR-0076 stand.

## Consequences

- Turning the Conductor on and off is a repository variable, with no deploy and no infra change.
- The Executors' agent jobs, prompts and limits are unchanged; only how they're chosen differs.
- `test-conductor-wiring.sh` fails if `act.ts`'s table, inputs or budget drift from the
  workflows, so a change to either side shows up in CI.
- The `@claude` answer loses tag mode's progress comment: the reply is posted when the run ends.
- Once one whole batch has gone through the Conductor, today's selection logic is deleted
  (ADR-0075). The clock then dispatches `conductor.yml` itself, with its own heartbeat, and the
  sweeper and dispatcher go.
