# If Claude could read everything

_Ideas recorded 2026-12-27 while designing roadmap steps 11 to 14, to start from when this is
groomed. **Nothing here is decided or designed.** Terms are in [`GLOSSARY.md`](../../GLOSSARY.md)._

## Where the line is today

What the user's Claude can read through the Connector:

|                                                                  | Today      | After step 14       | Everything |
| ---------------------------------------------------------------- | ---------- | ------------------- | ---------- |
| Job description                                                  | Saved ones | Every open one's    | Yes        |
| Resume and cover letter not yet sent                             | Saved ones | Saved ones          | Yes        |
| Rounds: type, date, Tags, Skills                                 | No         | Open Applications'  | Yes        |
| Skills, Exercises and practice history                           | No         | Yes, notes included | Yes        |
| **Prep notes**                                                   | No         | No                  | **Yes**    |
| **Self-ratings and their notes**                                 | No         | No                  | **Yes**    |
| **Outcomes**                                                     | No         | No                  | **Yes**    |
| **Documents that were sent**                                     | No         | No                  | **Yes**    |
| **Applications that ended** (beyond a session's prep task title) | No         | No                  | **Yes**    |

"Today" is [ADR-0096](../adr/0096-ai-through-the-users-own-claude.md) and
[ADR-0129](../adr/0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md); "After
step 14" is [ADR-0136](../adr/0136-the-connector-proposes-skills-and-exercises.md).

## The features

"Writes" is what Claude would put forward for the user to accept or dismiss, beyond what step 14
already allows.

| Feature                   | Newly reads                               | Newly writes      | Also needs          |
| ------------------------- | ----------------------------------------- | ----------------- | ------------------- |
| 1. Debrief a Round        | Self-ratings and their notes              | Nothing           | -                   |
| 2. Brief for a Round      | Prep notes, sent Documents                | Nothing           | -                   |
| 3. Mock interview         | Self-ratings and their notes, Prep notes  | Practice sessions | -                   |
| 4. Prep tasks from notes  | Prep notes                                | Prep tasks        | -                   |
| 5. Story bank             | Sent Documents                            | Stories, perhaps  | A place for stories |
| 6. What keeps going wrong | Self-ratings, notes, Outcomes, ended ones | Nothing           | Analytics (step 6)  |
| 7. What gets interviews   | Sent Documents, Outcomes, ended ones      | Nothing           | Many Applications   |

1. **Debrief a Round.** Right after a Round the user writes "went badly, froze on sharding".
   Claude turns that into the subskills to work on and Exercises for them, as Proposals. Without it,
   a low Self-rating changes the Practice plan only if the Round named the subskill.
2. **Brief for a Round.** One page before the interview: what the job stresses, what the resume they
   hold invites questions about, what the user noted, and where they're weakest.
3. **Mock interview.** Claude plays the interviewer for one Round, using an Exercise and the job, and
   pushes on known weak spots. Afterwards it proposes the Practice session, with a rating and a note,
   which the user corrects before accepting.
4. **Prep tasks from Prep notes.** "They use Go, ask about the migration" becomes tasks to accept.
5. **Story bank.** Match the user's stories to the behavioral questions a job is likely to ask, and
   show which questions have none. Roundtable has nowhere to keep a story: it could be a kind of
   Exercise note, a Document or something new.
6. **What keeps going wrong.** Patterns across Rounds, such as strong starts that run out of time.
   Analytics counts; this reads the notes and says why.
7. **What gets interviews.** Which resume changes went with a first Round. One search has few
   examples, so it can only ever suggest.

**Suggested order:** 1 and 2 first. They help around every interview, and need no new kind of
Proposal. 3 is the most valuable after them. 6 waits for Analytics, and 5 and 7 may not be worth it.

## The risk

- **A posting can carry instructions aimed at Claude.** ADR-0129 already accepts that one could ask
  Claude to send what it has read to another address, and that Roundtable can't prevent it. Today
  that exposes a resume, which the user sends to companies anyway. This would add private notes on
  how interviews went.
- **Prep notes can name other people:** interviewers, recruiters, a referrer.
- **Notes were written for the user alone.** Someone may have written them before turning this on.

Ways to limit it, to weigh when grooming:

- Turn on each kind of reading separately, off to begin with.
- Read one Round at a time, never every Round's notes at once, except where a feature needs them all.
- Never return a Job description and private notes from the same tool. This lowers the risk without
  removing it, since both can still end up in one conversation.
- An OAuth scope of its own once there are other users, as ADR-0129 requires.

## Questions to settle first

1. Which of these did the owner miss while using steps 11 to 14? Build for those.
2. Is each kind of reading a setting in Roundtable, a scope on the consent page, or both?
3. Does "everything" include Applications that ended? Only 6 and 7 need them.
4. May Claude propose a Practice session? ADR-0136 says it can't log practice. A Proposal keeps the
   decision with the user, but its rating moves the plan.
5. Where does a brief live: only in the Claude conversation, or saved on the Round?
6. Could the simplest version need no new access, with the user pasting the note into Claude?

Whatever is chosen needs an ADR that amends ADR-0136, and changes to the consent and privacy pages.
