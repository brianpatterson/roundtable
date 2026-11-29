# 0084. Merge a Mutation pull request's disable comments when an adversary can't kill their mutants

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** [ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md) (the
  merge's scope gate) and [ADR-0026](0026-software-factory-reviewer.md) (Review only reads a pull
  request's code)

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
  request whose diff adds `Stryker disable` to the ticket's file (`select` reads that from GitHub's
  diff). It's part of the review Executor the Conductor already starts, so the budget (ADR-0076)
  covers it, and it needs no new kind of Executor.
- **The comments it checks.** `tools/stryker/disables.mjs find` lists what the pull request adds to
  the ticket's file. Only `// Stryker disable next-line <Mutator>[,<Mutator>…]: <reason>` on a line of
  its own counts. Any other change to the file (code, a block `disable`, `all`, a comment after code)
  means no check, and the pull request stays the Owner's. A comment's mutants are those that start on
  the next line, by a mutator it names: Stryker's own rule, confirmed on #331.
- **The check.** With the comments switched off in place (`neutralize`, no line moves), Stryker
  mutates the ticket's file twice. The first run uses the pull request's tests. Only if every
  comment hides at least one mutant and all of them survive (`Survived` or `NoCoverage`; `Killed`,
  `Timeout`, `Ignored` and errors don't count) does the verifier agent start
  (`.github/factory/verifier.md`, Opus, 80 turns). It may only write `*.verify.test.ts(x)` files
  beside the ticket's file and run the app's `test` and `test:mutation` scripts. Then, however the
  agent ended, Stryker runs once more with its tests in place, and the same check decides. The
  agent's own account of each comment goes in the job summary, for the Owner and nothing else.
- **The verdict.** The `verify` job holds no write token. A separate `disables-status` job, which
  runs no agent and no pull request code, sets the `stryker-disables` commit status to success only
  when the check passed. It labels the pull request `needs-human` if the verifier's run was
  suspicious (ADR-0029). The review waits for both, so a ✅ comment always comes after the status.
- **The gate.** `mutation-merge.sh` now lets the ticket's file through its scope gate when all its
  diff adds is such comments, and then requires `stryker-disables` = success on the head, set by
  `github-actions[bot]`. Without it, it's the Owner's, with a comment saying why. Stryker comments in
  test files, and every other gate, are unchanged.
- **Trust.** The check's script and the agent's instructions come from main. The pull request's
  tests run in the same job and could rewrite the copied script, so its SHA-256 goes into a step
  output first and each use checks it, as ADR-0083 does with its comparator. Stryker runs without
  the runner's file-command variables (`GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_PATH`,
  `GITHUB_STEP_SUMMARY`), so the tests can't simply set the verdict or the agent step's
  environment; the step's own shell writes `passed=true`. The check's failures never turn Review
  red; a suspicious verifier run does, like the reviewer's own (ADR-0029).

## Consequences

- Pull requests whose only extra is honest disable comments now merge without the Owner. The Owner
  sees the ones where a test kills a "equivalent" mutant, where the agent's test does, and every
  disable the check doesn't cover (block disables, `restore` spans, comments after code).
- Each such pull request's review costs one more Opus run and two Stryker runs: seconds for a web
  file, minutes for an API one. The job's limit is 75 minutes; the review waits for it.
- **What's left to trust:**
  - **A lazy or weak adversary.** One that writes nothing, or nothing good, passes the claim. Its
    notes in the summary show how hard it tried. A stronger model or prompt would make this check
    stronger.
  - **Forged reports and outputs.** The pull request's tests could fake Stryker's report, as
    ADR-0083 accepts. A test that hunts down the runner's file-command files on disk could still
    write a step output; that takes code written to attack the factory, which the reviewer reads.
  - **`NoCoverage`.** It counts as surviving. A mutant no test reaches proves little either way,
    and the agent is asked to reach it first.
- This makes the Review workflow run a pull request's code for the first time, in one job, isolated
  like the implementer's (`isolate-agent`, subprocess environment scrubbed, no write token). The
  review itself still only reads.
- Revisit if a merged disable later turns out to hide a killable mutant: give the agent more turns,
  a different model, or the Owner's last word back.
