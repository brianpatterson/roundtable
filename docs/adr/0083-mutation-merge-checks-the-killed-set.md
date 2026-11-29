# 0083. Merge a Mutation pull request that removes tests when Stryker shows nothing was lost

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** [ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md) (the
  merge's scope gate)

## Context

ADR-0080's merge leaves the Owner every Mutation pull request in which a removed line held a test
or an assertion (`it(`, `test(`, `describe(`, `expect(`). That gate is a pattern on the diff. It
can't tell a test deleted to make `pnpm check` pass from an assertion rewritten to be stricter: both
remove an `expect(` line. So the Owner gets both, and is asked to judge whether the agent's reason
holds. The Owner said they mostly don't read or follow those reasons, so the handover adds a step
without adding a check.

What the Owner would actually be checking is a question Stryker can answer: does main still check
everything it checked before? If every mutant the base's tests detect is still detected with the
pull request's tests, the removed lines detected nothing the remaining tests don't. That holds
whatever the agent claims, and nobody has to read the diff to know it.

Two other handovers are out of scope here. Skipped or focused tests stay the Owner's (a Mutation
pull request has no reason to add one). Stryker disable comments stay the Owner's until a separate
check can stand in for the Owner on them (an adversarial agent that tries to kill the mutant, in a
later ADR).

## Options considered

1. **Leave it.** The Owner keeps a handover they don't really review.
2. **Trust the reviewer.** Merge when the reviewer passes it. It's the same judgment the Owner
   skips, made by an agent reading the implementer's reasons.
3. **Compare what the base's and the head's tests detect, with Stryker, in CI (chosen).** A
   mechanical verdict on the one thing that matters about a removed test.
4. **Compare line coverage instead.** Cheaper, but coverage counts lines that run, not behavior
   that's checked. An `expect` removed from a line that still runs keeps coverage the same.

## Decision

Option 3.

- **The check.** When a Mutation pull request's diff removes any line from a test file, CI's
  `mutation` job ([ADR-0069](0069-stryker-on-mutation-pull-requests.md)) runs Stryker twice more on
  the same files. The files are the ticket's file and every source file the shrinking test files
  import directly by a relative path, in either the head's or the base's version of each, so an
  import deleted with its test still counts (`tools/stryker/killed-set.mjs targets`). The first run uses the base's
  version of every test file the pull request touches (`git restore --source=<merge base>`, which
  also removes the files it added). The second uses the head's. The base's run goes first, before any
  test the pull request wrote has run. `killed-set.mjs compare` then lists every mutant (same file,
  place, mutator and replacement) that the base's run detected, Killed or Timeout, and the head's
  didn't, within those files. Only when that list is empty does the job upload the
  `killed-set-kept` artifact. The base's report, and a copy of the comparator, are written before
  the pull request's tests run. Their SHA-256 sums go into a step output, which those tests can't
  change, and the comparison checks both files against them, runs that copy, and passes only on
  its "still detect all" line.
- **The gate.** In `mutation-merge.sh`, a removed line that held a test or an assertion no longer
  sends a pull request to the Owner by itself. Once CI has finished, the pull request also needs
  `killed-set-kept` on CI's run on its head. Without it (a mutant lost, a run that failed or timed
  out, a test file outside the ticket's app, a renamed test file), it's the Owner's, with a comment
  saying why, as before.
- **Stryker's reports are off limits to tests.** The head's run executes the pull request's tests,
  which could write a report themselves. So an added line naming `reports/mutation`,
  `mutation.json` or `killed-set` sends the pull request to the Owner, next to the Stryker comments
  ADR-0080 already sends there.

Everything else in ADR-0080's gate is unchanged: only a module's test files, added or modified; no
skips; no Stryker comments; up to date with main; green; reviewed ✅.

## Consequences

- A Mutation pull request that tidies, replaces or strengthens an existing test now merges itself
  when nothing it removed was doing work the rest doesn't. The Owner sees only the ones where
  something was lost, or the check couldn't run.
- Those pull requests take longer in CI: up to two more Stryker runs, on more files than the
  ticket's. The web app's take seconds; the API's minutes. The job's limit goes from 40 to 95
  minutes, three runs of up to 25 minutes each plus setup. Pull requests that only add lines run nothing
  more.
- The check covers only the source files the shrinking tests import directly (`from '…'`; not
  side-effect imports, `vi.mock` or dynamic `import()`). It doesn't follow
  what those files import in turn, imports through a path alias, or an `index.ts` re-export (a
  component imported from `design-system/` isn't mutated). So a removed test whose only unique kill
  was elsewhere passes: if `Rounds.test.tsx` lost the assertions that kill `Chip`'s mutants, `Chip`
  wouldn't be mutated. Following imports transitively would catch that, but would mutate much of
  the app on every such pull request, and the API's runs already take minutes. It's acceptable for
  unit tests next to their module, and the next nightly run still reports what was lost, as a new
  Mutation ticket. Widen the targets if a merged deletion is found to have lost something.
- "Detected" is what Stryker reports. A test that turns flaky and times out counts as detecting a
  mutant, in both runs alike. The comparison is only as good as the runs, and a run that fails
  means no verdict, never a pass.
- The verdict is computed in the same job that runs the pull request's tests. The base's report is
  pinned by its hash, but the head's comes from running those tests, so a test written to fake it
  could pass the gate. The added-line rule above (which catches only literal names), the
  reviewer's reading of the diff and the next nightly run (which would show the lost mutants again
  as a new ticket) stand against that. Moving the comparison to a job that runs no pull request
  code wouldn't remove it.
- Revisit when disables get their own check, or if the extra CI time on the API starts to hold
  the nightly lane back.
