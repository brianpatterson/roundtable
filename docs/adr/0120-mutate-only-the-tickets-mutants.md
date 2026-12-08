# 0120. Mutate only a Mutation ticket's own mutants on its pull request

- **Status:** Accepted
- **Date:** 2026-12-08
- **Amends:** [ADR-0069](0069-stryker-on-mutation-pull-requests.md) (what CI's `mutation` job
  mutates) and [ADR-0089](0089-stryker-runs-finish-inside-their-steps.md)

## Context

CI's `mutation` job ran Stryker on the whole of a Mutation ticket's file. On pull request #615
(`better-auth.ts`, #610), that was 183 mutants. 148 were static, and each static mutant reruns all
1,025 API tests. The job reached 55 in its 23 minutes and left no report. The implementer's own
run had not finished either, so it opened a draft. The review blocked it, Rework had no code to
push that would run CI again, and it went to the Owner. ADR-0089 saw this coming for the
killed-set check, and narrowed the disable check to the lines it reads. The `mutation` job and
the implementer still mutated the whole file. The ticket lists at most 25 mutants, and those are
all the review and `mutation-merge.sh` need.

## Options considered

1. **Raise the time limits.** All of `better-auth.ts` would take hours. Review's 90-minute budget
   (ADR-0085) waits on CI.
2. **`ignoreStatic`.** That skips static mutants, but a ticket's mutants are often static
   themselves.
3. **Mutate the lines the ticket names.** But those lines come from the nightly run, and they
   move: a disable comment above a mutant moves it down a line. A one-line range also misses a
   mutant spanning several lines (a `BlockStatement`), since Stryker keeps a mutant only when it
   lies wholly inside a range.
4. **Find each listed mutant again in the head's file, and mutate its lines.** Chosen.

## Decision

`tools/stryker/ticket-mutants.mjs` reads the ticket's list of mutants (line, mutator,
replacement). It runs Stryker's own instrumenter on the file as the pull request has it. For each
listed mutant, it first moves the listed line by the file's diff from the commit the nightly run
mutated, which the ticket records, to the pull request's merge commit: main's changes since and
the lines the pull request adds above it, such as disable comments. A ticket from before the
commit was recorded is moved by the pull request's changes alone. It then takes the mutant
with the same mutator and replacement nearest that line that no other listed one took, the lower
of two as near, and prints a `--mutate` range spanning all of that mutant's lines. Matching by
the listed line alone could take a same-kind mutant just above, which the ticket didn't list
because it was killed, and leave the listed one unrun without a word. CI's `mutation` job runs
Stryker on those ranges. When the ticket lists no mutants, or none is found, it runs the whole
file, as before. The implementer's instructions and the ticket's acceptance criterion use the
same ranges for its own check.

## Consequences

- An API ticket's Stryker run takes the initial test run plus about one full suite run per listed
  mutant, not per mutant in the file.
- The review's report says which ran, the ticket's lines or the whole file, and counts only what
  ran. A mutant elsewhere in the file that a new
  disable comment hides isn't in it. The disable check still finds those with the instrumenter
  (ADR-0084).
- A listed mutant that can't be found again (main or the pull request changed its code) isn't
  mutated, so the report has no line for it, just as for a killed one. The job annotates it as a
  warning and uploads the list beside the report, and the review's report lists it as not
  checked, which the reviewer treats as not verified.
