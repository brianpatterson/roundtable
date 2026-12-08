# 0122. Build a Ticket again when main's workflow changes refuse its push

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

The build of #590 wrote its tests, but GitHub refused the push. Main had changed
`.github/workflows/conductor.yml` since the build started. The factory's App has no `workflows`
permission, so it may not push a branch that would undo that change, and the implementer's
sandbox can't write `.github/` to merge main in. The implementer stopped with `needs-info`. The
Owner labeled it `ready` again by hand, and it then took a stale-`building` Hand-over before it
built. This happens whenever the Owner merges a factory fix during a build, and on 2026-12-07
they merged seven.

## Options considered

1. **Merge main in from a workflow step outside the sandbox, then push.** `merge-main.sh` already
   merges such a main after a build (ADR-0072), but only into a branch the agent pushed. It would
   also have to push the agent's unpublished branch and open its pull request: a second way to
   publish an agent's work, with its own guards to keep in step.
2. **Build it again from main.** The Conductor already starts a build again when one ends without
   a pull request, and hands the Ticket over after two (ADR-0075). Chosen.

## Decision

The implementer returns a new outcome, `requeue`, when GitHub refuses its push because of a
workflow file. The workflow trusts it, through `.github/factory/requeue.sh` (tested by
`test-requeue.sh`), only when `protected-changes.sh` shows that main really did
change a workflow (`.github/workflows/`, the only change that refuses the push) since the commit the build started from, and only on `main`, not a
Batch branch. Then it leaves `ready` and `building` on and says so on the Ticket, and the
Conductor builds it again from main's new tip. Otherwise, `requeue` is `needs-info`, as before.

## Consequences

- The Owner doesn't relabel a Ticket that only needed building again.
- The second build redoes the work. If main changes its workflows again during that build, the
  Ticket is handed over, as any second build that ended without a pull request is.
