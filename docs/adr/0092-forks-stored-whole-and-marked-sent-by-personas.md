# 0092. Store each Fork whole in personas, record a sent Fork in the same column as a Version, and let personas mark it sent

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

A Fork (see `GLOSSARY.md`) is an Application's own copy of a Version of its Persona's resume or
cover letter, tailored for that company ([ADR-0042](0042-version-persona-documents.md)). Forks
live in the personas module, filed under an application id personas never resolves, and only the
applications module creates or deletes them ([ADR-0044](0044-links-between-modules.md), rule 4).
Phase 4 step 5c builds them, which leaves three questions those ADRs don't answer:

- **Where sending records a Fork.** Step 5b gave `applications` one column per kind,
  `sent_resume_id` and `sent_cover_letter_id`, holding the Version it was sent with, and named
  them for what was sent so a Fork could fit.
- **Who keeps a sent Fork from changing.** A Fork is edited while its Application is saved and
  must be read-only once a company has it. Personas can't see the Application's status, and no
  transaction spans two modules, so an edit racing a send could change a Fork after the
  Application recorded it.
- **How to store them.** A Persona has a few Versions over a job search, maybe a dozen over
  several. A user may tailor their resume, and especially their cover letter, for up to 1,000
  Applications: that's where the storage is.

The numbers: Documents are 5–30 KB of text (ADR-0042) and at most 50,000 characters. A typical
Application's two Forks are about 14 KB, so 1,000 Applications are about 14 MB, and the worst case
(both at the limit) about 100 MB. Postgres compresses every value over about 2 KB (TOAST), and
prose shrinks 2–3×: about 5–7 MB on disk for a heavy user, 35 MB at worst. Production's volume is
10 GB, with a nightly `pg_dump` kept 30 days ([ADR-0015](0015-backups.md)). A Fork is one row that
autosave overwrites, with no history of its edits.

## Options considered

Recording a sent Fork:

1. **One column per kind, holding a Version's id or a Fork's.** Personas resolves either; the
   contract keeps its shape, and the web app reads what an Application sent through one endpoint
   that says which it is. But the column's id only tells its type when it's looked up.
2. **Separate Fork columns** (`sent_resume_fork_id`, …), at most one of each pair set. Explicit,
   but four columns, a constraint across them and new contract fields.
3. **Freeze the Fork into a Version when sending.** One kind of id, but a company's copy joins the
   Persona's own history (v1, v2, …), which is no longer the Persona's.

Keeping a sent Fork read-only:

1. **Personas marks it sent.** Sending asks personas first: in one transaction, it marks the
   Application's Forks sent and freezes the draft for each kind without one, and answers the ids,
   which applications records second. Personas refuses an edit to a sent Fork. Going back to saved
   asks personas to unmark the Application's Forks first, and applications clears its record
   second, so each direction writes personas first.
2. **Applications checks the status before each edit**, and the race is accepted.

Storing Forks:

1. **The whole text in each row**, compressed by Postgres.
2. **A delta against the Fork's Version.** Saves most on resumes, much less on cover letters,
   which are mostly rewritten for each company; needs a diff library in the API, a patch applied on
   every read and recomputed on every autosave, and text that can't be read in SQL or in a restored
   backup, on the one path that must never lose what a company saw.
3. **The whole text, but none until the Fork is first edited** (it reads its Version's). Saves only
   on Forks never changed, for a branch on every read.

## Decision

A sent Fork's id goes in the same column as a sent Version's (option 1), and personas resolves
which it is. Personas marks an Application's Forks sent as part of sending and refuses edits to a
sent Fork (option 1). Each Fork stores its whole text, compressed by Postgres (option 1).

## Consequences

- The `Application` contract keeps `sentResumeId` and `sentCoverLetterId` as they are. What an
  Application sent, or will send, is read through `GET /api/applications/:id/documents`, which
  says for each kind whether it's a Fork, a Version, the Persona's draft or nothing; nothing
  outside personas reads those ids directly.
- ADR-0044 rule 4 holds: both directions write personas first and applications second, and
  retrying either finishes it.
  - A send that fails between them leaves Forks marked sent on an Application that's still saved:
    they can't be edited or discarded (`ForkSent`), and sending again (the step the user was taking)
    reuses them and records them. The lock is accepted: allowing a discard here would let a discard
    racing a send delete the Fork the send then records, losing what the company got
    (ADR-0042).
  - Going back to saved that fails between them leaves unmarked Forks on an Application that's
    still sent. Applications refuses edits to a sent Application's Forks (`ApplicationSent`), so
    they stay read-only, and going back to saved again unmarks nothing new and clears the record.
  - Unmarking last, after the record was cleared, would instead strand Forks marked sent on a saved
    Application, with no step left to retry (a saved Application can't go back to saved).
- A Persona change and a tailoring can race the same way: applications checks there are no Forks,
  then changes the Persona, while a tailoring checked the old Persona and personas creates its Fork.
  The race is accepted, and its leftover defined: a Fork whose Persona isn't the Application's is a
  **stray**. Applications passes the Application's Persona to every Fork lookup, and personas
  ignores strays (they're never edited, sent or listed); tailoring replaces a stray of that kind in
  its own transaction, and deleting the Application deletes strays with its other Forks.
- A Fork's storage is plain and inspectable, and a heavy user costs megabytes. Revisit with deltas
  when the Forks table passes 1 GB or the data volume passes half full: an in-place rewrite of one
  personas table behind the same contract.
