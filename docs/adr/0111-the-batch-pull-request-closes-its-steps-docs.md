# 0111. Close a Batch's step docs on its Batch branch, so the Batch pull request marks the step built

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

[ADR-0098](0098-close-a-steps-docs-with-its-retro.md) has the batch retrospective list the docs a
finished spec left stale (its `docs` finding), and the pull request that applies the retro close
them: the roadmap's ✅, _(planned)_ marks, `CLAUDE.md` statements. It assumed that a step is done
"when its batch's last ticket closes", which held when tickets merged into `main`.

Batches ([ADR-0082](0082-batch-branches-through-the-conductor.md)) changed that. A Ticket now
merges into `batch/<spec>`, and the batch merger starts the retro when it opens the Batch pull
request, before that pull request reaches `main`. So:

- Every Batch's retro says the step "is built, but the roadmap still describes it as unbuilt"
  (retros #509 and #521), when on `main` it isn't built yet.
- The retro's pull request goes to `main`. `/plan-step` §7 says it must merge after the Batch
  pull request, or `main` calls the step built before its code is there, but nothing enforces
  that order. The same holds for a `CLAUDE.md` statement the Batch makes true (#521's
  `ModeProvider`).
- The retro's pull request can't merge until the owner has merged the Batch, though its friction
  findings (`.github/`, `CLAUDE.md` rules) don't depend on it.

## Options considered

1. **Keep ADR-0098, and reword the retro**: say "built once Batch #<pr> merges". The ordering
   still rests on the owner remembering it.
2. **The batch merger writes the ✅** on `batch/<spec>` before opening the Batch pull request. It
   would have to find the step's line in prose and write prose, which ADR-0098 already rejected
   (its option 3), and it can't fix a `CLAUDE.md` statement or a glossary mark.
3. **The owner's session closes the step's docs in a pull request into `batch/<spec>`**: the Batch
   pull request then carries them, so `main` reads the step as built in the same merge that
   brings its code. The retro's other findings go to `main` on their own, in any order.

## Decision

Option 3, for a Spec built as a Batch. `/plan-step` §7 commits the step's docs (the roadmap's ✅,
with ", merged as Batch [#<pr>](…)", and the retro's `docs` finding) on a branch from
`batch/<spec>`, and the owner merges that into `batch/<spec>` (an admin bypasses the `batch/**`
ruleset, as for a Ticket handed over). The retro's pull request to `main` holds only its other
findings, and no longer waits for the Batch. The retro writes its `docs` finding for that: the
step is built once the Batch pull request merges, and the finding's changes go on `batch/<spec>`.

A Spec whose tickets merged into `main` (no Batch) keeps ADR-0098 unchanged: its step is built when
the retro runs, and the retro's pull request closes the docs.

## Consequences

- `main` reads a Batch's step as built exactly when its code lands, with no merge order to
  remember. A Batch pull request merged without its docs commit still leaves the step unmarked,
  as before: the retro's `docs` finding stays open until it's applied.
- Applying a Batch's retro takes two pull requests, one into `batch/<spec>` and one into `main`,
  when it has findings beyond `docs`.
- A commit the owner merges into `batch/<spec>` after the Batch pull request opens reruns that
  pull request's CI and review. Every Ticket is closed by then, so the Conductor no longer asks
  the batch merger to update the Batch (ADR-0091), and nothing else changes.
- Amends ADR-0098 for Batches only; its other decisions (what the `docs` finding lists, that the
  retro writes it) stand.
