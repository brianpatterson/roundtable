# The software factory: where each part lives

The factory's workflows, scripts and agent prompts, and the ADR behind each. Its words are in
[`GLOSSARY.md`](GLOSSARY.md); the Conductor's design and rules are in
[`tools/conductor/README.md`](../../tools/conductor/README.md); `docs/architecture.md` has the
current state as a whole.

## Building tickets

- `.github/workflows/factory.yml` and `.github/factory/implementer.md`: the implementer, which
  builds issues the owner labels `ready` ([ADR-0025](../adr/0025-software-factory-implementer.md)).
  Tickets come from the forms in `.github/ISSUE_TEMPLATE/`. The same workflow fixes CI failures on
  factory PRs and on PRs labeled `autofix` ([ADR-0028](../adr/0028-software-factory-ci-fixer.md)).
- `.github/workflows/rework.yml` restarts it when the reviewer asks for changes on a factory PR
  ([ADR-0037](../adr/0037-software-factory-rework.md)), and once on a review whose findings are all
  minor ([ADR-0053](../adr/0053-review-verdict-from-blocking-findings.md)).
- On a user report's issue it first fetches the report with `.github/factory/fetch-report.sh` (a
  token the agent never sees), and `guard-report-text.sh` takes down what quotes it
  ([ADR-0041](../adr/0041-factory-reads-user-reports.md)).
- `.github/factory/dispatch.sh` (the Factory workflow's gate and `.github/workflows/dispatcher.yml`)
  builds `ready` tickets one at a time, each once the issues blocking it are merged and deployed
  ([ADR-0047](../adr/0047-factory-dispatcher.md)), and Mutation tickets all at once
  ([ADR-0123](../adr/0123-mutation-lane-runs-unattended.md)).
- After a build, `.github/factory/merge-main.sh` merges in a main that changed only `.github/`,
  `.claude/` or `CLAUDE.md`, which the agent's sandbox can't write, and pushes with a fresh App
  token ([ADR-0072](../adr/0072-factory-merges-main-after-the-build.md)). When such a main
  refused the agent's own push, it returns `requeue`, and once `.github/factory/requeue.sh` confirms
  main changed a workflow, the Conductor builds the ticket again from main
  ([ADR-0122](../adr/0122-requeue-a-build-main-outran.md)).
- `.github/factory/uncommitted-work.sh` names the files an agent changed but never committed, in the
  job summary and the job's comment: a build's on the ticket, and a CI fix's, a rework's, a conflict
  resolution's or an answered mention's on the pull request. Agents that build, fix or
  rework are refused subagents (`test-agent-allowlists.sh` checks it).
- Then it hands the ticket to the owner if the agent published a branch other than the ticket's
  own, or changed the factory's rules ([ADR-0047](../adr/0047-factory-dispatcher.md)).
  `.github/factory/other-lane-builds.sh` names the tickets building at the same time whose pull
  requests aren't this agent's (the other lane's, and every other Mutation ticket, which the nightly
  lane builds at once, [ADR-0123](../adr/0123-mutation-lane-runs-unattended.md)), and `classify-head.sh` sorts each branch into the ticket's
  own, that ticket's (checked against the base it was built on) or foreign
  ([ADR-0080](../adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)).
  A branch the agent named but never pushed published nothing (`protected-changes.sh` exits 3): a
  build that says `built` is built again once, then handed over, and one that stopped goes back with
  the agent's reason. `test-build-result.sh` runs the step.
- `.github/workflows/resolve-conflicts.yml` merges main into a factory PR that conflicts with it,
  after every merge and when the sweeper finds one, and has the implementer resolve it;
  `pnpm check:adrs` catches two ADRs taking one number, the usual cause
  ([ADR-0058](../adr/0058-factory-resolves-conflicts.md)). Dependabot's own bumps are left to
  Dependabot's rebase.

## Deciding what runs next

- `.github/workflows/sweeper.yml` checks open factory PRs every 20 minutes: it reruns a cancelled
  CI once and labels any other stuck PR `needs-human` with the reason
  ([ADR-0040](../adr/0040-factory-sweeper.md)). GitHub's cron runs hours late here, so a Cloudflare
  Worker (`infra/factory-clock.tf`) starts both sweeps by `workflow_dispatch`, and each pings a
  Better Stack heartbeat that alerts after an hour without a sweep
  ([ADR-0060](../adr/0060-factory-clock.md)).
- The `FACTORY_CONDUCTOR` repository variable, `on`, replaces all that deciding with the Conductor
  (`tools/conductor/`, run by `.github/workflows/conductor.yml`): it starts each workflow by
  `workflow_dispatch`, which first runs `.github/factory/executor-guard.sh`, whose run limits
  (`limits.sh`) hand a looping Work item over or stop the factory with a `factory-stopped` issue
  ([ADR-0093](../adr/0093-run-limits-by-what-is-abnormal.md));
  `test-conductor-wiring.sh` keeps the two in step ([ADR-0075](../adr/0075-factory-conductor.md),
  [ADR-0077](../adr/0077-wire-the-conductor.md)).
  `.github/workflows/pull-request-event.yml` relays pull request events to it by `workflow_run`,
  since GitHub refuses `pull_request_target` in public repositories
  ([ADR-0116](../adr/0116-relay-pull-request-events-to-the-conductor.md)), and the Owner's
  `review` label to Review ([ADR-0117](../adr/0117-relay-the-review-label.md)).
- `FACTORY_BATCHES=on` builds a spec's tickets into a `batch/<spec>` branch:
  `.github/workflows/batch-merge.yml` (no agent, `.github/factory/batch-merge.sh`, the batch merger
  App's token) opens it, merges each reviewed ticket into it once every gate passes and it touches
  no path in `.github/factory/owner-paths`, merges main in while its tickets build (the owner does when main changed a
  workflow), and opens the batch pull request the owner merges once, as soon as the last ticket
  closes, whether or not the branch contains main. A ticket merged after that, such as the
  architecture review's, is added to the table in its description
  ([ADR-0082](../adr/0082-batch-branches-through-the-conductor.md),
  [ADR-0091](../adr/0091-open-the-batch-pull-request-without-main.md)).

## Handing over to the Owner

- Every Hand-over goes through `.github/factory/hand-over.sh`: it labels the Work item
  `needs-human` and mentions the Owner in its comment, since GitHub sends nothing for a label
  ([ADR-0093](../adr/0093-run-limits-by-what-is-abnormal.md),
  [ADR-0094](../adr/0094-every-hand-over-mentions-the-owner.md)). `test-hand-over.sh` fails if any
  other script or workflow adds the label. Only the Owner takes it off, but for the hold
  `batch-update` puts on a Batch, which the batch merger takes off once every Ticket is closed
  ([ADR-0128](../adr/0128-release-batch-updates-own-hold.md)).

## Reviewing

- `.github/workflows/review.yml` and `.github/factory/reviewer.md`: the reviewer agent, which
  comments on every PR but Dependabot's once CI is green
  ([ADR-0026](../adr/0026-software-factory-reviewer.md),
  [ADR-0033](../adr/0033-review-every-pull-request.md)), and at once on one the Owner labels
  `review`, through the `Pull request event` relay and `.github/factory/review-label.sh`, which
  checks the Owner added it
  ([ADR-0117](../adr/0117-relay-the-review-label.md)). `.github/factory/post-review.sh` sets the
  verdict from the blocking findings
  ([ADR-0053](../adr/0053-review-verdict-from-blocking-findings.md)), edits its one comment on each
  re-review and posts a short new one when it asks for changes, so Auto-fix sees it
  ([ADR-0046](../adr/0046-review-posts-new-comment-on-changes.md)), and on the owner's own pull
  requests also when a ready review has minor findings, so Auto-fix fixes them, numbered and up to
  three in a row ([ADR-0104](../adr/0104-auto-fix-up-to-three-minor-passes.md)). The reviewer's
  severities (blocking, minor, nit) and its rule for pull requests that design work are in
  `reviewer.md` ([ADR-0101](../adr/0101-review-findings-get-fixed.md)), its check that the web
  app's text comes from catalogs ([ADR-0100](../adr/0100-ui-text-in-message-catalogs.md),
  [ADR-0102](../adr/0102-each-module-owns-its-catalog.md)), with the scale it reviews
  at: `docs/architecture.md` §2 and §8
  ([ADR-0105](../adr/0105-read-designs-cold-and-review-them-at-the-stated-scale.md)), where only
  capacity and performance concerns defer and no correctness bug does
  ([ADR-0106](../adr/0106-scale-deferral-covers-capacity-only.md)). On a draft, it checks that the
  head does what the description says would make it ready, and blocks when it doesn't: its
  ✅ Ready is what lets the batch merger ready and merge a Batch's draft.
  `/plan-step` runs the same prompt on a docs branch before its pull request opens, after a cold
  read by an agent playing the implementer.
- `.github/workflows/review-follow-up.yml` (no agent, `.github/factory/file-review-follow-up.sh`)
  files the minor findings a merged pull request's last review still lists as one
  `review-follow-up` issue, which the owner reads and labels `ready`
  ([ADR-0101](../adr/0101-review-findings-get-fixed.md)), all but those the reviewer marked
  `(no ticket)` ([ADR-0107](../adr/0107-file-only-minor-findings-worth-a-ticket.md)). One from a pull
  request into an open Batch joins it as a sub-issue of the Spec (`.github/factory/join-batch.sh`), so
  it builds on the Batch branch, where its code is. Its review's **Follow-ups** go in a second
  `review-follow-up` issue of their own, which never joins a Batch
  ([ADR-0125](../adr/0125-file-the-reviews-follow-ups.md)).
- Review, Rework and the sweeper set the `factory` commit status through
  `.github/factory/factory-status.sh`: pending while the factory works on a commit, success when
  it's the owner's turn ([ADR-0063](../adr/0063-factory-status-check.md)).

## Isolating the agents

- Agent jobs run `.github/actions/isolate-agent` and `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, and
  publish only through `.github/factory/guard-secrets.sh`
  ([ADR-0029](../adr/0029-software-factory-credential-hardening.md)).
- Before the agent starts, main's `.github/factory/install-browsers.sh` installs Chromium for the
  browser tests, running no code from the branch; the reviewer reads the CI run's screenshots
  ([ADR-0066](../adr/0066-factory-writes-and-reads-browser-tests.md)).
- That isolation leaves the lockfile and `node_modules/.bin` read-only, so agents never add a
  package: they stop and name it, and a human adds it
  ([ADR-0050](../adr/0050-factory-adds-no-dependencies.md)).
- Agent jobs keep no dependency cache: theirs would be saved under main
  ([ADR-0030](../adr/0030-factory-code-scanning-findings.md)).
- Steps after an agent runs: see ADR-0072 for where they may run git
  (`test-checkout-before-agent.sh` checks it).

## Retros and architecture reviews

- `.github/workflows/retro.yml` and `.github/factory/retro.md`: when every sub-issue of a spec
  closes, the batch retrospective reads how the factory built it, from the trails
  `.github/factory/agent-trail.sh` keeps of each agent run, and opens one `retro` issue of fixes to
  the factory's environment ([ADR-0064](../adr/0064-factory-retro-per-batch.md)), plus one `docs`
  finding for what the finished spec left stale; `/plan-step` §7 applies them and ticks the
  step's roadmap entry ([ADR-0098](../adr/0098-close-a-steps-docs-with-its-retro.md)), for a
  Batch in a pull request into its Batch branch, so the Batch pull request marks the step built
  ([ADR-0111](../adr/0111-the-batch-pull-request-closes-its-steps-docs.md)). For a Batch
  ([ADR-0082](../adr/0082-batch-branches-through-the-conductor.md)), `batch-merge.sh`'s `pr` step
  starts it instead, by `workflow_dispatch`, when it opens the Batch pull request:
  `select-retro.sh` and `gather-retro.sh` find each Ticket's pull request from the batch merger's
  marked comment, and the Spec stays open for the Batch pull request to close. Both only read
  from GitHub, so their `gh` calls go through `.github/factory/retry-gh.sh`, which tries a call
  again when GitHub fails (a 5xx or a dropped connection) rather than losing the run. The issue opens
  with whether the factory can build each finding, which `.github/factory/buildable.sh` reads
  from the files it names: none in `.github/`, `.claude/` or `CLAUDE.md`, the paths
  `protected-changes.sh` refuses ([ADR-0029](../adr/0029-software-factory-credential-hardening.md)).
- `.github/workflows/architecture.yml` runs the vendored architecture skills in
  `.github/factory/skills/` and opens `architecture` issues
  ([ADR-0031](../adr/0031-weekly-architecture-review.md)); don't edit those skills, update them
  from upstream. Retro starts it when a spec's batch closes (with `ref: batch/<spec>` for a Batch,
  which it then reviews before it reaches main); the Monday run is a backstop that
  `.github/factory/select-architecture.sh` skips when main hasn't changed since a review
  ([ADR-0067](../adr/0067-architecture-review-per-batch.md)). A Batch's review keeps
  one ticket, a sub-issue of the Spec that `.github/factory/architecture-ticket.sh` files before the
  agent starts and rewrites with every finding, or with why the review failed (`needs-human`)
  ([ADR-0132](../adr/0132-one-architecture-ticket-per-batch.md)). It builds on the Batch branch, and
  the Batch waits for the Owner's call on it ([ADR-0095](../adr/0095-architecture-findings-join-their-batch.md)).
  Review follow-ups of the Batch's pull requests join it the same way (`file-review-follow-up.sh`).
  Each opens with whether the factory can build it (`buildable.sh`, as for a retro).

## Mutation testing

- `.github/workflows/mutation.yml`: Stryker on the web app and the API, nightly on main in shards
  (`tools/stryker/shard.mjs`, [ADR-0078](../adr/0078-shard-the-nightly-mutation-run.md),
  [ADR-0140](../adr/0140-fit-a-full-web-mutation-run-in-its-time-limit.md)), advisory;
  not on pull requests ([ADR-0027](../adr/0027-mutation-testing-stryker.md),
  [ADR-0039](../adr/0039-nightly-mutation-and-security-audit.md)), except CI's run on a mutation
  ticket's one file, which the reviewer reads
  ([ADR-0069](../adr/0069-stryker-on-mutation-pull-requests.md)), on the lines of the ticket's own
  mutants (`tools/stryker/ticket-mutants.mjs`,
  [ADR-0120](../adr/0120-mutate-only-the-tickets-mutants.md)).
- Most nights reuse the last run's results
  ([ADR-0062](../adr/0062-incremental-nightly-mutation-testing.md)), less the ones that would file a
  ticket nobody can fix, which `tools/stryker/prune-incremental.mjs` drops first
  ([ADR-0139](../adr/0139-drop-results-that-file-unfixable-mutation-tickets.md)).
- It then tops up to five open tests-only `mutation` tickets, one per file, through
  `.github/factory/file-mutation-issue.sh`, labeled `ready` by the workflow, which the dispatcher
  accepts on that kind of ticket only ([ADR-0051](../adr/0051-nightly-mutation-tickets.md),
  [ADR-0052](../adr/0052-more-mutation-tickets-behind-the-owners.md)).
- They build in their own lane, beside the owner's tickets, all at once while the hour's runs
  leave room (`policy.mutations`), and
  `.github/workflows/mutation-merge.yml` (no agent, `.github/factory/mutation-merge.sh`) merges a
  pull request for one that changes only a module's test files, once it's up to date, green and
  reviewed ✅; anything else stays the owner's
  ([ADR-0080](../adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)). What it may
  change, and what a test in it may not reach (a child process, the filesystem, the network, the
  environment), is `.github/factory/mutation-scope.sh`, which CI also reads to skip the browser
  tests and image builds on one in scope; one behind `main` only by other Mutation merges counts as
  up to date ([ADR-0123](../adr/0123-mutation-lane-runs-unattended.md)). One that waits on the
  owner is Parked; two Parked stop new ones
  ([ADR-0115](../adr/0115-a-parked-mutation-ticket-frees-its-lane.md)).
- One that removes a test or an assertion merges only when CI's killed-set check
  (`tools/stryker/killed-set.mjs`) shows its tests still detect every mutant the base's did
  ([ADR-0083](../adr/0083-mutation-merge-checks-the-killed-set.md)), in a CI job of its own
  ([ADR-0089](../adr/0089-stryker-runs-finish-inside-their-steps.md)). The base's side comes from
  the nightly run's reports for every file they hold as it is at the merge base
  (`tools/stryker/killed-set-nightly.sh`), and from a Stryker run with the base's tests only for
  the rest ([ADR-0090](../adr/0090-killed-set-base-from-the-nightly-run.md)).
- One that adds Stryker disable comments to the ticket's file (`next-line`, or a short `disable` …
  `restore` pair, [ADR-0087](../adr/0087-verify-disable-restore-pairs.md), which may hold `next-line`
  ones, [ADR-0118](../adr/0118-nested-next-line-disables.md)) merges only with the
  `stryker-disables` status: Review's `verify` job switches them off, and every mutant they hide
  survives the PR's tests and those the verifier agent (`.github/factory/verifier.md`) writes to
  kill them, with every run of PR code sandboxed (`.github/factory/sandbox.sh`,
  `tools/stryker/disables.mjs`, [ADR-0084](../adr/0084-verify-stryker-disables.md)), mutating only
  the lines of the mutants they hide ([ADR-0089](../adr/0089-stryker-runs-finish-inside-their-steps.md)).
  The review reads the check's verdict, and a comment it disproves is a blocking finding for
  Rework; only a check with no evidence either way (a timeout, a mutant that errored) goes to the owner
  ([ADR-0121](../adr/0121-a-disproved-disable-goes-to-rework.md)).

## Security audit

- `.github/workflows/security-audit.yml` and `.github/factory/auditor.md`: the nightly security
  auditor (skipped when main hasn't changed), which runs throwaway tests and files private draft
  advisories ([ADR-0036](../adr/0036-weekly-security-audit.md),
  [ADR-0039](../adr/0039-nightly-mutation-and-security-audit.md)).
