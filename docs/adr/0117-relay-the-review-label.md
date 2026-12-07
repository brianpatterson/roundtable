# 0117. Start a review on the Owner's `review` label through the pull request event relay

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

Review starts at once when the Owner labels a pull request `review`
([ADR-0026](0026-software-factory-reviewer.md), [ADR-0033](0033-review-every-pull-request.md)).
`review.yml` took that label with `pull_request_target`, which runs from main with write
permissions. Since 2026-12-02 GitHub refuses `pull_request_target` in public repositories unless an
Actions event policy allows it, so every labeled run ends in `startup_failure` with no jobs. Review
still runs after CI passes and on the Conductor's `workflow_dispatch`, but the label does nothing,
and the factory status's "label the pull request review to rerun it" points at a dead end.
[ADR-0116](0116-relay-pull-request-events-to-the-conductor.md) fixed the same problem for the
Conductor with `pull-request-event.yml` (`Pull request event`), a `pull_request` workflow with no
permissions, no secrets and no checkout, whose completion wakes `conductor.yml` by `workflow_run`.

A `workflow_run` payload doesn't carry what the relay saw: not the action, not the label, and
`actor` says who caused the event but not why. Review's `select` checked
`github.event.label.name == 'review'`, that the actor was the Owner, and that the head repository
was this one.

## Options considered

1. **Allow `pull_request_target` in the repository's Actions event policy.** Rejected for the
   reasons ADR-0116 gives: it turns back on, for every workflow, a trigger GitHub now blocks, and
   nothing in the repository records it.
2. **Replace the label with `workflow_dispatch` by hand** (Actions → Review → Run workflow). It
   works today, but it's a form with five inputs that the Conductor's guards expect, and it loses
   the one-click label on the pull request page.
3. **Wake Review on the relay too, and find the label in the API.** Review's pick step reads the
   pull request's issue events and takes the run only when the latest `labeled` event for `review`
   is the Owner's. But the relay runs on every pull request event, so without more, `select` would
   start on each one and look.
4. **Option 3, with the relay naming its run for what it saw.** `run-name` is evaluated from the
   `pull_request` event, and `workflow_run` carries it as `display_title`: `#<number> <action>`,
   and the label's name after a label's action (`#12 labeled review`). Review's `select` takes only
   runs titled `… labeled review`, so other events skip it at no cost, and the pick step reads the
   number from the title. The title only points: a branch's copy of `pull-request-event.yml` is what
   runs on that branch's pull request, so whoever can push one can change it. The checks that
   decide come from GitHub and from main.

## Decision

Option 4. `review.yml` wakes on `workflow_run` for `[CI, Pull request event]` and no longer on
`pull_request_target`; `select` tells the two apart by the run's `path`. For the relay it requires
a successful `pull_request` run of `.github/workflows/pull-request-event.yml` from this repository,
titled `… labeled review`, whose `actor` and `triggering_actor` are the Owner. The pick step then
requires the title to be exactly `#<number> labeled review`, the pull request to be open on the
run's head branch and to carry the `review` label, and the latest `labeled` `review` event in its
issue events to be the Owner's. It reviews the pull request's current head, as the label did,
with the latest CI run that passed on it for screenshots. `test-conductor-wiring.sh` checks that
no workflow wakes on `pull_request_target`, that Review wakes on the relay, and that the relay's
run name and Review's checks stay in step.

## Consequences

- Labeling a same-repository pull request `review` starts a review again, and so does the factory
  status's "label the pull request review to rerun it" (remove the label first if it's on).
- `pull_request_target` no longer appears in `.github/workflows/`; Rework counts only Review runs
  started by `workflow_run`.
- The relay's runs are named `#<number> <action>` instead of the pull request's title.
- A review starts a few seconds later than it did, once the relay's run ends.
- A fork's pull request isn't reviewed on the label, as before: the head repository must be this one.
- The label works only on a pull request without a merge conflict, whose base branch has
  `pull-request-event.yml`: GitHub doesn't start `pull_request` workflows on a conflicting pull
  request, and runs the relay from the merge commit. On one that conflicts, the label does nothing
  and says nothing: resolve the conflict first, or start Review by `workflow_dispatch`.
- Every pull request event now starts a Review run whose `select` is skipped, so Review's list of
  runs fills with skipped ones. That's expected: Rework takes only runs that succeeded, and the
  Conductor reads only `workflow_dispatch` runs.
- Who added the label is checked by `.github/factory/review-label.sh`, from main, and pinned by
  `test-review-label.sh`, so the gate before a run that holds the Claude token is tested rather than
  inline in the workflow.
- Revisit if GitHub drops `display_title` or `triggering_actor` from the `workflow_run` payload, or
  limits `workflow_run` for runs of `pull_request` workflows.
