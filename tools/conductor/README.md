# Conductor

The factory's Conductor ([ADR-0075](../../docs/adr/0075-factory-conductor.md), amended by
[ADR-0076](../../docs/adr/0076-conductor-budget-in-executors-and-its-parts.md)): it reads what
GitHub shows about every open Work item (and each merged Ticket until it's Deployed, and each Batch,
[ADR-0082](../../docs/adr/0082-batch-branches-through-the-conductor.md)), decides each one's next
step, and starts an Executor to take it. The words are the factory's ([`docs/factory/GLOSSARY.md`](../../docs/factory/GLOSSARY.md)).

**Status:** on since 2026-11-28: the `FACTORY_CONDUCTOR` repository variable is `on`, and setting
it to anything else turns it off (below, [ADR-0077](../../docs/adr/0077-wire-the-conductor.md)). A change here
changes what the factory does on the next run. It is an Owner path (ADR-0074).

## Rules for this package

- **No dependencies**, of any kind (`package.test.ts` fails on one): the Conductor runs with Node
  alone, from `main`'s copy, without `pnpm install`.
- **Node runs the TypeScript as it is**, stripping the types: only syntax it can erase (no
  `enum`, no parameter properties, no `namespace`), and imports that name the `.ts` file
  (`./decide.ts`). `pnpm --filter @roundtable/conductor typecheck` checks it, and tests are
  `*.test.ts` files run by `node --test` (`pnpm --filter @roundtable/conductor test`). Both run in
  `pnpm check`.
- **GitHub through `fetch`**, Node's own, against GitHub's GraphQL and REST APIs with the token in
  `GH_TOKEN`. Every function that calls GitHub takes the `fetch` to use, so tests pass a stand-in
  (as `infra/factory-clock/worker.test.js` does).
- **Only `gather.ts` reads GitHub and only `act.ts` writes to it.** Everything between is pure:
  the time is an argument, never `Date.now()`.

## How it decides

```
gather (GitHub)  →  raw  →  Evidence  →  observe(raw, at)  →  state  →  decide(state, policy)  →  {state, action, reason}  →  act (GitHub)
```

- **`gather`** (`gather.ts`) reads everything one Work item's state depends on, as GitHub returns
  it, trimmed to the fields `observe` reads (below, and `raw.ts`). A Work item GitHub fails or
  refuses to answer about comes back unreadable, with the reason, and the rest are still read.
- **Evidence** (`evidence.ts`) reads the raw answers into typed, dated events: commits with
  whether a human wrote them, timeline events (labels, edits, closes and what closed them), the
  factory's marker comments with their kind, Attempt, Minor pass and commit, `factory` statuses
  with what each means, named Executor runs, and when each merge was Deployed. It is pure, and
  the only code that knows GitHub's shapes and parses the words the factory leaves there. The
  first line of every marker comment and every `factory` status description is a constant in
  `markers.ts`, which `act` writes from and Evidence reads, so a change of that wording is made
  once (`markers.test.ts` checks each still appears in `.github/`). The rest of what Evidence
  parses in a comment's body (the reviewer's verdict heading, its `<sub>Commit` footer, the commit
  an Attempt names) stays in `evidence.ts`, next to the reader that uses it. Each reader returns every event of its kind
  and throws `Missing` for what it can't read. `observe` and the recorder (`record.ts`) both read
  through it, so the history test compares `decide` with the factory's past, not two parsers.
- **`observe(raw, at)`** (`observe.ts`) builds the Work item's state (`state.ts`) **as it was at
  time `at`** from its Evidence, keeping only events at or before `at`. Run with now, it is the state today; run with a past
  time, it is the state then, which is what the history test needs. What GitHub only shows as it
  is now (mergeability, the reviewer's comment, which is edited in place) is `unknown` when `at`
  is before the Work item's latest event, and `decide` handles `unknown` anyway: GitHub answers
  mergeability only a while after every push. It never throws: a field it can't read makes that
  part of the state `unknown`, with what was missing.
- **`decide(states, policy)`** (`decide.ts`) is pure: it takes every open Work item's state, since
  one Ticket's build waits on the others', and returns `{number, state, action, reason}` for each.
  It names the state, one of:
  - before the pull request: `waiting` (no Approval, a Blocker not Deployed, or another Ticket
    building), `building`, `needs-info`;
  - on the pull request: `checking`, `fixing`, `reviewing`, `reworking`, `resolving`, `reviewed`
    (a ready Review on the head: the Owner's turn. ADR-0075 called it `approved`; ADR-0076 renamed it, since Approval
    is the Owner's `ready`; see the glossary);
  - after: `merged`, then `deployed`;
  - a Batch's (ADR-0082): `collecting` while any of its Tickets is open, `gating` while its Batch
    pull request is opened, checked and reviewed, then `merged` and `deployed` as a Ticket's.
    ADR-0075 named a `merging` state; a Batch merged into `main` is `merged`, the word a Ticket
    uses, and the batch merger's run is the Executor's step, not a state;
  - anywhere: `needs-human`, a Hand-over, with the reason.

  It returns the action to take from that state, one of: nothing; **start** an Executor (its
  kind, the Work item, the head and which Attempt, or Rework's Minor pass); **hand over**
  (label `needs-human`, and take `building` off a Ticket, with the reason); **withdraw** the
  Approval (take the Owner's `ready` off a Ticket edited since, with the reason); or **rerun** the
  checks on the head that ended cancelled or timed out. The reason is one plain sentence: what the
  Work item waits for, and what the Owner can do when it waits on them. `act` sets the `factory`
  status and the `<!-- factory-state -->` comment from the state and reason on every run.

  The rules, in the order `decide` applies them:
  - **An Executor queued or running** for the Work item: nothing more starts, and the state names
    it (`building`, `fixing`, `reviewing`, `reworking`, `resolving`; a mention keeps the state).
  - **The Owner's `@claude`** on the pull request, after the last mention run: start the
    `mention` Executor, except on one handed over, which every Executor's guard refuses: remove
    `needs-human` to have it answered.
  - **Merged:** `deployed` once a deploy includes the merge; handed over when it isn't Deployed
    3 hours after it merged, naming the merge commit.
  - **Before the pull request,** as `dispatch.sh` decides, except that `needs-human` and
    `needs-info` hold no slot. Tickets build in two lanes (ADR-0080): the Owner's, one at a time
    (from its build until its merge is Deployed), and the nightly run's Mutation tickets, all at
    once while the hour's Executor runs leave `policy.mutations` room (ADR-0123), and none while
    two are Parked (ADR-0115); each oldest Approval first. A Work item that
    couldn't be read holds both slots until it can be. A build
    that ended without a pull request is started again, and handed over after two. A Ticket
    `building` with no build run and no pull request after 90 minutes is handed over. **A Spec is
    never built** (an open issue with sub-issues that isn't labeled `retro`): its Tickets are what
    get `ready`, so a Spec labeled `ready` waits, holds no slot and starts nothing, and its state
    comment says to label its Tickets instead. A Retro's findings are its sub-issues too, but a Retro
    can still be built as one pull request.
  - **On the pull request,** as `attempt.sh next` and `sweep-prs.sh` decide: a conflict goes to
    the resolver (the factory's own pull requests, two Attempts per commit of `main`) once CI
    has passed on `main`'s head, as the resolver merges only a green `main` (ADR-0058), and
    mergeability `UNKNOWN` waits for GitHub; a conflict on a pull request with only Dependabot's
    commits is left to Dependabot, which rebases it itself until anyone else pushes to it, and is
    the Owner's turn only to comment `@dependabot rebase` if it doesn't; CI not started after 30 minutes or running after 90
    is handed over (only skipped checks, a label's workflow whose job didn't apply, aren't CI
    started); a failure goes to the CI fixer (labeled `factory` or `autofix`, two Attempts
    since the last human push); a cancelled check is rerun once; a pass goes to the reviewer,
    except on a pull request with only Dependabot's commits; `changes` go to Rework (the factory's
    own, two Attempts), and a ready Review with minor findings gets one Minor pass. A pull request
    labeled neither `factory` nor `autofix` is reviewed, but, as the sweeper leaves it, never
    handed over or rerun: its reason says what the Owner can do. Where an
    Executor has already answered the evidence (its run was asked for after it) and nothing
    changed, `decide` waits, then hands over after the sweeper's threshold for it. When the Owner
    removes `needs-human` from the Ticket or its pull request after a Review went stale (the
    reviewer ran and left none, or the Executor guard refused it), only review runs since count:
    the reviewer starts once more, and gets the threshold again from the hand-back.
  - **A Ticket in a Batch** (its parent issue a Spec, not a Retro, while `batch/<spec>` exists or
    batches are on): its pull request into the Batch branch is found by its branch's name
    (`claude/issue-<n>-…`), since GitHub links one to the issue it closes only on `main`. A ready
    Review starts the batch merger (`batch-merge`) on the head, after any Minor pass, once per
    head; still open `stale.batchMerge` minutes later, it gets one more run (a run may only have
    waited, for GitHub to work out mergeability or queued behind another), then it's handed over. A conflict with the Batch
    branch is handed over: the resolver merges only `main`. Merged into the branch, it's `merged`,
    frees the build slot at once and has `building` taken off, and is never handed over waiting
    for a deploy: its Batch carries that. Merged while the Ticket is still open (the Owner's merge
    after a hand-over), it starts the batch merger (`batch-merge`) at the merge commit to record
    the merge and close the Ticket, once more `stale.batchMerge` minutes later, and then waits for
    the Owner to run it by hand (ADR-0088). The next to build in a Spec whose branch isn't open
    waits while its Batch opens it. A Blocker the batch merger closed into the Ticket's own Batch
    counts as done; one merged into another Batch counts once its squash commit is Deployed.
    `decide` doesn't read the Owner paths: the batch merger checks them, and hands the Ticket over
    (ADR-0088).
  - **A Batch** (the Spec's number, ADR-0082), in order: handed over on its Spec or its pull
    request waits for the Owner; its pull request merged into `main` is `merged` until Deployed,
    as a Ticket's; closed without merging, the factory leaves it. Without a branch, with batches
    on, every Ticket of an open Spec still open and none `building`, it opens the branch
    (`batch-open`) once one of its Tickets is next to build, once, handed over when no branch
    appears `stale.batchMerge` minutes later; that Ticket waits for the branch meanwhile, even
    while the Batch is handed over. When the Owner removes `needs-human` from the Spec after that
    hand-over (say, once the batch merger is fixed), only runs since count: it opens the branch once more, handed over
    again when that run's branch doesn't appear either. Otherwise its Tickets build into `main`. While one of its Tickets is open, a branch that doesn't contain `main`'s head gets `main` merged in (`batch-update`),
    once CI passed on it, once per branch head, handed over when it still doesn't
    `stale.batchMerge` minutes later. Once every Ticket is closed, the batch merger opens its Batch
    pull request (`batch-pr`), once, whether or not the branch contains `main` (ADR-0091), and even
    when `batch-update` had handed the Spec over because it couldn't take `main` in, as long as
    nothing else holds it (ADR-0128): the workflow put `needs-human` on, and has only said that
    since. The Owner's label, any other hand-over (`decide`'s own of a stale `batch-update` too),
    one on the pull request, or a hold that can't be read still waits. It also starts the Batch's Retro, which reviews the architecture
    of the Batch branch. That pull request is then checked and reviewed as one the
    factory doesn't look after (`gating`): never fixed, reworked or answered, and its ready Review
    is the Owner's turn. A Batch holds no build slot.
  - **The stop** (below): while a `factory-stopped` issue is open, or whether one is can't be
    read, `decide` starts nothing and says why. It doesn't stop at the run limits: it asks, so
    the guard refuses the run past one and the loop stays stopped.

- **`policy.ts`** holds every number: two Attempts per kind, one Minor pass, two builds, a build
  stale after 90 minutes, a merge not Deployed after 3 hours, the sweeper's thresholds (30 minutes
  for CI to start, 90 to run, 90 for a Review after CI passes, 120 for a fix or a rework to land,
  30 for the batch merger to land its step), one rerun, and the run limits, which only `why`
  reads. It also holds the
  one switch, `batches` (off), which `main.ts` sets from the `FACTORY_BATCHES` environment variable. `decide` has no number of its own.
- **`act`** (`act.ts`) carries the decisions out (below). With `--dry-run` it prints each write
  instead.

## What `act` writes

`act` is the only code that writes to GitHub, through the `fetch` it's given, with the token in
`GH_TOKEN`. A pure `plan` turns each decision into the writes that make GitHub show it, and leaves
out every write GitHub already shows, so a second `run` with nothing changed writes nothing. It
reads what it would write over from the `surface` `gather` reads beside the raw answers (`raw.ts`'s
`OpenWorkItem`): the comments it keeps, the head's check runs, and how this Work item's Executor
runs ended. A history fixture never holds it.

| Decision or state                                            | Writes                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **start** an Executor                                        | `workflow_dispatch` of its kind's workflow (below) on `main`. A build first labels the Ticket `building` and takes off an answered `needs-info`, as `dispatch.sh` does, and takes `building` back off if the dispatch fails                                                                                                                                            |
| **hand over**                                                | label `needs-human` (the Ticket, or the pull request without one), take `building` off the Ticket, and comment the reason                                                                                                                                                                                                                                              |
| **withdraw**                                                 | take `ready` off the Ticket, and comment the reason                                                                                                                                                                                                                                                                                                                    |
| **rerun**                                                    | rerun the failed jobs of each Actions run that made one of the checks, once per run                                                                                                                                                                                                                                                                                    |
| a Ticket from its build until it's Deployed (or handed over) | the `building` label, for people to see: `decide` never reads it to decide whether a Ticket builds. `deployed` and `needs-human` take it off, from a closed Ticket too, which never has it added. Nor does a Ticket held with `needs-info` or `needs-human`, unless a build starts: an Executor's run still shows running for a few seconds after it hands over (#590) |
| every Work item                                              | one `<!-- factory-state -->` comment on the Ticket (the Spec for a Batch, or the pull request without one): the state, the reason and the time. Posted the first time, edited only when the state or the reason changes (a minute count moving on isn't a change). Once handed over it keeps the hand-over's reason                                                    |
| a Work item with an open pull request                        | the `factory` status on its head ([ADR-0063](../../docs/adr/0063-factory-status-check.md)), only when it changes: success when it's the Owner's turn (`reviewed`, `needs-human`, or a wait on them for a pull request the factory doesn't look after), error when the Executor run of the head that finished last stopped (linking it), pending otherwise              |

A Batch is handed over on its Spec, labeled `needs-human` there. A Ticket's pull request reviewed
into its Batch branch keeps a pending `factory` status: it's the batch merger's turn, not the
Owner's.

The reasons for a hand-over or a withdrawal go in a `<!-- factory-conductor -->` comment, and like
`dispatch.sh`, `act` doesn't post the same one twice in a row. Both markers are in `markers.ts`;
`observe` reads neither, and `gather` keeps only the workflow's own (`github-actions[bot]`), so the
Conductor's comments must be posted with the workflow's `GITHUB_TOKEN`.

A write that fails doesn't stop the others: `run` makes the rest, then exits 1 naming each failed
write.

### Executors' workflows and inputs

`act` starts each kind of Executor by `workflow_dispatch` of one workflow, on `main`. The table is
`WORKFLOWS` in `act.ts`, and the Owner's wiring must match it:

| Kind           | Workflow                |
| -------------- | ----------------------- |
| `build`        | `factory.yml`           |
| `ci-fix`       | `factory.yml`           |
| `review`       | `review.yml`            |
| `rework`       | `rework.yml`            |
| `conflict`     | `resolve-conflicts.yml` |
| `mention`      | `factory.yml`           |
| `batch-open`   | `batch-merge.yml`       |
| `batch-merge`  | `batch-merge.yml`       |
| `batch-update` | `batch-merge.yml`       |
| `batch-pr`     | `batch-merge.yml`       |

Every start sends five string inputs:

- `item`: the Work item's number (the Ticket's, or the pull request's when there's no Ticket);
- `kind`: one of the kinds above, so a workflow with more than one tells them apart;
- `sha`: the head commit it was started for, empty before there's a pull request;
- `attempt`: which Attempt of its kind it is, `minor` for Rework's Minor pass, or empty for a run
  that isn't an Attempt (a review, a mention);
- `name`: the run's name (`<kind> #<item> <sha7>`, above), which the Executor's workflow sets with
  `run-name: ${{ inputs.name }}`. GitHub's expressions can't cut a commit to seven characters, so
  `act` sends the name whole (`makeRunName`).

## What `gather` reads

**The open Work items:** every open issue labeled `ready`, `building`, `needs-info` or
`needs-human`, and every open pull request labeled `factory` or `autofix` or opened by Dependabot.
A pull request that closes a listed issue belongs to that issue's Work item (the latest, if more
than one does); any other is a Work item of its own.

**The Batches** (ADR-0082): every `batch/<spec>` branch, every open pull request labeled `batch`
from one, each merged in the same window as the merged Tickets below, each closed without merging
while its branch is left, and, with batches on, the Spec (the parent issue, unless it's labeled
`retro`) of every listed Ticket. A Batch is a Work item numbered as its Spec, over the Spec if it's
listed as an issue itself. A listed Ticket of a Spec with a branch (or any, with batches on) is in
that Batch; its pull request is the open one, or else the latest merged one, into the branch from
`claude/issue-<n>-…`.

**The merged Tickets, until Deployed:** every issue with one of those labels that a merged pull
request closed in the window, `policy.undeployedMinutes` plus a day before `at`, is a Work item
too, with that pull request. It holds the build slot as `dispatch.sh` does, is handed over when its
merge isn't Deployed in time, and has `building` taken off by `act` once it is. It stays listed
until its merge is Deployed and `building` is off it (Evidence's reading of the deploys, as
`observe`'s), then drops out. An issue closed by hand, by a commit, by a pull request that didn't
merge, or before the window isn't listed. A history fixture is recorded as before, one Work item
each, so it still can't show another Ticket's deploy freeing the slot (`known-faults.json`).

**For each Work item**, every connection and list followed through all its pages:

| Part          | From GitHub                                                                                                                                                                                                                                                                                                                      | `observe` reads it for                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `ticket`      | the issue's `number`, `createdAt`, author, how many sub-issues it has (`subIssues`, absent from older fixtures, read as none); its timeline's labeled, unlabeled, renamed, closed (and what closed it) and reopened events; its `userContentEdits`; the dispatcher's comments, cut to the marker and one line                    | labels, Approval, held, `building`, open or closed at `at`, whether it's a Spec (the recorder reads the dispatcher's queue) |
| `blockers`    | each issue in `blockedBy`, with the same timeline, and the batch merger's closing comment cut to its marker and the line after it                                                                                                                                                                                                | each Blocker open, merged (into a Batch, too) or closed unmerged, Deployed and held at `at`                                 |
| `pullRequest` | `number`, `createdAt`, author, the branch it merges into (`main` in a fixture without it), `mergeable`, merge commit; each commit's `oid`, `committedDate` and authors' logins; its labeled, unlabeled, closed, reopened and merged events                                                                                       | head, labels, merged, Attempts' human commits, mergeability                                                                 |
| `checks`      | each check run's `name`, `status`, `conclusion`, `started_at`, `completed_at`, on the head (or, for a history fixture, every commit)                                                                                                                                                                                             | each check's status at `at`                                                                                                 |
| `statuses`    | each commit status's `context`, `state`, `description`, `created_at`, on the same commits                                                                                                                                                                                                                                        | statuses at `at`, and a past Review from the `factory` status                                                               |
| `comments`    | the workflow's (`github-actions[bot]`) comments that start with a marker (`markers.ts`), cut to their marker, heading and footer lines, and each minor finding's mark without its text                                                                                                                                           | Attempts, and the Review with its minor findings                                                                            |
| `mentions`    | when the Owner commented `@claude` on the pull request, without the text                                                                                                                                                                                                                                                         | a mention to answer                                                                                                         |
| `main`        | the latest 100 commits of `main`: `sha` and committer date                                                                                                                                                                                                                                                                       | the head of `main`, which conflicts count against                                                                           |
| `mainCi`      | CI's latest 20 runs on pushes to `main`: `head_sha`, `status`, `conclusion`, `created_at`, `updated_at` (absent from fixtures recorded before it was read, which read as unknown)                                                                                                                                                | whether CI passed on `main`'s head at `at`, which a conflict waits for                                                      |
| `deploys`     | the latest 100 successful Deploy runs' `head_sha` and `updated_at`                                                                                                                                                                                                                                                               | when a deploy completed                                                                                                     |
| `inclusions`  | GitHub's compare of each merge commit with the deploys after it, oldest first, until one includes it                                                                                                                                                                                                                             | Deployed                                                                                                                    |
| `batch`       | for a Batch: its Spec with its timeline, its sub-issues' numbers, states and labels, its branch's head, and GitHub's compare of `main`'s head with it, and the workflow's comments on the Spec, cut to their markers; for a Ticket in one, its Spec and the branch's head. Absent outside a Batch, and from every fixture so far | the Batch's state, and a Ticket's Batch, both as they are now                                                               |
| `runs`        | every Executor run (named as below, started by `workflow_dispatch`) created in the 24 hours before `at`: `display_title`, `event`, `status`, `created_at`, `run_started_at`, `updated_at`                                                                                                                                        | runs queued, running and finished, and the counts `why` shows beside the run limits                                         |
| `stops`       | the `factory-stopped` issues, open and closed: `number`, `created_at`, `closed_at` (a history fixture holds none)                                                                                                                                                                                                                | whether the factory is stopped at `at`                                                                                      |

**What a past `at` can't know exactly**, because GitHub doesn't keep it:

- The head at `at` is the latest commit _committed_ by then: GitHub doesn't say when a commit was
  pushed. A rebase or a force push makes a past head approximate.
- The list of Blockers is today's: GitHub's timeline doesn't hold when a dependency was added.
- A past Review is none before the reviewer's comment was posted, and the comment's own once it
  was last edited (it showed the same then). Before that edit, it comes from the `factory` status
  after each review ("Done: ready for you", "Done: changes needed") and the
  `factory-review-changes` comments, which a later review deletes; a head with no `factory` status
  on a pull request that has one elsewhere was never reviewed (the reviewer sets it on every
  commit it starts on, ADR-0063); otherwise it is `unknown`.
- A change merged before the oldest of the 100 deploys read counts as Deployed only from that
  deploy on.
- A Batch, and a Ticket's Batch, are only as they are now. The recorder finds a Ticket's pull
  request by the issue it closes, so it records a Ticket built into a Batch without its pull
  request: record one only once that's fixed.

## Executor run names

Every Executor run is named `<kind> #<item> <sha7>`: the kind (`build`, `ci-fix`, `review`,
`rework`, `conflict`, `mention`, and the batch merger's `batch-open`, `batch-merge`,
`batch-update`, `batch-pr`), the Work item's number (the Ticket's, or the pull request's when
there's no Ticket), and the first 7 characters of the head commit it was started for (`-` before
there's a pull request). `gather` lists recent runs and reads these names to see what is queued or
running for each Work item. Only runs started by `workflow_dispatch` count, which only a
collaborator can start: a pull request's CI runs carry its title, which anyone can make look like
an Executor run's name. The run's name exists from the moment it's queued, so two decisions
can't both start one. `run-name.ts` makes and parses them, one function each.

## The run limits and the stop

The limits are there for one failure: a Conductor that misreads the evidence of a step (a marker
comment, a run name) starts it again every time it wakes, and every Executor that finishes wakes
it, so a loop would run an agent every few minutes until someone noticed. The Attempt limits can't
stop that, because they are counted from the same evidence. So the limits are set by what a loop
looks like, not by how much work a day holds ([ADR-0093](../../docs/adr/0093-run-limits-by-what-is-abnormal.md)),
counted from GitHub's list of runs by their names, the run being started included:

- **The same step on the same commit** (one name) at most **2** times, since the Owner last
  handed the Work item back. `mention` runs, which answer each `@claude` without pushing, and runs
  named before there is a commit (`build #<n> -`) aren't counted here. Past it, the Work item is
  handed over.
- **One Work item** at most **20** runs in 24 hours, since the Owner last handed it back. A busy
  Ticket uses about 10. Past it, the Work item is handed over.
- **The factory** at most **25** runs in any 60 minutes and **150** in 24 hours, since the last
  stop ended. Past either, the guard **stops the factory**: it opens a `factory-stopped` issue
  that says why and lists the hour's runs, and nothing starts until the Owner closes it.

They are refusals, so the Executors enforce them, in their guards under `.github/` (the Owner's
wiring), not this package: the factory writes the Conductor, and an agent may change what decides
but not what refuses harm (ADR-0075, ADR-0076). The numbers live in `.github/factory/limits.sh`.
`decide` doesn't stop short of them: a limit it stopped at would never see the run past it, so it
would only wait for the oldest runs to age out and start the loop again. `policy.ts` holds the same
numbers so `why` can show each count beside its limit.

Every Hand-over, the guard's and `act`'s, and every stop mention the Owner. GitHub sends nothing
for a label, and emails a failed run only to whoever started it, which for every Executor is
`github-actions[bot]`: the mention is what tells the Owner.

## The history test

`decide` is tested on the factory's real past, not only on cases written by hand. The recorder
saves `gather`'s raw responses for a list of past Work items, chosen to cover every state at least
once, as fixtures in `history/`, and derives what the factory did next after each event in their
lives (the next marker comment, label, push or merge). The history test (`history.test.ts`) runs
`decide(observe(raw, at))` at every one of those moments not marked `unknown`, with the Tickets the
dispatcher then said were in flight standing in as `building`, and expects the action the factory
took. It runs offline (it replaces `fetch` with one that refuses), in well under its 10 seconds,
and prints each state of `decide`'s that no checkpoint reached. The fixtures hold only what GitHub
shows publicly on this repository: never a token, never a User report.

A difference fails the test, one line each: the Work item, the checkpoint's time and events, the
action the factory took (and its evidence), and the action, state and reason `decide` returned. It
is either a bug in the Conductor, fixed in `observe` or `decide` with a case of its own in their
tests, or a known fault, listed. The test never changes to fit a fixture.

### Known faults

`history/known-faults.json` lists each checkpoint where what the factory did isn't what the
Conductor should do, and the test expects the listed action there instead:

```json
{
  "item": 136,
  "at": "2026-11-23T06:35:05.000Z",
  "kind": "workflow",
  "fault": "Rework gave #136 a second Minor pass, …",
  "action": { "type": "nothing" }
}
```

- `item` and `at`: the fixture's number and the checkpoint's `at`, exactly as the fixture has it.
- `kind`: `workflow`, a fault of the workflows then (the Conductor does better), or `record`, what
  the fixture can't show `decide`: another Work item's events (the build slot freed when the Ticket
  in flight was Deployed), or a Review a later one edited over, at a moment no `factory` status
  says what it was.
- `fault`: what went wrong, in a sentence or two.
- `action`: what `decide` returns there, as the fixture's actions are written (a hand-over's or
  withdrawal's reason isn't compared).

A listed checkpoint where `decide` now does what the factory did fails the test, as does one no
fixture has: take it off, so the list never goes stale. A start's head and a rerun's commit match
by their first characters.

### Adding a Work item to the history

1. Record it (below), and commit `history/<n>.json`.
2. Run `pnpm --filter @roundtable/conductor test history.test.ts`.
3. For each difference, find whose fault it is. A bug in `observe` or `decide`: fix it, with a unit
   case. Otherwise list it in `known-faults.json`, with the action `decide` returns.
4. Read the states the test says no checkpoint reaches: a Work item that reached one is worth
   recording.

### Recording a Work item

```sh
GITHUB_REPOSITORY=<owner>/roundtable GH_TOKEN=$(gh auth token) node tools/conductor/main.ts record 291 288
```

For each number it runs `gatherWorkItem` (`gather.ts`), which reads one Work item, open or closed,
as `gather` reads an open one: the Ticket with the latest pull request that closes it (a pull
request that closes a Ticket is recorded as that Ticket), every commit's checks and statuses, and
the Executor runs from 24 hours before it was opened until it closed (GitHub lists at most 1,000
runs for a query, so a longer list is refused rather than read without its oldest). It writes `history/<n>.json` (`fixture.ts`):

- **`gather`**: the `GATHER_VERSION` it was recorded with. The history test refuses a fixture from
  another version and says to record it again; raise the version whenever a change to `gather`
  would make an older fixture read differently.
- **`raw`**: what `gather` returned, trimmed as it trims, with the lists GitHub doesn't promise an
  order for (check runs, statuses, runs) sorted by their content. Keys are sorted too, so the same
  Work item recorded again with nothing new on GitHub is byte for byte the same file.
- **`checkpoints`** (`record.ts`, pure, walking the Work item's Evidence; `record.test.ts` checks
  every fixture's are still what it derives): one at every moment something happened in the Work item's
  life (a label added or removed, a title or description edit, a push, a check finished, a
  comment from the factory or the Owner's `@claude`, the pull request opened, a merge, a close, a
  deploy that includes a merge, a Blocker closed), with its time, what happened, the Tickets the
  dispatcher last said were in flight (`building`), and `next`: the step the factory took after
  it, as one of `decide`'s actions with the evidence, or `unknown` with why.

`next` is the first thing after the checkpoint that the factory or the Owner did:

| What came next                                                                                                | `next`                                                |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| an Executor run named for it, a `factory` status `Working: …`, or the dispatcher's `building` label           | start that kind                                       |
| an Executor's work whose start isn't recorded: its marker comment, its push, its `needs-human` just before it | start that kind, with the commit and Attempt it names |
| a `needs-human` label the factory added on its own                                                            | hand over                                             |
| the Owner's `ready` taken off by the factory (not swapped for `needs-info` by a build)                        | withdraw                                              |
| a check run again on the same commit, not by the CI fixer                                                     | rerun                                                 |
| the Owner's own step (a label, a push, a merge, an edit, a mention), or nothing at all                        | nothing                                               |

It is `unknown`, and the history test skips it, where the events can't tell: an Executor was
running then (between its start and its comment) and no named run shows `decide` that; its work
came after other events, so when it started isn't known; a factory commit no Executor's comment
claims; or an Owner's `@claude`, whose answer leaves no comment. A precise start that comes only
after another event is `nothing`: the factory answered that event, not this one. A hand-over's or
withdrawal's reason in a fixture is what showed it, not `decide`'s sentence.

Before writing, the recorder refuses a fixture that matches any of `guard-secrets.sh`'s credential
patterns, and the tests check every fixture in `history/` again. A User report's Ticket keeps only
its labels and events: `gather` never reads an issue's title, description or anyone's comments but
the factory's.

## The command line

Each command takes the token in `GH_TOKEN` and the repository in `GITHUB_REPOSITORY`, and reads the
time once, at its start.

- `node tools/conductor/main.ts run [--dry-run]`: one pass over every open Work item: `gather`,
  `observe` at the time it read, `decide`, and `act` on each decision. It prints each decision,
  then each write as it makes it; `--dry-run` prints each write it would make, one per line, and
  makes none. It exits 1 naming each write that failed, and without `GH_TOKEN` before reading
  anything. Without `--dry-run` it's meant for `conductor.yml` (the Owner's wiring), whose
  `GITHUB_TOKEN` posts the comments `act` keeps.
- `node tools/conductor/main.ts why <n>`: one Work item (by its number, or its pull request's):
  its state, action and reason, the facts they came from (Approval, Blockers, head, checks,
  Review, Attempts, Executor runs), its run counts beside the run limits, whether the factory is
  stopped, and the writes `run` would make. It
  writes nothing. `scripts/factory-why.sh <n>` runs it for this repository with `gh auth token`.
- `node tools/conductor/main.ts record <n>…`: records Work items as history fixtures (above).

## The Owner's wiring

Under `.github/`, which the factory can't write ([ADR-0077](../../docs/adr/0077-wire-the-conductor.md)):

- **`conductor.yml`** runs `node tools/conductor/main.ts run` from `main`, in one concurrency
  group that never cancels. It's woken by issue and comment events, by pull request events through
  the `Pull request event` relay (`pull-request-event.yml`, since GitHub refuses
  `pull_request_target` here, [ADR-0116](../../docs/adr/0116-relay-pull-request-events-to-the-conductor.md)),
  by CI, CodeQL, Dependency review and Deploy finishing, by each Executor's `wake` job, and by the
  factory clock through the sweeper.
- **The Executors are today's workflows**, each with a `workflow_dispatch` entry for `act`'s five
  inputs and `run-name: ${{ inputs.name }}`: `factory.yml` (build, CI fix, and `@claude` as the
  `mention` job), `review.yml`, `rework.yml` and `resolve-conflicts.yml`. Each first runs
  `.github/factory/executor-guard.sh`, its own guards:
  - the stop and the run limits, from `limits.sh` (above);
  - for a build, the dispatcher's `--verify` (the Owner's Approval, no edit since, Blockers
    deployed) and at most two builds;
  - on a pull request, open and at the head it was started for, not `needs-human`, and under the
    Attempts `attempt.sh next` counts;
  - an answer to `@claude` only on the factory's own pull request (ADR-0034);
  - for the batch merger's steps, not `needs-human`, but for `batch-pr` on a Spec only
    `batch-update` holds (ADR-0128): `batch-merge.sh` reads every gate of its step itself.

  Then it runs the agent job today's selector feeds, and ends by dispatching `conductor.yml`.

- **`batch-merge.yml`** is the batch merger (ADR-0082), the one Executor with no agent:
  `.github/factory/batch-merge.sh` from `main` opens a Batch branch, merges a Ticket's pull
  request into it once every gate passes on its head (its checks, `main`'s required ones and the
  browser tests among them; a ✅ Ready Review of that head; the Owner's Approval; no `user-report`;
  no Owner path from `.github/factory/owner-paths`; only migrations `drizzle-kit generate`
  writes, read statement by statement, ADR-0088), merges `main` into it while its Tickets build, when `main` is clean to merge and changes no workflow, and opens
  the Batch pull request. GitHub refuses a push of workflow changes from a token without the
  `workflows` permission, and the App has none, so `main`'s workflow changes reach a Batch through
  the Owner: `batch-update` hands it over, naming them, as it does for a conflict. Once every Ticket is closed, `main` isn't
  merged in at all: the Batch pull request opens without it, and taking it in is the Owner's call
  there (ADR-0091). So `batch-pr` first takes off a `needs-human` that only those two hand-overs
  put on, known by their `<!-- factory-batch-update -->` marker, and says so on the Spec (ADR-0128).
  It closes a merged Ticket with the `<!-- factory-batch-merged -->` comment Evidence reads, and
  hands over what the Owner must settle. Its runs queue per Work item, so GitHub never cancels a
  queued one for another's. A Ticket the Owner merges into its Batch after a
  hand-over gets the same comment and is closed the same way: the Owner merges, removes
  `needs-human` and leaves the Ticket open (ADR-0088). Its writes to a Batch branch use the batch merger App's
  token, from the `batch-merge` environment.
- **`factory.yml`'s build** starts a Ticket whose Spec has a Batch branch on that branch, tells
  the agent its base, and opens the fallback pull request against it.

- **The `FACTORY_CONDUCTOR` repository variable:** `on` runs the Conductor and the dispatch paths,
  and turns today's deciding paths off (the gate, `verify`, `select-fix`, Rework's and the
  resolver's `select`, `dispatch.sh` and `sweep-prs.sh`). Review's triggers and `implement` still
  run on the pull requests that aren't Work items, the Owner's own among them, which the Conductor
  doesn't see ([ADR-0079](../../docs/adr/0079-owner-pull-requests-outside-the-conductor.md)). While
  it's on, the Conductor alone sets the `factory` status on its Work items. Unset or `off` is
  today's factory.
- **The `FACTORY_BATCHES` repository variable:** `conductor.yml` passes it to the Conductor; `on`
  opens a Spec's Batch branch before its first build.
- **`test-conductor-wiring.sh`** fails if `WORKFLOWS`, `act`'s inputs, the run names the guard
  counts, the run limits or the switches drift from the workflows.

### Switching it on

1. Wait for a quiet moment: nothing `building`, no Executor running.
2. Run `scripts/factory-why.sh <n>` on every open Work item, and `node tools/conductor/main.ts run
--dry-run`, and check each decision.
3. Set `FACTORY_CONDUCTOR` to `on` (Settings → Secrets and variables → Actions → Variables), and
   watch one Ticket go through.
4. Set it to `off` to go back. Today's workflows pick up from what GitHub shows, as the Conductor
   does.

### Switching batches on

With the Conductor on (ADR-0082):

1. Create the batch merger, a GitHub App of the Owner's with Contents and Pull requests write
   (not Workflows: it never writes a workflow), and install it on this repository only.
2. Create the `batch-merge` environment, admitting only `main`, with the App's private key as the
   secret `BATCH_MERGER_PRIVATE_KEY` and its client ID as the variable `BATCH_MERGER_CLIENT_ID`.
3. Add a ruleset on `batch/**`: restrict creations, updates and deletions, and block force pushes,
   with the batch merger App and the Owner as its only bypass actors.
4. Between Specs (no Ticket of an open Spec built yet), set `FACTORY_BATCHES` to `on`. The next
   Spec's first build opens its Batch branch.
5. Set it to `off` to stop opening new Batches. An open one still collects its Tickets; to drop
   it, close its Batch pull request or delete its branch, and reopen its closed Tickets.
