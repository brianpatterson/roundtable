# 0090. Take the killed-set check's base side from the nightly run's reports

- **Status:** Accepted
- **Date:** 2026-11-30
- **Amends:** [ADR-0083](0083-mutation-merge-checks-the-killed-set.md) (where the base's side comes
  from)

## Context

ADR-0083's killed-set check runs Stryker twice on a Mutation pull request that removes lines from
a test file: once with the base's test files, once with the head's, on the ticket's file and every
source file those tests import. On an API file that's minutes per run, and on #360
(`better-auth.ts`) the base's run alone covered 214 mostly static mutants and ran out of time. ADR-0089
stopped such runs inside their steps and gave the check its own job, and named the next step if it
kept timing out: take the base's side from the nightly run's report.

The nightly run ([ADR-0078](0078-shard-the-nightly-mutation-run.md)) already mutates every file on
main, in shards, and keeps each shard's `mutation.json` as an artifact for 14 days. Those reports
are complete even on an incremental night ([ADR-0062](0062-incremental-nightly-mutation-testing.md)):
every mutant has a status, the reused ones included, and each file's entry carries the source
Stryker mutated. A Mutation ticket is filed from one of those runs, so its pull request usually
starts a few commits after the run it came from.

But the nightly run is on a main commit, not the pull request's merge base. Files can change in
between, and so can the tests the pull request edits.

## Options considered

1. **Keep running the base.** No new moving parts; the check keeps timing out on API files with
   many imports.
2. **Use the nightly only when nothing it covers has changed.** Every file to mutate and every test
   file the pull request touches must be as the nightly saw them; any difference runs the base in
   full.
3. **Per file: the nightly where it still holds, a run on the rest (chosen).** As 2, but decided
   for each file to mutate, so one changed file doesn't cost the others.
4. **Match mutants across changes.** Map each nightly mutant through the diff by mutator,
   replacement and place. Covers the most, but a wrong mapping passes a lost mutant, and it's the
   most code to get right.

## Decision

Option 3. CI's `killed-set` job takes the base's side as follows, before `pnpm install` and before
any of the pull request's code runs:

- **The run.** The newest completed `mutation.yml` run on main, started by its schedule or by hand
  (never a `pull_request` run, whose branch a fork could name main), whose commit is an ancestor of
  the merge base. Incremental or full, finished or with a shard that failed. The job gets
  `actions: read` to read it; a pull request can't write to a run on main.
- **The tests.** If any test file the pull request touches differs between that commit and the
  merge base, the nightly stands in for nothing. A mutant killed by any other test is killed in the
  head too, which runs the same tests, so only those files can hide a lost mutant.
- **The files.** For each file to mutate, a shard's report stands in for the base when the source it
  holds is the file at the merge base, byte for byte (`killed-set.mjs nightly`): the same text gives
  the same mutants at the same places. A file that changed, or that no finished shard's report
  holds, goes to a Stryker run with the base's test files, as before, on those files only.
- **The comparison.** `killed-set.mjs merge` joins the nightly's files and the run's into the
  base's report, which is hashed with the comparator before the head's tests run, as ADR-0083
  requires. The head's run, the comparison and the `killed-set-kept` artifact are unchanged.

`tools/stryker/killed-set-nightly.sh` does the first three, with a test against a stand-in `gh`
(`scripts/test-stryker-killed-set-nightly.sh`). Anything that stops the nightly from standing in
(no such run, an API error, a missing or unreadable artifact) leaves every file to the base's run,
which is ADR-0083's check as it was.

## Consequences

- On most Mutation pull requests the base's run disappears, and the check is one Stryker run: the
  head's. #360's three API files were all in that day's reports unchanged.
- The base's side for those files is now what main's tests detected at the nightly's commit, not at
  the merge base. They can differ in three ways. A test added in between that kills a mutant is in
  the head too, so it can't hide a loss. The other two can, and the pull request then merges with
  the loss missed:
  - A result the nightly reused incrementally can be stale: a survivor a newer test already kills
    (ADR-0062), which the pull request then removes. Sunday's full run clears these.
  - A file that is neither mutated nor one of the pull request's tests can change in between: a
    helper or a table the mutated file or its tests import. Neither check sees it (the byte check
    covers the mutated files, the `git diff` the pull request's test files), so a mutant that
    survived at the nightly's commit can be killed at the merge base by an unchanged test, which
    the pull request then trims. This happens after a full run too.

  The next nightly run reports such a survivor, as a new Mutation ticket, the backstop ADR-0083
  already relies on. Requiring the whole app unchanged since the nightly would close both, at the
  cost of most of the benefit, since main changes several times a day.

- The opposite error, a mutant the nightly counts as detected that the merge base doesn't, makes a
  lost mutant that isn't one. That pull request goes to the Owner, which is safe.
- The comparator itself and the run's choice come from the pull request's checkout, as ADR-0083's
  comparator already did. mutation-merge.sh merges only pull requests that change a module's test
  files, so one that changes them never merges by the check.
- The job's limit stays 65 minutes, for the fallback's two runs.
- Revisit if fallbacks turn out common (the pull request's test files changing after the nightly
  most often): then match by a later nightly, or by mutants (option 4).
