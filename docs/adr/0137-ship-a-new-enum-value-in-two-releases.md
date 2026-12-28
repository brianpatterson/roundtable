# 0137. Ship a new enum value in two releases: read it first, offer it second

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

Roadmap step 11 adds two Interview types, `algorithms` and `low_level_design`. The contract is a
closed list, and Effect Schema checks it in both directions: a server that doesn't know a value
can't encode a Round that has it, and a browser tab that doesn't know it can't decode one. The
failure takes the whole list it's in, so one such Round breaks its Application's Rounds and the
Agenda.

A failed deploy rolls back the code and not the database
([ADR-0014](0014-push-based-deploys.md)), and a tab opened before a deploy keeps running the old
code. Adding the enum value to Postgres is safe for the previous release. A row that uses it isn't.
A Batch deploys as one release ([ADR-0074](0074-batch-merges.md)), so it can't solve this inside
itself.

## Options considered

1. **Add it in one release.** A rollback in the first minutes after the deploy, or an open tab,
   meets a value it can't read.
2. **Read an unknown value as `other`.** Nothing breaks, but the app shows something untrue, and
   saving a form that shows it would overwrite the real value.
3. **Two releases.** The first can read the value and never writes it; the second writes it.

## Decision

Option 3, for any value added to a closed list that the app stores and an older release reads back.

- **First release:** the value joins the Postgres enum, the contract's list, the response schemas
  and every catalog that labels it. Request schemas take a shorter list of the values that can be
  saved, so saving the new one is a 400, and the pickers don't show it.
- **Second release:** the shorter list goes, so the value can be saved and picked. It ships only
  once the first is deployed and healthy.

For Interview types the shorter list is `OFFERED_INTERVIEW_TYPES`, beside `INTERVIEW_TYPES` in
`packages/contract/src/interview-types.ts`, a file of its own because both the contract's
applications and personas files need the list.

## Consequences

- A new value costs two tickets, and the first can't be in the same Batch as the second.
- A tab left open since before the first release still breaks once the second is live. Reloading
  fixes it.
- Rolling back by hand past the first release breaks, as it does past any applied post-deploy
  migration ([ADR-0073](0073-post-deploy-migrations.md)). Fix forward.
