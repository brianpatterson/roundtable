# 0085. Cap the disable check at 45 minutes, so Review fits the 90-minute wait

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** [ADR-0084](0084-verify-stryker-disables.md) (the `verify` job's limit, 55 minutes)

## Context

[ADR-0084](0084-verify-stryker-disables.md) put a `verify` job in Review before the reviewer, and
had the Conductor (`policy.ts`, `stale.review`) and the sweeper (`sweep-prs.sh`) wait 90 minutes,
counted from CI passing, before handing over a pull request with no review. It capped `verify` at
55 minutes, counting only `verify` and the review (55 + 30 = 85).

But four jobs run between CI passing and the review comment: `select` (5 minutes at most), `verify`,
`disables-status` (5) and the review (30). At their limits they come to 95, past the wait, before
any time waiting for a runner. So a slow API file's check could get its pull request labeled
`needs-human` while its review was still running.

## Options considered

1. **Cap `verify` at 45 minutes.** Its steps' own limits come to 39 (12 for each Stryker run, 15
   for the agent), which leaves 6 for setup: apt, two checkouts, Postgres and one install. All four
   jobs at their limits come to 85, under the wait. Pros: changes nothing for any other pull
   request. Cons: a setup slower than 6 minutes on a run whose steps all run long cancels the job,
   which then sets no status, and the pull request is handed over.
2. **Raise the wait to 100 minutes or more.** Pros: `verify` keeps its slack. Cons: every pull
   request whose review never comes, not only Mutation ones, reaches the Owner later, and 100 leaves
   no more slack over 95 than 90 leaves over 85.
3. **Make the steps shorter.** An API file's Stryker run takes minutes, so 12 is already the limit
   we trust.

## Decision

`verify` is capped at 45 minutes; the steps keep their limits, and the 90-minute wait stays.

## Consequences

- Every job from CI passing to the review fits the wait, with 5 minutes for runners to pick them up.
- A job cancelled at its limit is handled as before: no `stryker-disables` status, no review, and the
  hand-over at 90 minutes. `mutation-merge.sh` merges nothing without the status.
- Revisit if a real run's setup takes more than a few minutes, or the API's Stryker runs near their
  12: then the wait, not the cap, is what to raise.
