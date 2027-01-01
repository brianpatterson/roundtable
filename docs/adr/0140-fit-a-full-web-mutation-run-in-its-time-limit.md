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

A first try, ten shards of 90 minutes without the catalogs, finished seven shards, in 39 to 86
minutes. Cost follows a few files, not bytes: each of the 60 mutants on import in
`html-to-markdown.ts` takes about a minute. Many such mutants also timed out, because four copies of
the suite share a runner, and a timed-out mutant counts as killed.

## Options considered

1. **Only raise the time limit.** Four shards would need about four hours or more, and grow.
2. **Save a shard's results when it runs out of time**, so that the next night continues. Stryker
   writes its results only at the end, so this means running each shard in pieces, each with its own
   first run of the suite (4 to 6 minutes), every night.
3. **`ignoreStatic`.** Turned down in ADR-0078: the rest of those mutants are real code.
4. **Leave out the catalogs, and add shards and time (chosen).** Minutes are free on a public
   repository, and only a full run needs them.

## Decision

Option 4. The web app runs in twenty shards, at most ten at once, each limited to 180 minutes, and
its catalogs aren't mutated. Stryker's first run of the suite gets 15 minutes, and its
`timeoutFactor` is 4, as for the API.

## Consequences

- A night with no earlier results finishes, and so saves results for the next one. It and Sunday's
  full run take a few hours; other nights mutate only what changed.
- A nightly run starts at most 15 jobs at once, of the 20 GitHub's free plan runs for an account.
- Nothing mutates the catalogs, so if `i18n.test.ts` stopped refusing blank text, no Mutation ticket
  would say so. Nor does one say that a group of Fantasy's words could go unnoticed: it falls back to
  English.
- Revisit when a full web shard passes 150 minutes: add shards, or if one file is most of it, take
  option 2.
