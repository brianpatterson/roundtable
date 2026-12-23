# 0128. Take off batch-update's own `needs-human` once every Ticket is closed

- **Status:** Accepted
- **Date:** 2026-12-22
- **Amends:** [ADR-0091](0091-open-the-batch-pull-request-without-main.md) (its Consequences left a
  Spec `batch-update` had handed over to the Owner) and
  [ADR-0094](0094-every-hand-over-mentions-the-owner.md) (`batch-update` says its reason each time
  it holds a Batch, not once)

## Context

[ADR-0091](0091-open-the-batch-pull-request-without-main.md) decided that a finished Batch opens its
pull request whether or not its branch contains `main`, so that a workflow change on `main` never
holds it. But when `main` changes a workflow, or conflicts, while Tickets still build,
`batch-update` hands the Spec over, and the label outlives the reason: every later step refuses a
Spec that is `needs-human`. ADR-0091 left that case to the Owner. Batch #755 met it: its last
Ticket closed on 2026-12-22 at 07:47Z, and its pull request and Retro waited about 16 hours for a
merge of `main` nobody needed (retro #811). `main`'s workflows change often, so most Batches that
run beside factory work will meet it.

Until now only the Owner takes `needs-human` off. Whatever changes that must not release a hold
that means something else: the Owner's own label, an Owner path, a run that failed. GitHub makes
one of these hard to see. Labeling an issue that already has the label leaves no event, so a second
hand-over on a held Spec shows only as its comment.

## Options considered

1. **Leave it, and tell the Owner to remove the label.** What happened with #755.
2. **Don't label the Spec for these two reasons; only comment.** Nothing to release, but while
   Tickets build the hold is right (each should build on the `main` it will meet), and a Batch
   that isn't `needs-human` would ask for `batch-update` again until the run limits stopped it.
3. **Release the hold when it is provably only `batch-update`'s**, and leave every other alone.
4. **The same, and also for the Conductor's own hand-over of a stale `batch-update`** ("ran … and it
   still doesn't contain main"). That is about `main` too, but it means a run failed for a reason
   no one has read, and the same Executor opens the pull request.

## Decision

Option 3. `batch-update`'s two hand-overs, for `main`'s workflow changes and for a conflict, open
with a marker of their own, `<!-- factory-batch-update -->`. A hold is only theirs when the
workflow (`github-actions[bot]`) put on the latest `needs-human`, and every comment it has made on the Spec
since is that hand-over, at least one, but for the Conductor's state comment. Anything else, or
evidence that can't be read, leaves the hold as it is. A merge that fails without a conflict, and the
Conductor's hand-over of a stale `batch-update` (option 4), keep holding.

Three places read it, each from GitHub itself: `decide` starts `batch-pr` on such a Spec once every
Ticket is closed and its Batch pull request isn't open; `executor-guard.sh` lets that one step
through; and `batch-merge.sh`, after its other gates and just before opening the pull request, takes
the label off with the job's token and says so in a comment. `hand-over.sh`'s `held_by_batch_update` is the
shell's reading and `observe.ts`'s `heldByUpdate` the Conductor's.

Since the reading needs a comment for each label, `batch-update` posts these two hand-overs every
time it labels, even when the reason is the one it gave last time.

## Consequences

- A Batch's pull request and Retro follow its last Ticket though `main` changed workflows meanwhile.
  Taking `main` in is then the Owner's call on that pull request (ADR-0091).
- The factory takes off a `needs-human` for the first time, for this one hold. A new hand-over on a
  Spec is safe by default: its comment, marked or not, keeps the hold.
- An Owner who wants to stop a Batch that is already held has to take the label off and put it on
  again, since GitHub records nothing for adding it twice. A comment of theirs doesn't hold it.
- Any other comment the workflow posts on a held Spec keeps it held. If one that isn't a hand-over
  is ever added, that costs a wait, not a wrong release.
- Taking the label off also starts the Spec's run counts again (ADR-0093), as the Owner's removal
  does. It can't loop: `batch-update` holds a Batch only while a Ticket is open, and this
  releases it only once none is.
- Revisit if the batch merger ever gets the `workflows` permission (ADR-0091's option 1).
