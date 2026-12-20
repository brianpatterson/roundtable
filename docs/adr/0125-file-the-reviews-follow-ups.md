# 0125. File a review's Follow-ups for the owner when the pull request merges

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

The reviewer lists what it found that a pull request shouldn't change under **Follow-ups**: another
change, or a scale `docs/architecture.md` §8 should record (`reviewer.md`). They aren't findings, so
nothing fixes them before the merge, and [ADR-0101](0101-review-findings-get-fixed.md) files only the
minor findings. A follow-up reached a ticket only if the owner filed it from the review by hand.

In the Connector's hand build (Phase 4 step 8), three never did:

- #736: pin that a crash inside a tool reaches Sentry.
- #746: Effect drops a number field's description, so the model never read four of them.
- #749: ignore `Effect.withSpan` names in the API's Stryker ignorer.

Retro #422 called the reviewers' follow-ups the owner's call. Nothing then reminded the owner to make
it.

## Options considered

1. **Leave them in the review** (as before). No noise, but one that matters is lost with the merge.
2. **Add them to the minor findings' issue.** One issue, but labeling it `ready` builds both, and a
   follow-up is often a change of its own, sometimes outside the factory's reach.
3. **File them as an issue of their own (chosen),** labeled `review-follow-up` and never `ready`.
   The owner strikes out what they don't want and labels the rest `ready`, or closes it.

## Decision

Option 3. `file-review-follow-up.sh` also files a merged pull request's **Follow-ups**, renumbered
and with their continuation lines, as "Follow-ups suggested by the review of #<pr>", once per pull
request. Only a review of the head commit counts, as for the findings. The issue never joins a Batch:
a follow-up is another change than the pull request's.

## Consequences

- Every merged pull request whose last review lists Follow-ups opens one more issue. If most are
  closed unread, the reviewer's bar for a follow-up is too low; the remedy is in `reviewer.md`.
- A §8 row the reviewer suggests now reaches the owner as an issue too; adding it stays theirs
  (ADR-0105).
- `test-file-review-follow-up.sh` pins Follow-ups alone, beside minor findings, a rerun, and a pull
  request into a Batch.
