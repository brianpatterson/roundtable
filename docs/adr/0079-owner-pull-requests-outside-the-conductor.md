# 0079. Review and answer the Owner's own pull requests from their events while the Conductor is on

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

[ADR-0077](0077-wire-the-conductor.md) turned off Review's triggers and the `implement` job while
`FACTORY_CONDUCTOR` is `on`, leaving every review and every answer to `@claude` to the Conductor.
But the Conductor's Work items are Tickets and the pull requests `gather` lists: those labeled
`factory` or `autofix`, or Dependabot's (`PULL_REQUEST_LABELS` in `tools/conductor/gather.ts`). The
Owner's own pull requests, unlabeled, aren't among them. So with the switch on, the reviewer would
stop reviewing them, though it reviews every pull request today
([ADR-0033](0033-review-every-pull-request.md)), and `@claude` on them would go unanswered. The
dry run after #307 merged showed the gap: the Owner's #308 isn't a Work item, and only Review's own
trigger reviewed it.

## Options considered

1. **`gather` lists every open pull request** of this repository. The Conductor would review and
   answer them all, but the Owner's pull requests would enter its queue and its rules (Attempts,
   hand-overs, the build slot) that were written for the factory's work.
2. **Review and `implement` keep their own triggers for what the Conductor doesn't see.** Each
   checks whether the pull request is a Work item, by `gather`'s rule, and leaves only those to the
   Conductor.

## Decision

Option 2. While the switch is on:

- Review's CI and `review`-label triggers still run. `select` skips a pull request labeled
  `factory` or `autofix`, or opened by Dependabot, since the Conductor starts that one's review,
  and reviews every other as before, setting its `factory` status as before.
- `implement` still answers the Owner's `@claude` on a pull request without those labels and not
  Dependabot's. The `mention` Executor answers on the factory's own.
- `test-conductor-wiring.sh` holds both rules to `gather.ts`'s.

This amends ADR-0077. Rework, the CI fixer and the conflict resolver act only on the factory's pull
requests (and the CI fixer on `autofix`), which are Work items, so they stay with the Conductor.

## Consequences

- The Owner's own pull requests are reviewed and answered the same way whether the Conductor is on
  or off.
- Labeling an Owner's pull request `autofix` hands it to the Conductor, reviews included.
- If `gather`'s rule for which pull requests are Work items changes, the wiring test fails until
  Review and `implement` follow it.
