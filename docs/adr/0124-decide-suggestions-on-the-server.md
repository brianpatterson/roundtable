# 0124. Decide Suggestions on the server, and keep one text-free record of each

- **Status:** Accepted, amended by [ADR-0127](0127-server-side-writes-through-the-draft.md) and [ADR-0129](0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md) (a `replaced` outcome)
- **Date:** 2026-12-11

## Context

Phase 4 step 8 brings Suggestions (see `GLOSSARY.md`): proposed edits to an Application's Fork,
made by the user's own Claude through the Connector, which the user accepts or dismisses in
Roundtable ([ADR-0096](0096-ai-through-the-users-own-claude.md)). Personas owns them, as it owns
Forks ([ADR-0092](0092-forks-stored-whole-and-marked-sent-by-personas.md)). ADR-0096 decides what
a Suggestion is and that a text-free record of each decision is kept for every user. Two
questions remain.

**Where accepting happens.** The Fork's page edits the Fork as a Document's draft is edited: the
editor autosaves the whole text against the Fork's `revision`, and a save from an older revision is
`DraftChanged` (ADR-0092). Accepting a Suggestion replaces its quoted passage in that same text, so
it races the editor.

**What the record holds, and when it's written.** ADR-0096's purpose for the record is to tell how
well the user's Claude follows the guidance: acceptance rates by kind and by new claim. A
Suggestion can also end without a decision: sending, discarding the Fork or deleting the
Application deletes it. A record written only on a decision can't tell a Suggestion the user
ignored from one never made.

The scale is small: at most 10 pending on a resume's Fork and 5 on a cover letter's, and
`suggest` limited to 30 calls an hour per user (roadmap step 8). Records outlive what deletes
Suggestions, so nothing else bounds them. Each is under 100 bytes; honest use, 1,000 Applications
with 15 Suggestions each, is 15,000 records, about 1.5 MB per user. A hostile client making and
dismissing as many as the rate limit allows writes about 7,200 a day.

## Options considered

Accepting:

1. **In the browser.** The panel splices the replacement into the editor's text, the editor saves
   it as any edit, then the panel marks the Suggestion accepted. No new write path for the Fork,
   but two writes that can part (a Fork changed and a Suggestion still pending, or the reverse),
   and the fit is checked only in the browser.
2. **On the server, against the Fork's revision.** `accept` names the Suggestion and the revision
   the editor last saved; personas checks the fit, replaces the passage, bumps the revision and
   deletes the Suggestion in one transaction, and answers the Fork. The editor saves what it holds
   first and takes the answered Fork as its text. A stale revision is `DraftChanged`, as a stale
   save is.

Recording:

1. **One row per decision**, written when the user accepts or dismisses. Deleted-unanswered
   Suggestions leave nothing.
2. **One row per Suggestion, written with it and closed with an outcome**: accepted, accepted
   through Accept all, dismissed, or expired (deleted unanswered). No foreign key, so it outlives
   the Suggestion, the Fork and the Application. It goes with the account.
3. **Two rows per Suggestion** (made, then decided). The same facts as option 2 in twice the rows,
   joined to be read.

## Decision

Accepting happens on the server, against the Fork's revision (option 2). Every Suggestion has one
record, written with it and given its outcome when it leaves (option 2), holding no text: its
kind, whether it was a new claim, whether it quoted the Job description, the lengths of its passage
and replacement, and when it was made and decided. A user keeps at most 20,000 decided records:
making Suggestions deletes the oldest past that, so no account can grow the decided records
without bound (pending ones are bounded by the caps on each Fork).

ADR-0096's eval records, which keep the owner's own Suggestions with their text, aren't built
with this: `EVAL_RECORDS_USER_ID` stays unread until they are, and they'll then be nullable text
columns on `suggestion_records`, filled only for that account.

Every write to a Fork's Suggestions or their records locks the Fork's row first, then the
Suggestions, then the records, so a Discard, a decision and a new Suggestion on the same Fork
queue rather than deadlock, and an expiry closes exactly the records of the Suggestions it
deleted. Several Forks are locked in
`DOCUMENT_KINDS` order. The one write that skips the Fork's lock is the cap's delete of a user's
oldest decided records, which no decision or expiry touches again; two such deletes for one user
on different Forks select the rows past the newest 20,000 `for update skip locked`, so the second
finds the first's rows locked and deletes nothing, rather than deadlock or delete inside the cap.

Whether a Suggestion fits (its passage occurs exactly once in the text) is one function in
`packages/contract`, `fitsOnce`, which the panel calls against the editor's live text and personas
calls before every replacement. Which Suggestions Accept all takes is one more beside it,
`planAcceptAll`, which replays them oldest first against the text the earlier ones leave: the
panel counts its button with it, and personas applies it to the Suggestions the panel showed,
named by id, so one made since is never accepted unseen. An acceptance that would make the Fork
longer than a Document may be is refused (`ForkTooLong`), and Accept all skips it.

## Consequences

- A Fork and its Suggestions never disagree: each acceptance is one transaction. Accept all is one
  transaction and one revision for however many it accepts.
- The Fork's page saves the editor before each decision and reloads its text after, so a
  decision costs a save and a round trip. The editor is read-only while a decision is in flight:
  reloading replaces what it holds, so anything typed meanwhile would be lost.
- The record answers "how many were accepted, dismissed or ignored, by kind and by new claim"
  without any user's text. ADR-0096's eval records (the owner's own account, with text) are built
  later, as nullable text columns on the same table; Suggestions decided before then keep no text.
- Every path that deletes Suggestions (sending, Discard, deleting the Application, replacing a
  stray Fork) must close their records as expired in the same transaction. A new path that
  deletes Forks must do the same.
- Records go with the account, and past 20,000 decided ones a user's oldest go first. At the
  planned limit of 30 `suggest` calls an hour (roadmap step 8), an account making and dismissing as
  many as it can reaches the cap in about three days and then stays there: about 3 MB per user at
  most. Statistics over a user's whole history lose what's past the cap; if that matters, a
  monthly roll-up of the oldest would replace deleting them.
