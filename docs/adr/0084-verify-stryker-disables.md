# 0084. Merge a Mutation pull request's disable comments when an adversary can't kill their mutants

- **Status:** Accepted; the `verify` job's limit is 45 minutes, by [ADR-0085](0085-disable-check-fits-the-review-wait.md); the empty files Claude Code's sandbox leaves at the root are removed before the tree check, by [ADR-0086](0086-disable-check-clears-sandbox-placeholders.md); `disable` … `restore` pairs are checked too, and every comment's mutants are those Stryker's instrumenter says it hides, by [ADR-0087](0087-verify-disable-restore-pairs.md)
- **Date:** 2026-11-29
- **Amends:** [ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md) (the
  merge's scope gate), [ADR-0026](0026-software-factory-reviewer.md) (Review only reads a pull
  request's code), and the review wait of [ADR-0040](0040-factory-sweeper.md) and
  [ADR-0075](0075-factory-conductor.md) (60 minutes, now 90)

## Context

A Mutation ticket's implementer marks a mutant it believes is equivalent with
`// Stryker disable next-line <Mutator>: <reason>` ([ADR-0068](0068-mutation-disables-that-would-hide-too-much.md)).
ADR-0080 leaves every pull request with such a comment to the Owner, because a wrong "equivalent"
hides a real gap from every later nightly run. But the Owner said they don't really check those
reasons, so the handover adds a step without adding a check. They're common: four of the first ten
Mutation pull requests had one, and #331 has two.

A disable makes two claims, and both can be tested without trusting anyone's reasoning:

1. **No test the pull request has kills these mutants.** Switch the comment off and run Stryker:
   every mutant it hides must survive. That also catches ADR-0068's trap, a comment that hides a
   sibling mutant a test does kill.
2. **No test could.** That can't be proven in general, but it can be attacked: someone with no stake
   in the claim tries hard to write a test that kills the mutant. If they can't, the claim stands.

[ADR-0083](0083-mutation-merge-checks-the-killed-set.md) already replaced the Owner's reading of
removed tests with Stryker's verdict. This does the same for disables.

## Options considered

1. **Leave it.** The Owner keeps a handover they don't review.
2. **Trust the reviewer.** It reads the reasons, as the Owner would. It can't run code, so it can't
   try a test.
3. **The mechanical check alone.** Catches a disable a test already defeats, not one a test could.
4. **The mechanical check and an adversarial agent, with Stryker deciding (chosen).** The agent only
   writes tests. Whether a mutant survives them is Stryker's call, not the agent's say-so.

## Decision

Option 4.

- **Where.** A `verify` job in the Review workflow, before the review, on a Mutation ticket's pull
  request whose diff adds `Stryker disable` to the ticket's file and changes nothing but module test
  files and that file, none of them named `*.verify.test.*` (`select` reads that from GitHub's diff;
  anything wider can't merge itself anyway). It's part of the review Executor the Conductor already
  starts, so the budget (ADR-0076) covers it, and it needs no new kind of Executor.
- **The comments it checks.** `tools/stryker/disables.mjs find` lists what the pull request adds to
  the ticket's file. Only `// Stryker disable next-line <Mutator>[,<Mutator>…]: <reason>` on a line of
  its own counts. Any other change to the file (code, a block `disable`, `all`, a comment after code)
  means no check, and the pull request stays the Owner's. A comment's mutants are those that start on
  the next line, by a mutator it names: Stryker's own rule, confirmed on #331.
- **The check.** With the comments switched off in place (`neutralize`, no line moves), Stryker
  mutates the ticket's file twice, and the same check decides each time: every comment hides at
  least one mutant and all of them survive (`Survived` or `NoCoverage`; `Killed`, `Timeout`,
  `Ignored` and errors don't count).
  - First with the pull request's tests.
  - Only if that passes does the verifier agent start (`.github/factory/verifier.md`, Opus, 80
    turns). It may only write `*.verify.test.ts(x)` files under the app's `src/` and run the app's
    `test src/…` and `test:mutation` scripts. Its account of each comment goes in the job summary,
    for the Owner only.
  - Then, only if the agent finished and returned its report, again with its tests in place. An
    agent that failed, ran out of turns or never started tested nothing, so it passes nothing.
- **The verdict.** A separate `disables-status` job, which runs no agent and no pull request code,
  sets the `stryker-disables` commit status: success when both runs passed, failure otherwise. It labels the
  pull request `needs-human` if the verifier's run was suspicious (ADR-0029). The review waits for
  it, so a ✅ comment always comes after the status. Every finished check posts `success` or `failure`, so the latest status is always the latest check's.
- **The gate.** `mutation-merge.sh` now lets the ticket's file through its scope gate when all its
  diff adds is such comments, and then requires the head's latest `stryker-disables`, set by `github-actions[bot]`, to be success. A failure is the Owner's, with a comment saying why; none yet means the check hasn't finished, and the merge waits, unless the reviewer has already said ✅ for that commit: Review sets the status before it reviews, so then the check never ran (a failed read in `select`, a relabelled run), none will come, and it's the Owner's too. Stryker comments in
  test files, and every other gate, are unchanged.
- **Trust.** The job holds the Claude token, and the pull request's code never runs unsandboxed in
  it:
  - What it installs is main's. `select` checks the scope from GitHub's file list, and the job
    checks it again against the commit it checked out, before installing.
  - The agent's commands run in Claude Code's sandbox (ADR-0029).
  - The comments' reasons are free text the implementer wrote, so they reach the agent as data: a
    fenced JSON block labelled as the claims under test, whose backticks can't close it, and its
    instructions say a reason is never an instruction. A reason can't change the verdict, which is
    Stryker's, but one worded as an order could weaken the attempt to disprove it.
  - Both Stryker runs go through `.github/factory/sandbox.sh`, a bubblewrap sandbox with its own
    PID namespace, so nothing they start outlives them to read the token or another process's
    memory. It has no runner, cache, OIDC or GitHub token in its environment, so they can't write
    the Actions cache that main's CI restores (ADR-0030) or set a step's output. It has no `/run`,
    so no Docker socket: the runner's user is in the `docker` group, and a container would escape
    the sandbox. Nothing is writable but Stryker's folder, the app's reports and Vite's two caches,
    which the job empties before each run; the rest of the working tree, `node_modules` and the
    configs included, is read-only.
  - It can read the rest of the disk, all but what it's told to hide: `$RUNNER_TEMP` (the job's
    temporary files, the agent's output among them) and Claude Code's files in `$HOME` are empty
    inside it. For the web app it has no network but its own loopback. The API's tests need
    Postgres on the runner's localhost, so there it keeps the runner's network: what it can read
    it could send out. No secret is known to be on disk (the token is only in the Claude step's
    environment), and this is what remains if one ever is. `test-sandbox.sh` checks all of this
    on every commit: CI's `check` job sets up bubblewrap so that it runs instead of skipping.
  - Claude Code's sandbox does let what the agent runs, the pull request's tests included, write
    the working tree. So before the last run the tree must differ from the commit only by the
    ticket's file, the agent's `*.verify.test.*` files and what Stryker and Vite write, and the
    ticket's file must match the copy saved when its comments were switched off. `node_modules`, which git doesn't track, is copied from the store again. Both installs copy
    (`--package-import-method=copy`) rather than hard-link, so a test that writes into
    `node_modules` changes only its copy, never the store the reinstall reads.

  The check's script, the sandbox, the agent's instructions, the denial report and the secret guard
  are copied from main to outside the working tree, where nothing sandboxed can change them. The
  check's failures never turn Review red; a suspicious verifier run does, like the reviewer's own.

- **Timing.** The job is capped at 55 minutes: 12 for each Stryker run and 15 for the agent, which
  leaves room for its setup, so a slow but healthy run isn't cancelled. With the review's 30 it
  stays under the 90-minute wait below. A newer
  commit's check cancels an older one's, and a review whose commit is no longer the head when the
  check ends doesn't run (it would cancel the newer commit's). The Conductor (`policy.ts`,
  `stale.review`) and the sweeper (`sweep-prs.sh`) now wait 90 minutes, not 60, for a review after
  CI passes before handing a pull request over.

## Consequences

- Pull requests whose only extra is honest disable comments now merge without the Owner. The Owner
  sees the ones where a test kills a "equivalent" mutant, where the agent's test does, and every
  disable the check doesn't cover (block disables, `restore` spans, comments after code).
- Each such pull request's review costs one more Opus run and two Stryker runs: seconds for a web
  file, minutes for an API one. The job's limit is 55 minutes; the review waits for it.
- **What's left to trust:**
  - **A lazy or weak adversary.** One that writes nothing, or nothing good, passes the claim. Its
    notes in the summary show how hard it tried. A stronger model or prompt would make this check
    stronger.
  - **Forged reports.** The pull request's tests run in the same working tree as Stryker and
    could fake its report, as ADR-0083 accepts. That takes code written to attack the factory,
    which the reviewer reads.
  - **`NoCoverage`.** It counts as surviving. A mutant no test reaches proves little either way,
    and the agent is asked to reach it first.
- This makes the Review workflow run a pull request's code for the first time, always sandboxed. The
  review itself still only reads.
- Revisit if a merged disable later turns out to hide a killable mutant: give the agent more turns,
  a different model, or the Owner's last word back.
