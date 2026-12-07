# 0116. Wake the Conductor on pull request events through a relay, not `pull_request_target`

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The Conductor wakes on pull request events ([ADR-0075](0075-factory-conductor.md)), and
`conductor.yml` took them with `pull_request_target`: it runs from main with write permissions and
never checks out the pull request's code. From 2026-12-02 GitHub refuses `pull_request_target` in
public repositories unless an Actions event policy allows it. Every such run of the Conductor has
ended in `startup_failure` since 22:48Z that day. The run page's annotation says "GitHub restricts
`pull_request_target` on public repositories by default", and the run has no jobs. Its `issues`,
`issue_comment`, `workflow_run` and `workflow_dispatch` runs still start. Being level-triggered,
the Conductor lost nothing: the next pass, by the clock or by CI finishing, saw the change. But a
pull request marked ready, labeled or pushed waited up to 20 minutes instead of waking it.

## Options considered

1. **Allow `pull_request_target` in the repository's Actions event policy.** One setting, and no
   change to the workflow. But it turns back on, for every workflow in the repository, a trigger
   GitHub now blocks because it runs with write permissions on events anyone with a fork can cause.
   Only the Owner can change it, and nothing in the repository records it.
2. **Run `conductor.yml` on `pull_request`.** It would run the pull request branch's copy of the
   file. A fork's or Dependabot's pull request gets a read-only token, so the pass's writes fail.
3. **A relay:** a `pull_request` workflow with no permissions, no secrets and no checkout, whose
   completion wakes the Conductor through `workflow_run`. That event runs `conductor.yml` from
   main with its own permissions, whoever caused it, as it already does when CI ends (Dependabot's
   CI included). The cost is a few seconds of runner per pull request event, and a wake that comes
   a little later, once the relay's run ends.

## Decision

Option 3. `.github/workflows/pull-request-event.yml` (`Pull request event`) takes the pull request
events `conductor.yml` took, and `conductor.yml` wakes on its `workflow_run` instead of on
`pull_request_target`. `test-conductor-wiring.sh` checks the two stay in step.

## Consequences

- The Conductor wakes on pull request events again, with GitHub's default left in place.
- A fork's pull request from a first-time contributor waits for the Owner's approval before the
  relay runs; the clock still covers it.
- GitHub doesn't run `pull_request` workflows for activity on a pull request that has a merge
  conflict, which `pull_request_target` didn't have to deal with. A label, edit or ready-for-review
  on a conflicting pull request no longer wakes the Conductor, so the clock picks it up, the
  conflict resolver's Work items included.
- The relay's job adds a check run, `relay`, to every pull request head. The Conductor leaves it
  out of CI and of its history (`evidence.ts`'s `RELAY_CHECK`), and so do the batch merger and Mutation merge
  (`merge-gates.sh`'s `relay_check`), both pinned to the job's name by the wiring test. Counted, a
  finished relay would read as "CI passed" on a head where CI never started, and a cancelled one
  would hold a merge forever, since nothing reruns it.
- Review's `pull_request_target` trigger (the Owner's `review` label) is blocked the same way, and
  is left for its own change: Review still runs after CI passes on each new commit.
- Revisit if GitHub drops `workflow_run` for runs of `pull_request` workflows, or limits it the
  same way.
