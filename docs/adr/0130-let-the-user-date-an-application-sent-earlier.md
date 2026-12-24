# 0130. Let the user date an Application they sent earlier

- **Status:** Accepted
- **Date:** 2026-12-24
- **Amends:** [ADR-0045](0045-saved-status-and-applied-date.md) (the applied date was "set by the
  server, never by a request")

## Context

ADR-0045 dates an Application when it leaves `saved`, from Postgres's clock, and left backdating as
"a small change on top of this if it turns out to matter". It now does: starting an Application
always saves it first (roadmap Phase 4 step 10), so one the user sent last week is recorded through
"I already applied", and today's date would be wrong.

## Options considered

1. **Keep the server's date only.** Every Application recorded after the fact has the wrong date.
2. **An optional date on the update that sends it.** The usual path sends none and keeps the server's
   clock; only "I already applied" sends one.
3. **A date editable at any time.** More to build and to explain, for corrections nobody has asked for.

## Decision

Option 2. `UpdateApplication` takes an optional `appliedAt`, an instant from 2000-01-01 on, allowed
only beside a `status` other than `saved` (otherwise a 400). It's used only when the update moves the
Application out of `saved`, and ignored when it was already sent. The server stores the earlier of it
and its own clock, so no applied date is in the future. Everything else in ADR-0045 stands.

## Consequences

- An applied date can be the user's word rather than when Roundtable heard, which is what they'd
  want analytics to use.
- To correct a date, the user moves the Application back to saved and applies again.
- A Fork's `sentAt` and the Versions frozen still date from the send itself, not the applied date.
