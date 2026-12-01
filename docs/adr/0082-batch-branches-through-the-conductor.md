# 0082. Run batch branches through the Conductor, behind a ruleset only the batch merger can write

- **Status:** Accepted; who reads the Owner paths, how migrations are vouched for and which review comment counts amended by [ADR-0088](0088-batch-merger-gates-as-built.md); when main is merged into a Batch amended by [ADR-0091](0091-open-the-batch-pull-request-without-main.md)
- **Date:** 2026-11-28

## Context

[ADR-0074](0074-batch-merges.md) decided that a Spec's Tickets merge into a `batch/<spec>` branch
on their own, and the Owner merges the Batch into `main` once. It was written before the
Conductor ([ADR-0075](0075-factory-conductor.md), wired by [ADR-0077](0077-wire-the-conductor.md)),
which now decides every factory step and names `batch-merge.yml` as one more Executor. Building
it against today's code turned up four things ADR-0074 didn't account for:

- **GitHub links a pull request to the issue it closes only when it targets the default
  branch.** `closingIssuesReferences` and `closedByPullRequestsReferences`, which `gather`, the
  build guard (`dispatch.sh --verify`) and Retro's selection read, would never join a Ticket to a
  pull request into `batch/*`.
- **The gates ADR-0074 put in a ruleset** (required checks, plus `review` and
  `migration-rehearsal` statuses pinned to GitHub Actions) don't exist: no workflow sets either
  status, and the invariant that keeps a pinned status honest (no job running a branch's code
  holds `statuses: write`) has no check. Yet the batch merger merges through its bypass, so the
  ruleset never checks the pull requests it merges; `batch-merge` reads every gate itself
  regardless.
- **The migration rehearsal** (a pull request's migrations on the latest backup) is a workflow
  holding backup credentials and real user data. Since ADR-0074, CI's `check:migrations` replays
  each pull request's migrations as a deploy runs them, `pre` then `post`, on a database built
  from `main`'s ([ADR-0073](0073-post-deploy-migrations.md)); only real data is missing.
- **The conflict resolver** ([ADR-0058](0058-factory-resolves-conflicts.md)) is built around
  `main`: it merges `main`, waits for `main` to be green, and counts attempts against it.

The reviewer's verdict comment, which `mutation-merge.sh` already gates on
([ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)), is posted by
`github-actions[bot]`, a workflow's own token that no agent holds.

## Options considered

1. **Build ADR-0074 as written**: the `review` and `migration-rehearsal` statuses, a check of
   every workflow's permissions, the rehearsal, and the resolver on batches, before the first
   Batch. The most protection, and most of a month before the Owner stops merging each Ticket.
2. **A standalone workflow beside the Conductor**, like `mutation-merge.yml`, level-triggered
   after each pass. Quick, but a second decider, which ADR-0075 set out to end, and invisible to
   `factory-why.sh` and the history test.
3. **Through the Conductor, with the gates in the Executor**: Batches are Work items with their
   own states; a ruleset lets only the batch merger write `batch/**`; the Executor reads every
   gate on one head commit, as `mutation-merge.sh` does. The rehearsal and the resolver on
   batches wait until they're needed.

## Decision

Option 3. Where this differs from ADR-0074, it amends it:

- **The ruleset restricts, it doesn't gate.** A ruleset on `batch/**` lets only its bypass actors
  (the batch merger App and the Owner) create, update or delete those branches, and blocks force
  pushes. It requires no checks: the Claude App's token, which agents hold, simply can't write a
  batch branch. There's no `review` status and no pinning invariant to keep. Required checks can
  be added if batches are ever merged any other way.
- **The gates live in the Executor.** `batch-merge.yml` squash-merges a Ticket's pull request
  into its batch only when, on one head commit read from GitHub: the checks `main` requires and
  the browser tests pass; the latest reviewer comment from `github-actions[bot]` says ✅ Ready for
  that commit; the Ticket's `ready` is the Owner's and it isn't `needs-human` or a `user-report`;
  `main`'s copy of `check:migrations` and ADR-0073's "only what `drizzle-kit generate` writes"
  rule pass; and the diff touches no Owner path. It merges with that commit's SHA, which GitHub
  refuses if the head has moved. An Owner path or a hand-written migration hands the Ticket over
  (`needs-human`, naming the files); the Owner merges it into the batch by hand.
- **Owner paths** are ADR-0074's list, in one file, `.github/factory/owner-paths`, read from
  `main` by both `decide` and the Executor. A file the list doesn't cover at the repository's
  root, an app's root, `scripts/` or `tools/` is an Owner path until the Owner adds or excludes
  it.
- **The migration rehearsal is deferred.** Migrations reach a batch on CI's replay and `main`'s
  `check:migrations`; ADR-0073's timeouts and its snapshot before `post` guard the deploy. Build
  the rehearsal when the data is large enough for a correct migration to be a slow one.
- **The Conductor decides.** A Batch is a Work item with ADR-0075's states (`collecting`,
  `gating`, `merging`, `deployed`), and its actions go to one Executor, `batch-merge.yml`: _open_
  the batch branch from `main` before the Spec's first build, _merge_ a Ticket that is `reviewed`,
  _update_ the batch when `main` moves, and _open_ the batch pull request once every sub-issue is
  closed. The Executor re-checks its gates on its own, as every Executor does (ADR-0076).
- **A Ticket's pull request into a batch is found by its branch name**, `claude/issue-<n>-…`,
  which `factory.yml` already enforces. The Executor closes the Ticket with a marked comment
  naming its squash commit on the batch branch; `gather`, the build guard and Retro read that
  comment where they read a closing pull request today, and Deployed compares that commit with the
  deploys, as before. A Blocker in the same Batch counts once it's merged into the batch branch
  (ADR-0074).
- **A conflict with `main` goes to the Owner.** The Executor merges `main` into a batch in a
  fresh, hook-free clone, as `merge-main.sh` does ([ADR-0072](0072-factory-merges-main-after-the-build.md)),
  and pushes it as the batch merger when git merges it cleanly. A conflict hands the Batch over,
  naming the files. Teaching the resolver about batches waits for a conflict that shows it's worth
  it.
- **The batch pull request** is labeled `batch`, so `gather` follows it as the Batch's Work item.
  Otherwise ADR-0074 stands: the reviewer reviews it whole, Retro and the architecture review run
  on the batch branch (`architecture.yml` takes the ref), merging it closes the Spec, and the Owner
  merges it with a merge commit.
- **One at a time stays**, inside a Batch too; a Ticket starts as soon as its Blockers are merged
  into the batch branch.
- **A switch.** The repository variable `FACTORY_BATCHES=on` makes a Spec's first build open a
  batch. Switching it off leaves an open Batch as it is: its remaining Tickets still build into
  it. Tickets outside a Spec, Mutation tickets and the Owner's own pull requests keep targeting
  `main`.
- **The merger** is a new GitHub App whose key only a `batch-merge` environment holds, which
  admits only `main` and runs no agent or branch code (ADR-0074, unchanged).

## Consequences

- The Owner merges one pull request per Spec, with fewer pieces to build first: no new statuses,
  no rehearsal, no resolver changes.
- The protection against an agent writing a batch branch is the ruleset's bypass list, and the
  protection against a bad Ticket landing in one is the Executor's gates: a bug in
  `batch-merge` is a bug in the gate. It's main's code, on the Owner-path list, reviewed like
  any gate.
- A slow migration on production data is caught by the deploy's timeouts, not before. Revisit
  with the rehearsal as the data grows.
- A conflict with `main` stops a Batch until the Owner resolves it.
- `dispatch.sh --verify`, which the build guard still runs, learns the batch Blocker rule as
  well as `decide`, until ADR-0075's cleanup deletes its selection logic.
- ADR-0074's `review` status, pinned checks and permissions invariant are no longer planned;
  if a later decision makes the ruleset require checks, they come back with it.
