# 0080. Build Mutation tickets beside the Owner's, and merge the ones that change only tests

- **Status:** Accepted; the Mutation lane's share of the budget is amended by [ADR-0093](0093-run-limits-by-what-is-abnormal.md); a Mutation ticket waiting on the Owner frees its lane, by [ADR-0115](0115-a-parked-mutation-ticket-frees-its-lane.md)
- **Date:** 2026-11-29
- **Amends:** [ADR-0047](0047-factory-dispatcher.md) (one Ticket at a time),
  [ADR-0052](0052-more-mutation-tickets-behind-the-owners.md) (Mutation tickets behind the
  Owner's), [ADR-0075](0075-factory-conductor.md) (the dispatch budget) and the deploy filter of
  [ADR-0014](0014-push-based-deploys.md)

## Context

The nightly mutation run keeps five Mutation tickets open ([ADR-0052](0052-more-mutation-tickets-behind-the-owners.md)).
They wait in the same one-at-a-time queue as the Owner's Tickets, behind them, and each holds
that slot until its pull request is merged by the Owner and Deployed. So the Owner's work waits
behind them, and five tickets take days.

A Mutation ticket asks for tests. Two things made one-at-a-time necessary for the Owner's Tickets,
and neither applies: a Ticket can depend on another being Deployed (expand/contract, ADR-0047), and
two Tickets changing the same code at once conflict. A Mutation ticket depends on nothing and ships
nothing.

The Owner also merges each one by hand, though most add only tests. But "only tests" isn't what
every Mutation pull request did. Of the ten before this ADR, four changed only `*.test.*` files.
Four also added `// Stryker disable next-line` comments to source files (equivalent mutants,
ADR-0068), one reshaped a `useEffect` to make room for one (#194), and one changed
`apps/api/test/helpers.ts`, which every API test imports (#225). A disable is the costly one to get
wrong: the nightly run never asks about that mutant again, so a mistaken "equivalent" hides a real
gap for good.

## Options considered

1. **Leave it.** Safe, and slow; the Owner's queue keeps sharing a slot with tests.
2. **A second slot only.** Mutation tickets build beside the Owner's, and the Owner still merges
   them.
3. **A second slot, and an automatic merge for the pull requests a mechanical check proves change
   only test files (chosen).** Everything else still goes to the Owner.
4. **Merge every Mutation pull request the reviewer passes.** Disables and source changes would
   land with no human ever seeing them.

## Decision

Option 3.

- **Two lanes.** A Ticket whose Approval is the nightly run's (`ready.nightly`: the workflow's own
  `ready` on a `mutation` ticket it opened, ADR-0051) is in the **nightly lane**; every other Ticket
  is in the **Owner's lane**. Each lane builds one Ticket at a time, and the lanes don't wait for
  each other. A Ticket in the Owner's lane holds its slot until it's Deployed, as before; one in
  the nightly lane holds it until it's merged, since nothing of it waits on a deploy. A Work item
  that can't be read still holds both slots (nothing fails open). A Mutation ticket the Owner labels
  `ready` themselves is theirs, in their lane, as in ADR-0052. Both the Conductor's `decide` and
  `dispatch.sh` (whose `--verify` the build Executor's guard runs) work this way.
- **The nightly lane's share of the budget.** The Conductor starts an Executor for a nightly-lane
  Work item only while the factory has made fewer than 40 Executor starts in 24 hours
  (`policy.nightlyBudget`), so the last 20 of the 60 are the Owner's. The Executors' hard cap
  (ADR-0076) is unchanged.
- **The merge.** `.github/workflows/mutation-merge.yml`, with no agent, runs main's
  `.github/factory/mutation-merge.sh` after every Conductor pass (which follows CI, Review and the
  rest), and on a dispatch. It never
  checks out a pull request's code; every gate is read from GitHub. It squash-merges a pull request
  only when all of these hold:
  - it's the factory's: opened by `claude[bot]` from `claude/issue-<n>-…` against `main`, and closes
    Ticket `<n>`;
  - Ticket `<n>` is open, labeled `mutation`, in the nightly lane, and nothing voided its Approval
    (`dispatch.sh --state`);
  - neither carries `needs-human`;
  - every changed file is added or modified (none deleted or renamed), and every one is a test
    file in a module, `apps/{web,api}/src/**/*.test.{ts,tsx}`: no test helpers, setup, configs,
    `e2e/` or `apps/api/test/`;
  - no added line skips a test (`.skip`, `.todo`, `skipIf`, `runIf`, `.only`) or holds a Stryker
    comment, and no removed line held a test or an assertion (`it(`, `test(`, `describe(`, their
    `.each`, `expect(`);
  - the head contains `main`'s head: a pull request behind main gets main merged in (GitHub's
    update-branch) and is decided again once CI and Review have run on the new head, so what
    merges was tested against what it merges into;
  - every check run on the head has completed and passed (success, skipped or neutral), CI's
    `check` among them, and CI's `mutation` succeeded (not skipped);
  - CI's run on the head left Stryker's report on the ticket's file (its `mutation-check`
    artifact). The `mutation` job succeeds even when Stryker doesn't run or fails, and uploads the
    report only when Stryker wrote one, so the report is what shows the mutants were checked;
  - the head's combined commit status is success (the `factory` status says it's the Owner's turn,
    ADR-0063);
  - the reviewer's comment opens with the ✅ Ready heading `post-review.sh` writes and names the
    head commit;
  - GitHub says it's mergeable.

  A pull request that fails any of the scope gates (files, lines) or left no Stryker report gets
  one comment saying which, and
  stays the Owner's to merge, as today. One that is only behind or still running is left to a
  later run. It merges and updates the branch with a Claude App token, exchanged for the job's OIDC
  token as `merge-main.sh` does (ADR-0072): a merge made with the job's own token would start
  neither CI nor Deploy on `main`.

- **A switch.** The merge runs dry, printing what it would do, until the repository variable
  `MUTATION_MERGE` is `on`, so the Owner can read a few decisions in its log before it merges
  anything, and turn it off again in one step.
- **Deploy.** `deploy.yml` treats test files (`*.test.ts`, `*.test.tsx`), `apps/api/test/` and
  `apps/web/e2e/` as not shipping, like docs. A merge of tests alone no longer restarts production.

## Consequences

- The Owner's Tickets never wait for a Mutation ticket, and Mutation tickets move at about one
  build at a time, all day.
- About four in ten Mutation pull requests merge without the Owner. The rest (disables, source or
  helper changes) reach the Owner as before, now saying why. Loosening that (merging disables and
  listing them in a digest) would need a new ADR.
- No human sees what merges this way. What stands in for the Owner: the scope gate, the reviewer,
  CI's run of Stryker on the ticket's file (ADR-0069), and the next nightly run. A test that is
  weak but passes, or rewrites an existing test to assert less, can land; the reviewer's checklist
  is what catches that, and the Owner can revert.
- A flaky or slow test that lands slows every later CI run. If that happens, the Owner labels the
  next Mutation ticket's pull request `needs-human` (or removes `ready` from the open tickets) and
  the lane stops.
- Two lanes at once can conflict in a test file both touch, and an Owner's Ticket that changes code
  a Mutation test pins will fail CI until it updates the test. The conflict resolver (ADR-0058) and
  the CI fixer (ADR-0028) handle both, at the cost of their runs. Starting no Mutation ticket on a
  file an open pull request changes would avoid most of it, but `gather` doesn't read pull requests'
  files; add that if the churn shows.
- The Claude App token now also merges into `main`. Any holder of it could already (the ruleset
  requires no approving review); what's new is that a workflow does it on purpose, behind gates
  read from GitHub.
- Revisit when the merged share falls, when a merged test turns out to be wrong, or when the Owner
  wants the batch path (ADR-0074) to absorb this.
