# 0132. Keep one architecture ticket per Batch, filed before the review runs

- **Status:** Accepted
- **Date:** 2026-12-26

## Context

A Batch's architecture review ([ADR-0067](0067-architecture-review-per-batch.md)) filed one issue per
Strong candidate, each joining the Batch
([ADR-0095](0095-architecture-findings-join-their-batch.md)). A review that failed filed nothing. The
review of #826's Batch finished, but tried `npx vitest`, which marks a run suspicious
([ADR-0029](0029-software-factory-credential-hardening.md)), so its findings were withheld. Nothing on
the Batch said so: the Owner found out by noticing no issue had appeared.

Forces:

- **A missing review looks like a clean one.** Only the Actions tab told them apart.
- **Reviews of a Batch nearly always find something** the Owner wants to fix, so a ticket per Batch is
  rarely wasted.
- **An open sub-issue of the Spec holds the Batch,** which is what a failed review should do.
- **The factory builds a Ticket as one pull request,** and the batch merger closes it on that merge.
- **An issue with sub-issues is a Spec** to the Conductor, unless it's a Retro, so it is never built.

## Options considered

1. **A comment on the Spec for each attempt, and a ticket only on failure.** No ticket for a review
   that found nothing, but findings and failures live in different places.
2. **A ticket on failure, beside an issue per finding.** The failure's ticket is then one more to close
   once a second run succeeds.
3. **One ticket per Batch, filed first and rewritten with how the review ended.** One place to look, and
   one decision for the Owner.

## Decision

Option 3, for a review of `batch/<spec>` while its Spec is open:

- **Filed first.** A job without an agent files "Architecture review of batch/<spec>" as a sub-issue of
  the Spec before the review starts.
- **Rewritten once it ends,** by another job without an agent, which runs however the review ended:
  every Strong candidate under its own heading; or that there were none, and the ticket closes itself;
  or why it failed, with `needs-human` and a mention of the Owner.
- **Never a second ticket.** A later run takes up the one that's there, reopening it if need be. Once it
  holds findings, a later run stops instead of replacing what the Owner may have decided on.
- **One pull request, unless the Owner splits it.** `ready` builds every finding together. To split it,
  the Owner files a finding as its own sub-issue of the Spec and says so on the ticket. Built by hand, it
  takes as many pull requests into the Batch branch as it needs, and the Owner closes it.
- **A suspicious run's findings stay withheld** (ADR-0029). The ticket lists the refused calls, in the
  form the run's public report already shows. The review's job passes its findings on only once the
  denial report has cleared the run, since the next job's log would print them.
- **Batches don't queue behind each other.** Each has its own concurrency group, because GitHub cancels
  a waiting run when a newer one joins its group, and that Batch would get no ticket.

This replaces ADR-0095's one issue per finding. Its rule that findings join their Batch stands. A review
outside a Batch (weekly, by hand, or after the Batch merged) files an issue per candidate as before.

## Consequences

- Every Batch shows that its review was started, and how it ended. A failed one holds the Batch until
  the Owner runs it again or closes the ticket.
- The Batch goes back to collecting as soon as the review starts, not when it files something.
- Several findings in one pull request make a bigger build, which the factory finishes less reliably.
  Revisit if these builds often stop or open drafts.
- The exact-title check (ADR-0067) doesn't see findings inside a Batch's ticket, so a weekly run relies on
  the agent reading them (`architect.md`).
- A review Retro fails to start leaves no ticket, nor does one whose first job can't list the tickets or
  file one: only the failed run in Actions shows those.
