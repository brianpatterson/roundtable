# 0109. Open, reset and close every dialog through shared/dialog

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

`FormDialog` and `Dialog` ([ADR-0024](0024-design-system.md)) render a popup, but each of the web
app's dialogs ran its own lifecycle around it: an open flag, a "subject stays set while it
closes" pair (`toDelete`/`confirming`, `toRename`/`renaming`), an open function that reset every
field and called `mutation.reset()` so the dialog opened empty with no error from the last try, and
a close function guarded by `if (!mutation.isPending)`. `FormDialog` refused Escape while pending;
`Dialog` didn't, so its callers repeated the guard. A field left out of a reset list leaked the
last try's text into the next opening, and nothing tested the rule once.

## Options considered

1. **A reset list kept by each caller, as before**. No new code; the bug class stays, and every
   dialog re-tests the rule.
2. **One hook that resets a list of fields it's handed**. Fewer lines, but a new field must still
   be registered, and a mutation's state is reset by hand.
3. **Remount the dialog's body on every opening**. The fields and the request live in a body
   component that `useDialog` mounts afresh each time it opens, so its first state is the opening
   state, with nothing to list. The design system gains only `Dialog`'s `pending` guard, and stays
   free of TanStack Query.

## Decision

Option 3. `shared/dialog/` exports `useDialog(render)`, returning `{ open, dialog }`: `open()` (or
`open(subject)`, the Round to delete or the Skill to rename) mounts a new body, keyed by the
opening, and the body keeps its subject until the next opening, so the title still names it while
the dialog fades. `useDialogMutation(dialog, options)` is the body's request: TanStack's
`useMutation`, which closes the dialog once the caller's `onSuccess` has finished (so an awaited
refresh is done first). A body whose success leaves it open (adding to the skill library, a sent
report) uses `useMutation` itself. `Dialog` takes `pending` as `FormDialog` does and refuses every
close Base UI starts while it's set.

The body reads queries through props from the hook's owner, not its own `useQuery`: a new
observer on every opening would ask the server again each time the dialog opens.

## Consequences

"Opens empty, no error from the last try" follows from the structure, and "never closes while
pending" from one prop, both tested once in `useDialog.test.tsx`; the per-dialog tests of them go.
A new dialog is a body component and a `useDialog` call. `render` must return an element of a
component defined outside the caller, or the body would remount on every render.
`DiscardForkDialog`, controlled by its pages' own open flag, still resets its request by hand; it
moves onto `useDialog` when those pages next change.
