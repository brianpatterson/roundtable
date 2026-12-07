# 0118. Let a `disable` … `restore` pair hold `next-line` disables

- **Status:** Accepted
- **Date:** 2026-12-07
- **Amends:** [ADR-0087](0087-verify-disable-restore-pairs.md) (which `disable` … `restore` pairs
  the disable check accepts)

## Context

ADR-0087 accepts a block `disable` only when the next change the diff makes is its `restore`: "one
with a change between its two lines is `other`", and the Mutation pull request goes to the Owner.
That rule also caught `next-line` disables inside the pair, which are no change the check can't
vouch for. It cost two Owner hand-overs: PR 594 (PageHeader), whose rework regrouped the comments,
and PR 600 (`apps/web/src/shell/router.tsx`), a `disable ArrayDeclaration` … `restore
ArrayDeclaration` pair around a `useLayoutEffect` with a `next-line` disable on each of two lines
inside it. PR 600's reviewer called that pair valid; the `stryker-disables` status failed in 27
seconds with "nothing to check here".

Nesting is sound with how Stryker applies comments. Its `DirectiveBookkeeper` keeps a chain of
rules: a block `disable` pushes a rule for its mutators, a `next-line` disable pushes one for its
mutators on one line, and a mutant is ignored when any rule in the chain matches it. A `next-line`
rule inside a block leaves the block's rule as it was, and the `restore` still ends it.

## Options considered

1. **Tell the implementer never to nest, and the reviewer to block it.** Cons: the layout is the
   natural one (PR 600's reviewer saw nothing wrong), and regrouping into one wider pair hides
   more mutants than the comments it replaces.
2. **Accept `next-line` disables inside a pair (chosen).** Each is an entry of its own, and the
   check attributes each hidden mutant to one comment.

## Decision

Option 2.

- **The form.** A block `disable` counts when the next change the diff makes, past any `next-line`
  disables, is its `restore`, with the same mutators and 1 to 20 lines between the pair's comments
  (nested ones included). Each nested `next-line` disable is an entry of its own. Any other change
  between them still makes the pair `other`; the `next-line` disables beside it count on their own.
- **Which comment a hidden mutant belongs to.** One whose lines it starts within (ADR-0087) and that
  names its mutator, ignoring case as Stryker does. When a nested `next-line` disable and its pair
  both qualify, the `next-line` one: a mutator both name counts once, for the comment nearest it.
  So a pair whose every mutant a nested comment claims hides nothing of its own, and fails the check
  like any comment that hides nothing.
- **What a comment hides** is still Stryker's instrumenter, with every new comment switched off at
  once, so nesting changes nothing there.

## Consequences

- Pull requests laid out like PR 600 merge themselves when their comments hold.
- `claims`, and so the verifier, see each mutant once, under the comment that hides it.
- Attribution now also checks the mutator, which a hidden mutant always matches for the comment
  that hides it; nothing else changes for comments that don't nest.
- Revisit if Stryker changes how a `next-line` directive combines with a block one.
