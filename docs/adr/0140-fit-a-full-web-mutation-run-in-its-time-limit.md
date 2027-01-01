# 0140. Fit a full web mutation run in its time limit again

- **Status:** Accepted
- **Date:** 2027-01-01
- **Amends:** [ADR-0078](0078-shard-the-nightly-mutation-run.md) (the web app's shards and time
  limit) and [ADR-0027](0027-mutation-testing-stryker.md) (which web files are mutated)

## Context

No web shard finished a nightly run from 2026-12-22 to 2027-01-01, so no web Mutation tickets were
filed. On 2026-12-22 the results saved the day before were gone from the Actions cache (most likely
evicted), so every shard ran in full, and a full run no longer fit 45 minutes: the app had grown from
2,028 mutants when ADR-0078 cut it into four shards to about 10,500. A shard that doesn't finish
saves nothing, so the next night was full too, and couldn't recover. From 2026-12-27 some shards
failed sooner: their first run of the whole suite passed Stryker's default limit of 5 minutes.

About 900 of the mutants are text in the word catalogs (`en.ts`, `en.fantasy.ts`). That text is read
on import, so each one reruns the whole suite: they are about two thirds of the mutants that do, and
those take most of the time. All Stryker can do there is blank a text (774 mutants), which
`shell/i18n.test.ts` already refuses in any catalog, or empty a group of them (129), which fails the
type check where a page reads an English one.

## Options considered

1. **Only raise the time limit.** Stryker put one shard's full run at over five hours.
2. **Save a shard's results when it runs out of time**, so that the next night continues. Stryker
   writes its results only at the end, so this means running each shard in pieces, each with its own
   first run of the suite, and nights that report only part of the app.
3. **`ignoreStatic`.** Turned down in ADR-0078: the rest of those mutants are real code.
4. **Leave out the catalogs, and add shards and time (chosen).** Minutes are free on a public
   repository.

## Decision

Option 4. The web app runs in ten shards of at most 90 minutes, like the API's, and its catalogs
aren't mutated. Stryker's first run of the suite gets 15 minutes.

## Consequences

- A night with no earlier results finishes, and so saves results for the next one.
- Nothing mutates the catalogs, so if `i18n.test.ts` stopped refusing blank text, no Mutation ticket
  would say so. Nor does one say that a group of Fantasy's words could go unnoticed: it falls back to
  English.
- A nightly run starts up to 15 jobs at once, of the 20 GitHub's free plan runs for an account.
- Revisit by adding shards when a full web shard passes 60 minutes. Past 20 jobs in all, take option 2.
