# 0105. Read a design cold and review it at the stated scale before the docs pull request

- **Status:** Accepted, amended by [ADR-0106](0106-scale-deferral-covers-capacity-only.md) (only capacity and performance concerns defer for scale; every correctness bug is exempt; `/plan-step`'s owner-triaged deferral is the one time an agent adds a §8 row)
- **Date:** 2026-12-02

## Context

A docs pull request from `/plan-step` decides what the factory builds: its implementers read the
ADRs, glossary and tickets with no other context, and build what they say
([ADR-0101](0101-review-findings-get-fixed.md)). Two kinds of review finding on those pull requests
cost the owner rounds:

- **Ambiguities marked minor.** ADR-0101 grades a design that "only leaves room for a mistake" as
  minor. Some of those are exactly the mistakes a low-context implementer makes: #445's `theme`
  meant a Mode in one step and a Theme in the next. Auto-fix gets up to three passes at them
  ([ADR-0104](0104-auto-fix-up-to-three-minor-passes.md)), but each round is a commit, CI and a
  review, and the reviewer finds new ones on each fresh read.
- **Findings that only matter at scale.** Roundtable has no users but the owner. A finding that
  needs thousands of users or rows to bite (pagination, caching, a queue, an index for a query on
  a handful of rows) costs a fix the design doesn't need, and nothing records that it was skipped
  on purpose, so the next review raises it again.

`/plan-step`'s section 3 already reviews the design as if built, but in the session that grilled it:
it knows what each sentence meant, so it can't see where another reader would guess.

## Options considered

1. **Keep relying on the CI review and Auto-fix.** No new work, but every ambiguity costs a round
   after the pull request opens, and the scale findings keep coming.
2. **Grade ambiguities blocking in `reviewer.md`.** Catches more before merge, but it changes
   ADR-0101's severities on every pull request, and still finds them only after the pull request
   opens.
3. **Before the pull request: a cold read and a local review, each by a fresh agent; plus a stated
   scale the reviewer respects.** The cold reader plays the implementer with only the branch, and
   lists where it had to guess. The local reviewer runs `reviewer.md` on the branch. Deferred
   scale work is recorded in `docs/architecture.md` §8, and the reviewer doesn't raise what §2's
   scale or a §8 row rules out.

## Decision

Option 3.

- `/plan-step` section 3, before opening the docs pull request, has a fresh subagent read the design
  as the implementer would (`.github/factory/implementer.md`), given only the branch and the
  roadmap step, never the grilling or what the design meant. Every guess it reports is fixed in
  the docs. Then a fresh subagent runs `reviewer.md` on the branch's diff, for up to three rounds,
  until it raises nothing blocking or minor. The owner triages each finding: fix it, defer it, or
  decline it. Section 4 runs the cold read again on the ticket drafts.
- A decision to skip something until the product needs it is a row in `docs/architecture.md` §8,
  "Known limits and what changes at scale": its trigger and the change. Grilling records them as
  they're made.
- `reviewer.md` reads §2 and §8 as the scale to review at. A concern that only matters beyond §2's
  "Now" column, or that a §8 row with a measurable trigger already defers, is not a finding. A row the pull request itself
  adds counts only on a pull request the owner opened (theirs or `/plan-step`'s), only
  when its trigger is measurable and the concern is scale-only, and the review names it in its
  opening paragraph. On a ticket's pull request the deferral isn't the implementer's to make, and `CLAUDE.md`
  forbids any agent settling a review finding, Auto-fix on the owner's pull requests included,
  from adding a row. One §8 doesn't cover yet goes
  under **Follow-ups** as a row to add, which starts no rework and files no ticket. Security
  findings are exempt (one attacker is enough at any scale), and so is a bug one user can hit; A06's size and rate limits are security, not scale.

## Consequences

- Ambiguities are found before the pull request, by an agent with the implementer's context
  rather than the planner's. Each step costs two or more subagent runs in the planning session.
- The CI review of a docs pull request should mostly confirm. If its minor findings stay common
  after a few steps, the cold read's prompt is missing something, and ADR-0101's grading of
  ambiguities (option 2) is worth reconsidering.
- §8 becomes the list of what Roundtable chose not to build yet. A §8 row must name a measurable
  trigger, or it defers forever; when one fires, it's a roadmap step.
- The reviewer can wave through a real problem by calling it scale. The security exemption covers
  the worst case; the owner sees each Follow-up and can disagree.
- Hand builds get the same cold read and review on their docs, in the first hand-built pull
  request.
