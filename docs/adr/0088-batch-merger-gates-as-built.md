# 0088. Read the Owner paths in the batch merger only, vouch for migrations by their SQL, and trust the first review comment

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** [ADR-0082](0082-batch-branches-through-the-conductor.md) (who reads the Owner paths,
  how a Ticket's migrations are vouched for, which reviewer comment counts, and how the Owner's
  merge of a handed-over Ticket is recorded)

## Context

Building the batch merger ([ADR-0082](0082-batch-branches-through-the-conductor.md)) met three of
its gates differently from how the Decision words them:

- ADR-0082 has `.github/factory/owner-paths` "read from `main` by both `decide` and the Executor".
  Two readers of one list can disagree, and `decide` would act on it one run before the Executor
  does, with the same outcome: the Ticket handed over.
- It has the Executor run "`main`'s copy of `check:migrations`". The batch merger checks no code
  out and runs none from a branch; running the replay means a Postgres, `pnpm install` and the
  branch's migrations in the job that holds the merger App's token.
- It reads "the latest reviewer comment from `github-actions[bot]`". The review isn't the only
  text the workflow's token posts: the build's summary and the reply to a mention are the agent's
  own words, posted as `github-actions[bot]`. One that opened with `<!-- factory-review -->` and a
  ✅ for the head would be the latest, and the batch merger would merge an unreviewed head.
  `mutation-merge.sh` ([ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md))
  read it the same way.
- It hands a Ticket over for the Owner to merge into the Batch, and says nothing about what then
  closes it. GitHub closes an issue only for a pull request merged into the default branch, and
  only the batch merger's marked comment, posted as `github-actions[bot]`, tells the Conductor and
  the dispatcher it merged. Left open, the Ticket keeps its Batch pull request from opening; closed
  by hand, it reads as closed without merging, and every Ticket it blocks is handed over.

## Options considered

1. **Build ADR-0082 as written.** A second reader of the Owner paths in `tools/conductor/`, and a
   job that checks the branch out and replays its migrations. More code holding the merger's token,
   and still the latest comment.
2. **Keep each gate in one place, and make the review comment unforgeable.** Described below.

## Decision

Option 2:

- **The batch merger alone reads `owner-paths`**, from `main`. `decide` doesn't. A `+` line wins
  over a `-` line, which only lifts the default rule for unlisted files. Authentication is listed by
  what it guards, not by one folder: the API's identity module, the identity contract both apps
  share (`packages/contract/src/identity.ts`, the password rule), and the web app's identity
  module. So is what runs on the Owner's machine: `.vscode/` (a task can run on opening the
  folder) and `docker/` (the dev database's init script).
- **Migrations are vouched for by CI and by their SQL**, not by a replay in the merger. CI's
  required `check` runs `check:migrations` on the Ticket's pull request, so the merger's
  every-check-passed gate includes it. That run uses the Batch branch's copy of `scripts/` and
  `apps/api/src/platform/`: `main`'s as of the Batch's last update, plus what the Owner merged into
  the Batch by hand (both are Owner paths). It differs from `main`'s when `main` changed them since,
  and the Batch pull request's own CI, run on its merge with `main`, replays with `main`'s.
  On top of that, the merger reads each migration's SQL statement by statement, and lets through
  only what it recognizes: a migration must be a new folder of `migration.sql` and `snapshot.json`,
  and each statement one of the forms `drizzle-kit generate` writes (`CREATE TABLE`,
  `CREATE [UNIQUE] INDEX`, `CREATE TYPE … AS ENUM`, `ALTER TYPE … ADD VALUE`,
  `ALTER TABLE … ADD|DROP|ALTER COLUMN|CONSTRAINT`, `DROP TABLE|INDEX|TYPE`), alone (no `;` but
  at its end), with no word it never writes (reading or changing data, grants, ownership, roles,
  functions, triggers, connections out, comments), and not creating, changing, indexing or taking
  the name of identity's tables, quoted or not. A foreign key that refers to `users` passes. A
  `USING` is an index's method or the altered column cast to its new type (`USING "c"::t`), never
  another expression, which would rewrite every row. Before a `(` stands only a keyword, a type's
  size or a function drizzle's defaults, checks and indexes call (`now`, `gen_random_uuid`,
  `lower`, `char_length`, …): any other function could run once per row with the migrator's
  privileges.
- **The review is the workflow's first comment that opens with the review marker.**
  `post-review.sh` keeps that one comment and edits it in place
  ([ADR-0046](0046-review-posts-new-comment-on-changes.md)), and both mergers read it through
  `.github/factory/merge-gates.sh`. Every step that posts an agent's text as the workflow opens the
  comment with fixed text of its own, so no such comment can open with any marker the factory reads
  (`test-agent-guards.sh` checks the workflows for it).
- **The batch merger records the Owner's merge.** For an open Ticket whose pull request merged into
  its Batch branch, `decide` starts `batch-merge` at the merge commit, and the batch merger, finding
  that pull request (from `claude/issue-<n>-…`, into `batch/<spec>`) merged as that commit, posts
  the same marked comment naming it and closes the Ticket, whatever gate had handed it over: only
  the Owner and the merger can write a Batch branch. A run that leaves it open is retried once;
  then `decide` waits, naming the run the Owner can start by hand, rather than handing it over,
  since `needs-human` would stop that run too. Every hand-over that asks for a merge into the
  Batch says to leave the Ticket open.

## Consequences

- One reader of the Owner paths, and no Postgres or branch code in the merger's job.
- A Ticket's migration is checked against the Batch's copy of the replay, which can lag `main`'s
  until the next update; the Batch pull request's CI closes that gap before anything reaches
  `main`.
- A statement in no listed form merges only through the Owner, so a kind of SQL drizzle starts
  generating (a sequence, a schema) is handed over until the list names it. Every migration in the
  repository is a test case (`test-batch-merge.sh`): the generated ones merge, the hand-written
  ones and identity's own don't.
- A Ticket's merge gets two runs before it's handed over, and the merger reads mergeability again
  while GitHub works it out: a merge into the Batch moves every other pull request's base. The
  merger's runs queue per Work item; steps on one Batch branch may overlap, since a merge names
  its head and no push is forced.
- The Owner's part in a hand-over is to merge and remove `needs-human`; closing the Ticket by hand
  is the one wrong move left, and reads as closed without merging.
- The agent's comments read "**The implementer:**" or "**Claude:**" before its words.
- Revisit the replay in the merger if Batches grow long enough for `main`'s checker to drift from
  the Batch's in ways that matter before the Batch pull request.
