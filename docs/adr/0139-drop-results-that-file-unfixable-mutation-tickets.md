# 0139. Drop the reused results that file unfixable Mutation tickets

- **Status:** Accepted
- **Date:** 2027-01-01
- **Amends:** [ADR-0062](0062-incremental-nightly-mutation-testing.md) (which results a nightly run
  reuses)

## Context

On 2027-01-01 all five open Mutation tickets (#897, #910 to #913) asked for nothing that could be
built, and the lane had stopped. Two flaws in how the nightly run reuses results caused them:

- **A file that changes shards is reported twice.** Stryker copies the results of files it didn't
  mutate this time into each new incremental file and report. Shards are cut by size
  ([ADR-0078](0078-shard-the-nightly-mutation-run.md)), so when the Archetype files arrived, seven
  files moved to the next shard, and the old shard kept reporting them. The ticket filer counts
  identical mutants, so that asking for one doesn't hide another
  ([ADR-0051](0051-nightly-mutation-tickets.md)): it took each second copy for a mutant no ticket
  had asked about. That refiled mutants earlier tickets had settled as equivalent (#911, #913).
- **A static survivor is never retested.** Stryker retests a survivor when a new test covers it. A
  static mutant (code that runs on import, such as the Archetype files' data) has no covering tests
  on record, so its result is reused whatever tests are added. #898 to #901 killed the mutants of
  #897, #910 and #912, and the runs after them still reported those as survivors. ADR-0062 left this
  to Sunday's full run, which doesn't always finish: one API shard hit its limit on 2026-12-27.

Two kinds of mutant no test can kill were also still being made: the span name in `Effect.withSpan`
(the ignorer knew only `Effect.fn`), and the data in test fixtures. `archetype-fixture.ts`, with 32
survivors, was among the next files to be filed.

## Options considered

1. **Run with `--force` every night.** Nothing is ever stale, but every night is a full run, which is
   what ADR-0062 had to end.
2. **Have the filer run Stryker on each mutant before it files it.** Catches every stale result, but
   the job that holds `issues: write` would then run the repository's code and need Postgres.
3. **Drop those results from the incremental file before Stryker reads it (chosen).** Stryker then
   tests those mutants like new ones, and everything else is still reused.

## Decision

Option 3. After a shard restores its results, `tools/stryker/prune-incremental.mjs` removes the
files the shard no longer mutates and the static mutants that survived.

The API's Stryker config also leaves out `*-fixture.ts`, and its ignorer covers `Effect.withSpan`.

## Consequences

- Each file is in one shard's report, so a settled mutant isn't asked about again when shards shift.
- A static survivor is tested again every incremental night, at the cost of the whole suite each.
  There were about 115 on 2027-01-01, nearly all of them stale or in the fixture; about 20 should
  remain.
- A mutant that is equivalent in a way only a reader can see is still filed once. Closing its ticket
  as completed settles it ([ADR-0068](0068-mutation-disables-that-would-hide-too-much.md)); closing
  it as not planned stops tickets for the whole file.
- A fixture must be named `*-fixture.ts` to be left out.
- Revisit if static survivors grow enough to push a shard towards its time limit.
