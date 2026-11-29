# 0078. Shard the nightly mutation run, and file tickets from the shards that finish

- **Status:** Accepted
- **Date:** 2026-11-28
- **Amends:** [ADR-0062](0062-incremental-nightly-mutation-testing.md) (one job per app, and
  results restored only for an unchanged key), [ADR-0051](0051-nightly-mutation-tickets.md)
  (tickets only when both apps' runs succeed)

## Context

ADR-0062 made the nightly run incremental, expecting most nights to finish in minutes. They
didn't: the cache key hashes inputs Stryker can't see (the lockfile, the contract, every
`index.ts`, the app's top-level files), and the factory merges several pull requests a day, so
almost every night had a new key, found no results, and ran in full. Meanwhile the code grew:
the web app from 1,225 mutants (2026-11-25) to 2,028 (2026-11-28), the API to 1,381. From
2026-11-26 every nightly run hit a time limit (45 minutes web, 90 API). A cancelled job saves no
results, so the next night was full again, and the `file` job, which needed both apps to
succeed, filed no `mutation` tickets for three days.

ADR-0062 named sharding as the next step if full runs approached the limits again.

## Options considered

1. **Raise the time limits again.** One line, but a full API run already passes 90 minutes and
   grows with every ticket; the limit would keep moving.
2. **Skip static mutants** (`ignoreStatic`). On the API they are a third of the mutants and most
   of the time, but they're real code (module-level values), and the report would stop covering
   them.
3. **Shard each app across jobs (chosen).** Every shard's full run is a fraction of the app's, so
   the limits hold as the code grows, by adding shards. Costs more jobs (free on a public
   repository), a dry run per shard, and a Postgres service per API shard.

## Decision

- **Shards.** `tools/stryker/shard.mjs` splits each Stryker config's `mutate` list when
  `MUTATION_SHARD=<i>/<n>` is set: the files in path order, cut into runs of about equal bytes
  (which tracked mutant counts best: correlation 0.93 web, 0.90 API, against operator or call
  counts), moving on at most one shard per file so none is empty. A new file moves only the files
  at a shard's edge, so the rest keep their incremental results. Without the variable the configs
  are unchanged, as is CI's one-file run (`--mutate`, [ADR-0069](0069-stryker-on-mutation-pull-requests.md)).
  The web app runs in four shards, the API in five, each a matrix job with `fail-fast: false`.
- **Results.** Each shard caches its own incremental file. It restores results for the same key
  if there are any, else the shard's latest. Sunday's full run still skips the cache.
- **Tickets.** `file` runs whatever the shards did, unless the run was cancelled (a newer run
  superseded it and will file instead), and files from the reports of the shards that finished.

## Consequences

- A shard's full run is about a quarter (web) or a fifth (API) of the app's, about a third for
  the largest shard, so a night with no usable cache still fits the limits, which stay at 45 and
  90 minutes.
- Between Sundays, a change Stryker can't see (a contract schema, a test helper) no longer forces
  a full run: results for code it affects can be stale until Sunday, as survivors already could
  be (ADR-0062). The mutation tickets are advisory and the implementer checks each survivor, so a
  stale one costs a ticket that finds nothing to do.
- A shard that fails or times out leaves its files out of that night's tickets, and the run is red;
  the others still file. Its files come back when it next finishes.
- Each shard's summary has its own score; there is no score for the whole app. Read the shards'
  reports together, or run Stryker locally, for that.
- Changing the number of shards changes every shard's cache prefix, so that night is full: within
  the limits, since that's what the shards are for.
- Revisit by adding shards when a shard's full run approaches its limit.
