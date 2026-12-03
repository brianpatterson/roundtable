# 0103. Set the Theme through identity's own endpoint, not Better Auth's `updateUser`

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

[ADR-0099](0099-theme-and-mode-are-separate-axes.md) stores the user's Theme in a column on the
user, owned by identity: null until they pick one (null means the default Theme), read with the
session so the app paints in it, and set from the account menu. The `users` table follows Better
Auth's shape ([ADR-0011](0011-authentication.md)), and Better Auth already offers a way to add
columns to its user and let the client change them.

The value is one of a few Themes. Whatever sets it decides what lands in an auth table, and the
browser tests will call the same path to put each test account in Corporate (UX rework step 5).

## Options considered

1. **A Better Auth additional field, set with `authClient.updateUser`.** No new endpoint or
   contract entry. But `updateUser` is Better Auth's endpoint, outside our contract and typed
   client, and the value's check is whatever Better Auth's field config allows, not our schemas.
2. **The column declared to Better Auth with `input: false`, set by identity's own endpoint.**
   Better Auth returns the Theme with the session but refuses it through `updateUser`.
   `PUT /api/me/theme` in a new identity group of the contract, behind `Authorization` (identity's
   one group today is public), takes a body
   decoded by Effect Schema (`{ theme: 'fantasy' | 'corporate' | null }`) and writes only the
   caller's own row.
3. **A preferences table of identity's own.** Room for more settings later, but a second read per
   session for one value, and nothing else needs it yet.

## Decision

Option 2. The Theme is a nullable `theme` column on `users`, declared to Better Auth as an
additional field it returns with the session and never accepts from `updateUser`. Only
`PUT /api/me/theme` sets it: in a new identity group of the contract behind `Authorization`, validated by the schema before the handler
runs, for the `CurrentUser` only, with a typed-client call and its `client.test.ts` case. Its
tests show a signed-out call is a 401, a value outside the literal is a 400, one user's change
leaves another user's Theme as it was (CLAUDE.md's cross-user rule), and Better Auth's own
`update-user` and sign-up, sent a `theme`, leave the column as it was: the field's `input: false`
is what keeps unchecked values out, and the web app's fallback to the default would hide its
loss. The body is a struct,
`{ theme: … }`, like every other endpoint's, so it can grow. The migration adds a nullable column,
which the previous release ignores.

The session's Theme reaches the web app through Better Auth's client, outside our typed client, and
the browser's cached copy can be stale or edited. The web app decodes both with Effect Schema
against the Themes the design system has, and treats anything else (a value from a later release,
`fantasy` before its tokens exist, garbage) as null, the default Theme. The endpoint accepts every
Theme the product defines, so step 5 needs no API change to offer Fantasy.

## Consequences

- The value is checked by our schemas like every other request body, and the endpoint is in the
  contract, the typed client and its tests.
- The browser tests' `signUp` and the account menu use one path.
- It is identity code and an identity table, so its ticket and migration go to the owner
  ([ADR-0074](0074-batch-merges.md), [ADR-0082](0082-batch-branches-through-the-conductor.md)).
- A second per-user setting would revisit option 3 rather than add another column and endpoint.
