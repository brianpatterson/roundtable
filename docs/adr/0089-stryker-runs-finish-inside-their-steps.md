# 0089. Stop every Stryker run inside its step, give the killed-set check its own job, and mutate only what the disable check reads

- **Status:** Accepted
- **Date:** 2026-11-30
- **Amends:** [ADR-0083](0083-mutation-merge-checks-the-killed-set.md) (where the killed-set check
  runs) and [ADR-0084](0084-verify-stryker-disables.md) (what the disable check mutates)

## Context

Mutation pull request #360 (`better-auth.ts`, an API file) got no Stryker verdict from either
workflow, and went to the Owner:

1. CI's `mutation` job ran the killed-set check first, because the rework had edited lines of an
   existing test file. It mutated the ticket's file and the three files its tests import: 214
   mutants, most of them static, each rerunning the whole suite. The step hit its 25-minute limit.
2. GitHub ended the step's shell, not the Stryker workers under it. They kept running against the
   per-worker test databases, so the next step's run on the ticket's file failed its initial test
   run straight away (`Terminate orphan process … (pnpm)` at the end of the job). No
   `mutation-check` report, so mutation-merge.sh handed the pull request to the Owner.
3. Review's disable check mutated the whole file, 86 mutants, to read the three the comments hide.
   It reached 55 in its 12 minutes, so `stryker-disables` was set to failure.

Every step is `continue-on-error`, so all of it showed green.

## Options considered

1. **Raise the time limits.** Simple, but the CI job was already 95 minutes. The disable check's 12
   minutes are part of Review's 90-minute budget ([ADR-0085](0085-disable-check-fits-the-review-wait.md)).
   It also leaves the orphaned processes in place.
2. **Run the ticket's file before the killed-set check, in the same job.** It would get the report
   out first. But the base's run must go before any of the pull request's tests runs on that runner
   (ADR-0083), or those tests could tamper with the base's run.
3. **Stop each run with `timeout`, split the job, and narrow the disable check's runs.** Chosen.

## Decision

- Every Stryker run in CI and in the disable check goes through `timeout --kill-after=30s`, with a
  limit under its step's. `timeout` signals its whole process group, and the sandbox's `bwrap`
  takes its PID namespace with it, so nothing outlives the step. A run that times out says so in a
  warning.
- CI's `mutation` job becomes three. `mutation-target` reads the ticket's file. `mutation` runs
  Stryker on that file and uploads `mutation-check`. `killed-set` runs the killed-set check on its
  own runner: the base's run first, as ADR-0083 requires, then the head's, then the comparison.
  The two Stryker jobs run side by side.
- The disable check mutates only the lines of the mutants the comments hide (`disables.mjs ranges`),
  which are all its `check` reads. Stryker keeps a mutant only when it lies wholly within a range.
  The verifier agent already runs Stryker this way.

## Consequences

- A killed-set run that times out can no longer cost the pull request its report on the ticket's
  file. The longest CI path for a Mutation pull request drops from 95 minutes to 65.
- mutation-merge.sh needs no change. It already waits until every check run on the head has
  completed, `killed-set` among them, before it looks for `killed-set-kept`.
- The disable check's two runs are each the initial test run plus a few mutants. The 12-minute
  limits stay, and so does ADR-0085's budget.
- The killed-set check on an API file can still run out of time when the tests import many files
  of static mutants. Then there's no verdict and it's the Owner's, as before. If that keeps
  happening, take the base's side from the nightly run's report instead of mutating it again.
