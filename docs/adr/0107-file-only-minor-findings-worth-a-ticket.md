# 0107. File only the minor findings worth a ticket of their own

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

[ADR-0101](0101-review-findings-get-fixed.md) files every minor finding still open when a pull
request merges as a `review-follow-up` issue. The owner reads each one and labels it `ready` or
closes it. The first three (#460, #461, #462, from #457–#459) showed that some aren't worth a
ticket:

- #461 (a security test that only covered unverified accounts) and #462 (an ADR whose wording
  still let a correctness bug be deferred) let something real through that nothing else would
  catch.
- #460 (`@ts-expect-error` lines guarding the i18n type settings) only guarded against an unlikely
  later edit, which review also checks. It was worth doing when someone next touched the file, not
  worth a factory run of its own. The owner closed it.

Sorting them by hand costs the owner a read of every one, and a reviewer who knows the code can
already tell the two kinds apart when it writes the finding.

## Options considered

1. **Keep filing every one** (ADR-0101 as it stands). Nothing is lost, but the owner triages each
   one, and the ones they close cost a read for nothing.
2. **Make those findings nits.** Then nothing fixes them before the merge either, though they're
   still real changes worth making while the pull request is open.
3. **Let the reviewer mark a minor finding `(no ticket)`.** It's still minor: it counts for Rework's
   Minor pass and Auto-fix's passes, as before. Only the filing at merge skips it.
4. **An agent at merge that decides what to file.** It reads less of the code than the reviewer
   did, and adds a model run to a workflow that has none.

## Decision

Option 3. A minor finding can be written `1. **minor** (no ticket):`. `reviewer.md` says when:
the finding only guards against an unlikely later edit, is polish, or will be fixed by the next
change to that code anyway. It leaves the mark off when the finding lets a bug, a security gap or
a wrong decision through that nothing else would catch, or leaves text an agent will act on wrongly
(a stale ADR, doc or prompt), and whenever it can't tell. `file-review-follow-up.sh` files only the
unmarked minor findings and counts the marked ones in the ticket. When every finding left over is
marked, it files nothing. The marked findings stay in the pull request's review.

## Consequences

- Fewer follow-up tickets, each more likely to be labeled `ready`. A marked finding left at merge
  is dropped unless the owner files it from the review themselves.
- The mark comes after `**minor**`, so `post-review.sh` and the Conductor's `MINOR_FINDING`, which
  match the severity's prefix, count it as minor unchanged. `test-post-review.sh` and the
  Conductor's `evidence.test.ts` pin that, and `test-file-review-follow-up.sh` pins the filing.
- If a closed `review-follow-up` issue turns out to be one the reviewer should have marked, or a
  marked one later causes a bug, the remedy is the criteria in `reviewer.md`.
