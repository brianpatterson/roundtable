# 0123. Let the Mutation lane run without the Owner

- **Status:** Accepted
- **Date:** 2026-12-09
- **Amends:** [ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md) (the
  nightly lane builds one Ticket at a time; a Mutation pull request is merged only once it contains
  `main`'s head), [ADR-0115](0115-a-parked-mutation-ticket-frees-its-lane.md) (a Parked ticket frees
  the lane's one slot), [ADR-0121](0121-a-disproved-disable-goes-to-rework.md) (a disable the check
  can't decide goes to the Owner), [ADR-0093](0093-run-limits-by-what-is-abnormal.md) (one Mutation
  ticket at a time keeps the lane to a few runs an hour)

## Context

On 2026-12-09 the five Mutation tickets #623 to #627 took most of a day and an Owner's session
watching them, though only one of the five pull requests had anything the Owner needed to judge.
The Owner had to step in for reasons that had nothing to do with what the pull requests changed:

- **The disable check couldn't decide.** On #628 and #629 one disabled mutant each was "missing from
  the report" (#630: the check matches mutants by their text, which a comment inside the mutant
  changes). ADR-0121 calls that no evidence either way, so the review passed and
  `mutation-merge.sh` handed both to the Owner. Two Parked tickets then held the lane (ADR-0115), so
  #625 to #627 waited too.
- **A browser test flaked.** A Skill library test, untouched by any of them, ran past Playwright's
  30 seconds on the phone about half the time (fixed in #635). The CI fixer rightly found nothing to
  fix in the pull request, and handed #629 and then #634 over (`needs-human`), which stays until the
  Owner removes it.
- **One at a time.** ADR-0080 gave the nightly lane one slot. It says itself that neither reason the
  Owner's lane builds one at a time applies: a Mutation ticket depends on nothing and ships nothing.
  So five tickets take five rounds of build, CI and review, one after another.

What the factory merges without the Owner is already bounded by checks no agent can talk past:
`mutation-merge.sh` merges only a module's `*.test.ts(x)` files and Stryker disable comments, with no
skipped test and no touched report; a removed test merges only when Stryker shows nothing was lost
(ADR-0083); a disable only when Stryker shows its mutants survive (ADR-0084). CI holds no secrets.

That leaves one place an injected agent could still reach: the Owner's laptop. A test file runs with
the Owner's credentials the next time they run `pnpm test`. Nothing checks what a Mutation test does
beyond the review.

## Options considered

1. **Keep it as it is.** Safe, and each stall costs the Owner a session.
2. **Merge whatever the review passes.** Fast, and it trusts an agent's word where a check can
   decide: what ADR-0080 refused.
3. **Keep every check, and change what happens when a check can't say anything about the pull
   request (chosen).** A check that can't tell says nothing against the pull request, rather than
   handing it to the Owner. The one new risk, a test that reaches outside its process, gets its own
   check.

## Decision

Option 3, in six parts.

1. **A Mutation test may not reach outside its process.** `mutation-merge.sh` hands over (as for a
   skipped test) any added line in a test file that reaches a child process, the filesystem, the
   network, the environment or code loaded at run time: loading Node's `child_process`, `fs`,
   `net`, `http(s)`, `os`, `vm` and the like, or the clients the apps use for them (`pg`,
   `@effect/platform-node`, Effect's HTTP client, Better Auth's client); `process.env` and the other
   ways to `process`, and `import.meta.env`, which Vitest fills from it; `fetch` called or taken
   from `globalThis`, and sockets; file writes; `eval`, `Function`, `require`, and an `import()` of
   anything but one named module. Methods of other objects (`fake.fetch(`, a RegExp's `exec`),
   types (`typeof globalThis.fetch`) and words in strings don't count: across the 105 test files in
   scope today, the pattern flags only the database tests that run migrations and three lines that
   really do reach out. It catches the plain forms; the reviewer treats any other way to the same
   (a computed property of `globalThis` or `process`, a string built to dodge the check) as
   **blocking**.
2. **The browser tests and image builds don't run on an in-scope Mutation pull request.** A module's
   test file never ships, and a disable comment changes no code. CI's `mutation-target` job reads
   the pull request's files with the same rules as `mutation-merge.sh`
   (`.github/factory/mutation-scope.sh`, from `main`) and says whether they're in scope; `browser`
   and `images` skip when they are. A skipped check passes the merge gates. One outside scope gets
   them as before, and goes to the Owner anyway.
3. **A disable the check can't decide is removed, not handed over.** Where ADR-0121 said "no
   evidence either way: the Owner decides", the review now asks, as a **blocking** finding, for the
   comment (or the mutator in its list) to go and the mutant to be named as left alive (ADR-0068).
   That covers a mutant `RuntimeError`, `CompileError` or missing from the report, and a check with
   no verdict. Removing a disable can only show more mutants, never hide one. Rework makes the
   change, with its two Attempts, as for a disproved one.
4. **The nightly lane builds every Mutation ticket at once, within room in the hour.** A Mutation
   ticket holds no slot. The Conductor starts each that's Approved, oldest first, while the
   factory's Executor runs in the last 60 minutes (or 4 for each Mutation build started in them, if
   that's more, since a build that has just started has made only its first run), plus 4 for each
   Mutation build starting in the same pass (this one included), stay at or under 15
   (`policy.mutations`), of the 25 the guard
   allows before it stops the factory (ADR-0093). Four runs is about what a Mutation ticket's first
   hour takes (build, review, a fix or a rework), and the 10 left are the Owner's. ADR-0093 counted
   on one Mutation ticket at a time to keep the lane to a few runs an hour; this does it instead,
   and still never stops short of a limit the guard enforces. `dispatch.sh`, which the build's guard
   runs, agrees on the lane: only a ticket it couldn't read holds a Mutation ticket back. It doesn't
   count the hour's runs: the Conductor decides that.
5. **Two Parked still stop new Mutation builds.** ADR-0115's reason holds whatever the slots: two
   tickets waiting on the Owner at once point at the factory, not a ticket. While two are Parked,
   none starts.
6. **A Mutation pull request behind `main` only by other Mutation merges isn't updated.** With
   several open at once, every merge would make the rest stale, and each update costs a CI run and a
   review. `mutation-merge.sh` reads what `main` gained since the pull request's base. When every
   file there is a module's test file, or changes only Stryker comments and blank lines, and none
   is a file the pull request changes too, the code the pull request was tested against is the
   code it merges into, so it merges as it is. Any other change to `main` updates it as before: two
   pull requests' tests in one file are tested together only once `main` is merged in.

## Consequences

- A Mutation pull request comes to the Owner only when it changes something outside a module's test
  files and its own disable comments, reaches outside its process, or Rework's Attempts run out.
- Nothing about Mutation work needs the Owner's laptop or a session watching it: the nightly run,
  the builds, the merges and the sweeper all run in GitHub Actions.
- A disable dropped because the check couldn't decide leaves its mutant alive and named. The nightly
  run skips mutants already asked for (ADR-0051), so it isn't asked again; a later Mutation ticket
  for the file can still kill it. #630 makes the check decide more often.
- Two Mutation pull requests can conflict in a shared test file. GitHub says so, and the conflict
  resolver takes it ([ADR-0058](0058-factory-resolves-conflicts.md)), as for any factory pull request.
- Five builds at once queue for runners: a Verifier waited two and a half hours on 2026-12-07
  (ADR-0115). It's still sooner than five in a row.
- The pattern in part 1 can be dodged by code written to dodge it. The review and the agents' own
  sandboxes are what's left; revisit if a Mutation test ever needs one of those APIs.
- Revisit part 4's numbers if the run limits change, or if a Mutation ticket's first hour often
  takes more than four runs.
