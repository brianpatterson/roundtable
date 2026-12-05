# 0098. Close a step's docs with its batch's retro

- **Status:** Accepted, amended by [ADR-0111](0111-the-batch-pull-request-closes-its-steps-docs.md) (a Batch's step docs are closed on its Batch branch, so the Batch pull request marks the step built)
- **Date:** 2026-12-02

## Context

Each ticket updates the docs its own change makes wrong: `docs/architecture.md`, ADRs, and a
glossary term's _(planned)_ mark (CLAUDE.md rule 4, the pull request template, the reviewer). Some
docs describe a whole step instead, and no ticket finishes a step:

- **The roadmap's ✅** was written by the _next_ step's design pull request (5a's by #323, 5b's by
  #403), so a built step read as unbuilt until another was designed. 5c merged on 2026-12-01 with
  no ✅.
- **Inline _(planned)_ marks** inside another term's entry: Persona's "_(planned)_ its resume and
  cover letter" outlived 5b, which removed **Document**'s own mark.
- **`CLAUDE.md`**, which the factory may not edit, listed the modules and missed `personas` and
  `support` for twelve days.

The investigation is in [docs/research/2026-12-docs-drift.md](../research/2026-12-docs-drift.md).
A design session read the stale docs and took a built feature for a planned one.

The one moment a step is known to be done is when its batch's last ticket closes. That is when the
retro runs ([ADR-0064](0064-factory-retro-per-batch.md)), and its findings already go to a
human-run session (`/plan-step` §7) that may edit `.github/`, `.claude/` and `CLAUDE.md`.

## Options considered

1. **A last docs ticket in every batch**: the factory writes it. It can't edit `CLAUDE.md`, and each
   ticket costs a build and a review.
2. **A line in the reviewer's prompt**: cheap, but it sees one ticket at a time, so it can't know a
   step is done.
3. **A step for the Conductor or the batch merger at batch close**: they decide and act. Neither
   writes prose.
4. **The retro checks the docs, and the pull request that applies the retro closes the step**:
   the step is known to be done there, the evidence is already there, and so is the hand that can
   edit Owner paths.

## Decision

Option 4. The retro adds one `docs` finding listing what the finished spec left stale: its
roadmap step not marked ✅, a term it built still marked _(planned)_ (inline marks included), and a
module folder missing from `docs/architecture.md`'s table or a `CLAUDE.md` statement the batch
made untrue. `/plan-step` §7 always ticks the step's roadmap entry in the retro's pull request, and
applies the `docs` finding with the rest. `CLAUDE.md` stops listing the modules and points at
`docs/architecture.md`'s table, which rule 11 keeps current.

## Consequences

- A step reads as built once its retro's pull request merges, usually the same day as the batch,
  not when the next step is designed.
- The retro's scope grows past the environment's friction (ADR-0064). The finding is **low** and
  is kept apart from friction, so it doesn't crowd out the findings that improve the factory.
- A hand-built step has no retro: `/plan-step` already writes its roadmap entry in the first
  hand-built pull request.
- The retro judges which terms a batch built, which is a judgement call. If marks keep slipping
  past it, add a mechanical `check:glossary` (proposal 5 in the research note).
