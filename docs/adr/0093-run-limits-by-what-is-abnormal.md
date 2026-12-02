# 0093. Limit Executor runs by what a loop looks like, not by a day's work, and tell the Owner

- **Status:** Accepted; its "Telling the Owner" is amended by [ADR-0094](0094-every-hand-over-mentions-the-owner.md)
- **Date:** 2026-12-01

## Context

The dispatch budget ([ADR-0075](0075-factory-conductor.md), [ADR-0076](0076-conductor-budget-in-executors-and-its-parts.md))
is there for one failure: a Conductor that misreads the evidence of a step starts it again every
time it wakes, and every Executor that finishes wakes it. Its limits are 20 Executor starts per Work
item and 60 in all, in any 24 hours. [ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)
gave Mutation tickets the first 40 of the 60.

On 2026-12-01 those numbers did three things they shouldn't have:

- **They limited real work.** Batch #367 (Phase 4 step 5b) made 53 Executor starts in 24 hours.
  Every one was legitimate, and it came within 7 of the limit meant for loops. The five Mutation
  tickets filed that evening (#398–#402) waited for the oldest starts to age out, about five hours,
  though nothing was wrong. A limit sized for a loop was acting as a work quota.
- **A loop that reaches them restarts quietly.** The Conductor stops asking at the limit and marks
  the Work item `waiting`, without handing it over. The guard hands over only a run _past_ the
  limit, which the Conductor never asks for, so it trips only when the Conductor miscounts. When
  the 24 hours pass, the oldest runs age out and the loop starts again: up to 20 runs a day on one
  Work item, or 60 across several, with nothing to show for it but `waiting` comments.
- **The Owner is never told.** ADR-0076 says a refused run fails "so the Owner is emailed". GitHub
  emails a failed run only to the account that triggered it, and every Executor run is triggered by
  `github-actions[bot]` (the Conductor dispatches with `GITHUB_TOKEN`). A label sends no
  notification at all. So neither the failed run nor `needs-human` reaches the Owner. A Hand-over
  is seen only when the Owner happens to look.

The run history since Executor runs were named (ADR-0076, about 2026-11-29: 104 runs on 27 Work
items) shows what normal work looks like:

| In any   | Most in all | Most for one Work item |
| -------- | ----------- | ---------------------- |
| 1 hour   | 10          | 6                      |
| 3 hours  | 24          | 8                      |
| 24 hours | 57          | 9                      |

And something it never does: run the same step on the same commit three times. In those 104 runs,
two names appeared twice (`review #368 fa7e8e0` and `review #371 8e7f039`, the reviewer started
again after the Owner handed back a stale Review) and none appeared three times. Real work moves
the commit; a misread marker doesn't.

## Options considered

1. **Raise the numbers.** ADR-0076's own remedy. Heavy days stop hitting the limit, but a loop
   then runs longer before it does, still restarts quietly, and still tells no one.
2. **A budget per stream** (Spec Batches, Mutation tickets, user reports). Fixed shares where
   today there is an order: an idle stream's share is wasted while another stalls, unless the
   shares add up to more than the total, which raises the cap.
3. **A shorter window with smaller limits.** Stalled work resumes sooner, but a slow loop (one
   run every 20 minutes) stays under an hourly limit forever, and a loop that reaches it is quietly
   throttled, not stopped, at a higher daily rate than today.
4. **Limits on what a loop looks like, each latched by a Hand-over or a stop, and a mention that
   reaches the Owner (chosen).**

## Decision

Option 4. The Executors' guards enforce three limits, counted from the same run names as today
(`<kind> #<item> <sha7>`, Executor runs started by `workflow_dispatch`), with the run being started
included:

- **The same step three times.** A run whose name already appears twice in the last 24 hours (same
  kind, Work item and commit) is refused, and the Work item is handed over. A repair (CI fix,
  Rework, conflict) gets two Attempts of a kind since the last human push, and one that succeeds
  pushes a commit, so the next is named for a new one. The reviewer and the batch merger (two runs
  per Review, ADR-0082) run again on the same commit only after the Owner hands the Work item
  back, which starts the count again (below). So a third is a loop, or something the Owner should
  see. This catches the failure the budget exists for, a misread marker, after two wasted runs,
  whatever kind of day it is. Two kinds of name repeat in normal work, so this limit leaves them
  out, and only the other two count them:
  - `mention`, started at the pull request's head for each `@claude` the Owner writes. Answering
    pushes nothing, so three questions on one commit are three runs of the same name.
  - A run named before there is a commit (`-`: `build`, `batch-open`). Every build of a Ticket is
    `build #<n> -`; the guard already allows a Ticket two builds.
- **Too many for one Work item.** More than 20 runs for one Work item in 24 hours is refused, and
  the Work item is handed over, as today. It is the backstop for a loop that does move the commit
  (a fix that keeps pushing). Real work peaks at about 9.
- **Too many for the factory.** More than 25 Executor runs in any 60 minutes, or more than 150 in
  24 hours, **stops the factory**: the guard opens an issue labeled `factory-stopped` (one at a
  time, as Main health does for `main-broken`) that says which limit and lists the hour's runs, and
  fails. While a `factory-stopped` issue is open, every guard refuses without handing anything over
  (as it does for a Work item already `needs-human`), and the Conductor starts nothing and says why.
  The Owner closes the issue to start the factory again. Both numbers are about 2.5 times the most
  real work has used, so a heavy day doesn't reach them. They catch a loop spread over many Work
  items, each under its own limit: the hourly one within an hour, the daily one a slow loop.

**The Owner's answer starts the count again.** Otherwise the runs that tripped a limit would still
be in its window when the Owner answers it, and the next run would trip it again at once. So a Work
item's two limits count only runs started after the Owner last handed it back (removed
`needs-human`), and the factory's two count only runs started after the last `factory-stopped`
issue was closed, both within their usual windows. Runs the guard refused during a stop are then
behind the line too. If the guard can't read either time, or whether a `factory-stopped` issue is
open, it refuses, as it does today when it can't list the runs: nothing fails open.

The Conductor no longer stops asking at these limits: it asks, and the guard refuses and hands the
Work item over. A limit the Conductor stops short of can't latch, because the guard never sees the
run past it. `why` still shows each count beside its limit.

The 60 in 24 hours and the Mutation lane's 40 go. The share kept Mutation tickets from spending the
Owner's room under a daily cap that limited work; no limit does that now. Each lane still builds one
Ticket at a time (ADR-0080), which is what keeps the Mutation lane small: a few runs an hour.

**Telling the Owner.** Every Hand-over comment, the guard's and the Conductor's, and every
`factory-stopped` issue mention the Owner (`@` the repository owner, `github.repository_owner`).
GitHub notifies a mention whatever the Owner watches, and emails it under the default
notification settings. A failed run or a label alone isn't how the Owner is told.

The numbers live in `.github/factory/limits.sh` (which replaces `budget.sh`), read by the guard; `policy.ts` mirrors them for
`why`, and `test-conductor-wiring.sh` still fails if the two differ.

## Consequences

- **Easier:** a heavy Batch day is never limited, and Mutation tickets start as soon as their lane
  is free. A loop is stopped and stays stopped until the Owner looks, and the Owner hears about it.
- **What a loop can cost before it stops:** about 2 runs for a misread marker, 20 for a loop on one
  Work item that moves the commit, and up to 25 in an hour or 150 in a day for a loop across many.
  Today's worst case is 60 a day, every day, unnoticed.
- **Harder:** the guard counts two windows and a repeat, and reads the `factory-stopped` issues and
  when the Work item was last handed back: two more API calls per run. Runs the guard refuses while
  the factory is stopped are cheap (no agent); the Conductor reading the issue keeps them few.
- **Checked before accepting:** a mention posted with `GITHUB_TOKEN` (as `github-actions[bot]`)
  emails the Owner. If that ever stops, the mention must come from the Claude App token instead.
- **Mentions are louder.** Every Hand-over now notifies the Owner. Hand-overs are rare by design;
  if they stop being rare, that is the problem to fix.
- **The numbers rest on three days of history.** Revisit them on 2026-12-08, after
  a week of named runs, or the first time a limit stops legitimate work, whichever comes first.
- **Supersedes** the dispatch budget's limits and the Conductor's quiet refusal in ADR-0076, and
  the Mutation lane's share of the budget in ADR-0080. The rest of both stands. The pull request
  that accepts this one marks both as amended by it, in their status lines and the index.
- **To build it** (one Owner pull request; `.github/` and `tools/conductor/` are Owner paths):
  `budget.sh` and `executor-guard.sh` with `test-executor-guard.sh` (and the guard's header, which
  still says a refused run emails the Owner); the `factory-stopped` label
  and the Conductor reading it in `gather.ts`; `refusal()` in `decide.ts` reduced to the stop and
  unreadable runs; `policy.ts`, `why.ts` and their tests; mentions in the guard's `refuse()` and in
  `act.ts`'s Hand-over comment; the Conductor's README, `docs/factory/README.md`, and the glossary
  (a **Stop**).
