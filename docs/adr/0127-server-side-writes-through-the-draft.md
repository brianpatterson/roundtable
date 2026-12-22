# 0127. Send a write the server makes from the saved text through the Draft

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

Personas' `draft.ts` holds every write of a Document's draft or a Fork: autosave, "save it now",
Reload, Copy to draft. Some writes are made by the server from the text the Draft saved: accepting
a Suggestion and Accept all ([ADR-0124](0124-decide-suggestions-on-the-server.md)), and soon an
Import (roadmap step 9, #760). Each one has to make the editor read-only, save what it holds, send
the write from the revision that save left, take the answer as the new saved text, and reload on
`DraftChanged`.

The Suggestions panel did all of that itself. It made the editor read-only through state its page
held and passed down as `DraftEditor`'s `readOnly`, read the revision from the cache entry the Draft
keeps current (which no interface promised), put the answer in the cache and then reloaded the
Draft with a second `GET`. The Import was planned to copy the same steps into the Document's page.
Two copies of one protocol could each get its order wrong, and only page tests checked them.

## Options considered

1. **Each page keeps its own copy.** No change to the Draft. Two copies (more with any later
   server-side write, such as one the Connector makes), each with an extra `GET` per write.
2. **One Draft operation, `write(send, saved)`.** The Draft marks itself `writing` (the editor reads
   that, as it reads `locked`), saves, calls `send` with its own saved revision, and takes the
   Document or Fork that `saved` picks out of the answer as its text, cache entry and revision.
   It reloads only on `DraftChanged`. It answers `written` (with the answer), `unsaved` (the save
   failed, and the Draft has said why) or `changed` (reloaded), and rejects with any other error.
3. **`saveNow` answers the revision, and pages keep the rest.** One less cache read, but the
   read-only state, the answer and `DraftChanged` would still be handled once per page.

## Decision

Option 2. A write the server makes from the saved text goes through `draft.write`. The Draft
refuses edits while it's `writing`, and `DraftEditor` is read-only then, so pages no longer pass
`readOnly`. A `ForkSent` or `ApplicationSent` answer locks the Draft as a save's would. Callers
invalidate their own query keys (Suggestions, Versions, the Application's documents) after it:
the Draft knows only the cache entry it saves. Copy to draft (`replace`) stays as it is: it writes
with no editor open.

## Consequences

- The protocol is tested once, in `draft.test.ts`, against the in-memory API and a test clock. The
  pages' tests check only what each page shows.
- A decision on a Suggestion costs a save (when an edit is pending) and the write, with no `GET`
  after it. This amends ADR-0124's consequence that the editor reloads its text after a decision:
  it takes the answered Fork instead.
- `Draft` is generic in what it saves (`Draft<Document>`, `Draft<Fork>`), since `saved` must
  return the Document or Fork its cache entry holds. Personas exports the type for the panel.
- A Dismiss changes no text, so it doesn't use `write`: it saves first, and the editor stays
  editable meanwhile.
