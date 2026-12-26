# 0095. File a Batch's architecture findings into that Batch

- **Status:** Accepted, amended by [ADR-0132](0132-one-architecture-ticket-per-batch.md) (one ticket per Batch holds every finding)
- **Date:** 2026-12-01

## Context

[ADR-0074](0074-batch-merges.md) moved the architecture review
([ADR-0067](0067-architecture-review-per-batch.md)) onto the Batch branch, so it reads a Batch
before the Batch reaches main. The issues it opened were still standalone, though, and a
standalone Ticket builds on main ([ADR-0082](0082-batch-branches-through-the-conductor.md)).
#421 showed the gap: a finding about Forks code on `batch/404` was labeled `ready`, the
implementer started on main, found none of the code it names, and stopped to ask which base to
use. The answer is almost always the same one: the finding is about the Batch's code, so it
belongs in the Batch.

Forces:

- **A Ticket is in a Batch when it is a sub-issue of the Spec.** The Conductor, the dispatcher,
  the build's base branch and the batch merger all read that link, so it's the only thing to set.
- **A Batch collects while any of its Tickets is open.** A finding the Owner hasn't decided on
  holds the Batch, and the Conductor checks and reviews the Batch pull request only once it is
  gating again.
- **The review runs when the Batch pull request opens,** so a finding can arrive after it. The
  Batch then goes back to collecting; when the finding closes, the pull request is already open,
  so Retro and the review don't run again.
- **The Owner can merge the Batch pull request at any time,** which closes the Spec and its branch.
  A Ticket whose Batch branch is gone builds on main, where the code then is.

## Options considered

1. **Leave findings standalone and answer each implementer's question by hand.** No change, but
   every Batch finding costs a stopped build and a round trip, and the Owner has to know which
   Batch to name.
2. **Standalone, but blocked by the Spec,** so the finding builds on main after the Batch deploys.
   No Batch waits, but the fix lands in a second deploy, and the Batch merges into main with the
   shape the review flagged.
3. **A sub-issue of the Spec while the Spec is open.** The finding builds on the Batch branch and
   merges with the Batch, and the Owner decides each one (label it `ready` or close it) before the
   Batch merges.

## Decision

Option 3. When the review ran on `batch/<spec>` and the Spec is still open, the workflow's issue
step adds each Strong candidate it opens as a sub-issue of the Spec, and the issue says it joined
that Batch. A review of main, weekly or by hand, files them standalone as before, and so does a
Batch review that finishes after its Spec closed.

## Consequences

- A Batch's findings build where their code is, with no stopped build, and land in the same
  deploy as the Batch.
- A Batch with findings waits for the Owner's decision on each before the Conductor gates it
  again. Closing a finding with a reason releases it, as any closed Ticket does.
- While a finding is open, its Batch collects again, so the batch merger goes back to merging main
  into the Batch branch as main moves, pushing into the Batch pull request that is already open.
  When main changed a workflow, which its token can't push, it hands the Batch to the Owner
  (`needs-human` on the Spec) until they merge main in. That reverses, for the time a finding is
  open, [ADR-0091](0091-open-the-batch-pull-request-without-main.md)'s rule that once every Ticket
  is closed, taking main in is the Owner's call on the pull request.
- An open finding left when the Owner merges the Batch pull request builds on main afterwards.
- A finding that couldn't be made the Spec's sub-issue fails the review's issue step with an error
  naming it, after the other findings are filed; the Owner adds it to the Spec by hand, since a
  re-run skips it by title.
- A candidate an open issue already tracks is skipped by title (ADR-0067), so a finding first filed
  standalone by a weekly run doesn't join a later Batch.
- Revisit if findings routinely hold Batches the Owner wants merged as they are: filing them
  standalone and blocked by the Spec (option 2) is the alternative.
