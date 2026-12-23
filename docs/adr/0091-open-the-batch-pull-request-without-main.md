# 0091. Open the Batch pull request without first merging main into the Batch

- **Status:** Accepted; what ends a `batch-update` hand-over amended by [ADR-0128](0128-release-batch-updates-own-hold.md)
- **Date:** 2026-12-01

## Context

[ADR-0082](0082-batch-branches-through-the-conductor.md) has the batch merger merge `main` into a
`batch/<spec>` branch whenever `main` moves (`batch-update`). The Conductor opens the Batch pull
request (`batch-pr`) only once that branch contains `main`, and opening it is also what starts the
Batch's Retro, which starts the architecture review.

The batch merger's token has no `workflows` permission, on purpose, so GitHub refuses its push
whenever `main` changed a file in `.github/workflows/`. That happens often, because the factory
itself changes there. When it does, `batch-update` labels the Spec `needs-human`, and everything
after it waits: no Batch pull request, no Retro, no architecture review. For Spec #367, every
Ticket had merged into its Batch, but the Owner had no pull request to review. They had a label
asking them to merge `main` into a branch by hand first.

Merging `main` in before the pull request opens adds nothing at that point:

- A pull request needn't be up to date with `main` to merge ([ADR-0035](0035-merge-without-updating-branches.md)).
- CI on a pull request runs on its merge ref, the Batch merged with the current `main`, so the
  Batch pull request's checks cover `main` as it is. Its Review doesn't: the reviewer reads the
  Batch's head and its diff against `main`, which is what the Owner merges.
- Merging `main` in while Tickets still build does still matter: each Ticket then builds and is
  reviewed against the `main` it will meet.

## Options considered

1. **Give the batch merger App the `workflows` permission.** `batch-update` would never be held
   up by a workflow change. But the one credential that may write a Batch branch could then write
   workflows to it, which ADR-0082 ruled out. A conflict with `main` would still hold the Batch.
2. **Open the Batch pull request whether or not the branch contains `main`, and merge `main`
   in only while Tickets are open.** The pull request appears as soon as the last Ticket closes.
   A `main` the batch merger can't merge in becomes something to settle on that pull request,
   where GitHub shows it as out of date or conflicting, instead of a hold on the Spec.
3. **Keep it, and have the hand-over tell the Owner exactly what to run.** This is still manual,
   which is the problem.

## Decision

Option 2. The Conductor merges `main` into a Batch (`batch-update`) only while one of its
Tickets is open. Once every Ticket is closed, it starts `batch-pr` whether or not the branch
contains `main`, and it never merges `main` into a Batch whose pull request is open.

## Consequences

- The Batch pull request and its Retro and architecture review follow the last Ticket without
  waiting for the Owner. Taking `main` in is the Owner's call on that pull request, through
  "Update branch" (which pushes as them, so a workflow change is no obstacle) or by not
  updating at all.
- A conflict with `main` shows on the Batch pull request. Its CI can't run until that's resolved,
  so the Owner sees it before anything is ready to merge.
- A Spec already held by a `batch-update` hand-over with every Ticket closed opens its pull
  request once the Owner removes `needs-human`. Nothing else needs to change.
- While Tickets build, a workflow change on `main` still holds the Batch, as ADR-0082 says.
  Option 1 would be how to revisit that if it happens often.
