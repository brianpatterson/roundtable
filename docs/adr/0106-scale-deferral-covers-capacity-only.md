# 0106. Defer only capacity and performance concerns for scale, never a correctness bug

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

[ADR-0105](0105-read-designs-cold-and-review-them-at-the-stated-scale.md) has the reviewer read
`docs/architecture.md` §2 and §8 as the scale to review at. Its decision says that "a concern that
only matters beyond §2's 'Now' column … is not a finding", and exempts security findings and "a bug
one user can hit".

Both are wider or narrower than meant. "A concern" covers more than capacity: a uniqueness
constraint that is global instead of per user is a correctness bug that only shows once a second
user signs up, and Roundtable has one user today. By ADR-0105's wording that bug is beyond the "Now"
column and isn't one user can hit, so it may be deferred. #455 set out to close that case, and #459
changed `reviewer.md` to say so ("The scale to review at"), and `CLAUDE.md` rule 4 to name
`/plan-step`'s owner-triaged deferral as the only time an agent adds a §8 row. ADR-0105 still says
the old thing, and `/plan-step`'s planner and `docs/factory/README.md` send readers to it.

`CLAUDE.md` rule 3 forbids editing an accepted ADR's decision, so the rule changes here.

## Options considered

1. **Leave ADR-0105 as it is.** `reviewer.md` is what the reviewer runs, but the planner reads ADRs
   when it drafts §8 rows, and could defer a two-user correctness bug by ADR-0105's words.
2. **Amend ADR-0105 with a short ADR** that states the narrowed rule, and mark 0105 as amended.

## Decision

Option 2. ADR-0105's scale rule now reads:

- **Only capacity and performance concerns defer for scale**: an index, a cache, pagination, a
  queue, a read replica, when they only matter beyond §2's "Now" column or a §8 row with a
  measurable trigger already defers them. Nothing else is deferred because Roundtable is small.
- **Every correctness bug is exempt**, whether one user can hit it or it takes two users together
  (a global uniqueness constraint that should be per user fails the second user's insert). So is
  every security finding, as before; A06's size and rate limits stay security, not scale.
- **Who may add a §8 row** to settle a review finding: only the owner. The one exception is
  `/plan-step`'s local review, where the owner has triaged the finding and decided to defer it
  (`CLAUDE.md` rule 4). No other agent, Auto-fix included, adds one.

The rest of ADR-0105 stands: the cold read, the local review, §8 rows needing a measurable trigger,
and how the reviewer treats a row the pull request adds. `reviewer.md`'s "The scale to review at"
already says this.

## Consequences

- The ADR, `reviewer.md` and `CLAUDE.md` say the same thing, so a planner or reviewer reading any of
  them reaches the same verdict on a two-user bug.
- Fewer findings can be waved through as scale: one that isn't about capacity or performance is
  reviewed at any size.
- If a finding turns up that is neither capacity nor correctness and still only matters at scale,
  this rule raises it; a new ADR would widen it again.
