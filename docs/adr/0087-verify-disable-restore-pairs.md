# 0087. Check a `disable` … `restore` pair like a `next-line` comment, by what Stryker says it hides

- **Status:** Accepted; `next-line` disables inside a pair no longer make it `other`, and a mutant both name counts for the `next-line` one, by [ADR-0118](0118-nested-next-line-disables.md)
- **Date:** 2026-11-29
- **Amends:** [ADR-0084](0084-verify-stryker-disables.md) (which comments the disable check tests,
  and how it finds their mutants)

## Context

ADR-0084's disable check lets a Mutation pull request merge itself with
`// Stryker disable next-line <Mutator>: <reason>` comments once every mutant they hide survives the
pull request's tests and the verifier's. It left every other form to the Owner, block
`disable` … `restore` pairs among them. Yet [ADR-0068](0068-mutation-disables-that-would-hide-too-much.md)
and the implementer's instructions call for a pair exactly where a `next-line` comment can't go: at
the end of a block (PR 194), or between two `case` labels, where Oxlint's `no-fallthrough` flags it.
On #338 the reviewer asked for a disable on such a mutant, the rework added a pair, and a pull
request that could have merged itself went to the Owner.

#338 also showed why the comment's own lines can't be trusted. Its first `restore` sat at the end
of the `switch`, just above the `}`. Stryker reads a directive only as the leading comment of a
node it visits (`DirectiveBookkeeper.processStrykerDirectives`), and a comment there leads none.
So the restore never applied, and the disable hid about 30 ConditionalExpression mutants down to
the end of the file. A check that counted only the mutants between the two lines would have passed
it. The reviewer caught it by reading the report; the check has to catch it without help.

## Options considered

1. **Leave pairs to the Owner.** They keep coming to the Owner for the reasons above, and the
   reviewer keeps asking for disables that cause it.
2. **Check a pair by its lines.** Mutants by the named mutators that start between the comments.
   Cons: wrong whenever Stryker doesn't apply the `restore`, which is the case that matters (#338).
3. **Check what Stryker hides (chosen).** Run Stryker's own instrumenter on the file twice, as the
   pull request has it and with its new comments switched off. The mutants it ignores in the first
   and not the second are exactly the ones the comments hide. This takes seconds, runs none of the
   pull request's code (it parses the file) and uses main's install. The check then requires each
   of those mutants to lie within its comment's lines, and to survive both runs.

## Decision

Option 3, for `next-line` comments too.

- **The forms.** Each on a line of its own, naming its mutators (never `all`, in any case):
  `// Stryker disable next-line <Mutators>: <reason>`, as before; and
  `// Stryker disable <Mutators>: <reason>` whose next change in the diff is
  `// Stryker restore <Mutators>`, the same set, with 1 to 20 lines between them
  (`tools/stryker/disables.mjs`, `maxSpan`). Any other block comment, an unpaired one, or one with a
  change between its two lines is `other`, and the pull request stays the Owner's. Added blank
  lines are no change: #338's fix put one beside its moved `restore`.
- **What a comment hides.** `disables.mjs hidden` loads `@stryker-mutator/instrumenter` beside the
  app's `@stryker-mutator/core` and instruments the file with the comments on and off. The file's
  other comments ignore the same mutants both times and cancel out. Lines and columns are converted
  to the report's (1-based).
- **The check.** It passes when every hidden mutant starts within a comment's lines (the line after
  a `next-line` comment, strictly between a pair's two), every comment hides at least one, and
  every one of them is `Survived` or `NoCoverage` in the run with the comments switched off. A
  hidden mutant outside every comment fails it, naming the line (a `restore` Stryker didn't apply).
- **The verifier** gets each comment with the mutants it hides (`disables.mjs claims`), so it attacks
  what is hidden, not what the comment says.
- **The gate.** `mutation-merge.sh`'s line pattern also admits block `disable` and `restore` lines
  and blank ones. It reads one line at a time; whether a `disable` has its `restore` is the check's,
  and an unpaired one fails it. `test-mutation-merge.sh` keeps the pattern and `classify` in step.
- **The reviewer** raises no finding asking for a disable on a mutant left alive and named: it's the
  implementer's choice, and a kind the check doesn't accept hands the pull request to the Owner.
  A `restore` just above a closing `}` is blocking.

## Consequences

- Pull requests with a pair, like #338, merge themselves when the pair holds, and fail the check
  when it hides more than its lines.
- The check now relies on the instrumenter's API (`new Instrumenter(logger).instrument(files,
options)`), which isn't Stryker's public interface. A Stryker upgrade that changes it fails the
  `Switch the comments off` step, and so every check, closed: the pull request goes to the Owner
  until it's fixed. `scripts/test-stryker-disables.sh` runs the real instrumenter on every commit,
  so the upgrade's own pull request shows it first.
- The instrumenter runs without the app's ignorers (`effect-names` in the API). A comment over a
  mutant one of them already ignores fails the check, because that mutant is `Ignored` in the run,
  and goes to the Owner. Rare, and it fails closed.
- Revisit if 20 lines proves too few or too many, or if Stryker gains a way to report what each
  directive ignores without instrumenting twice.
