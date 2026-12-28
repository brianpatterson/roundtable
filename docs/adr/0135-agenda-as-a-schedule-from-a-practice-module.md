# 0135. Make the Agenda a day-by-day schedule, planned by rules in a new practice module

- **Status:** Accepted
- **Date:** 2026-12-27
- **Amends:** [ADR-0070](0070-agenda-home-page-one-endpoint.md) (what the Agenda shows, and which
  module serves it) and [ADR-0044](0044-links-between-modules.md) (a module above applications, and
  an exception to rule 3)

## Context

The owner built Roundtable because they can't tell how to spread their preparation: algorithms
crowds out behavioral and system design. The Agenda lists upcoming Rounds and leaves the user to
work out what to practice.

A plan needs a history of practice. The only trace today is a prep task's `completed_at`, which
belongs to a Round and is deleted with its Application.

Three things need deciding: how the plan chooses, what a session counts for, and which module owns
it. Dependencies run applications → personas → identity
([ADR-0044](0044-links-between-modules.md)), and a plan reads both Rounds and Skills.

## Options considered

For choosing Skills:

1. **A weighted score** of urgency, neglect and past ratings. Flexible, and nobody can say why it
   picked something, or test that it's right.
2. **A few ordered rules.** Each pick has a reason that can be shown, and each rule a test.
3. **Ask the user's Claude.** Needs a conversation every day, and gives different answers to the
   same question.

For what a session counts for, given that nearly every system design Exercise touches caching,
databases and scaling:

1. **Every subskill the Exercise covers.** Two or three sessions make everything look practiced.
2. **One focus, and what the user says they also worked on.** Coverage is slower, and "due" keeps
   its meaning.
3. **Schedule Exercises rather than subskills.** The user gets better at one Exercise, not at the
   subskill, and system design works differently from algorithms.
4. **A rating for every subskill, every time.** The most accurate, and too much work to keep doing.

For the module: inside applications, inside personas, or a new one above both.

## Decision

Option 2 for both, in **a new `practice` module above applications**: practice → applications →
personas → identity.

- **practice owns** Practice sessions, the plan and its settings, and the Agenda's endpoint.
  applications keeps Rounds and prep tasks, and personas the Skills, Archetypes and Exercises.
  Neither knows about practice. The Connector sits above it. On the web, practice is a module too
  and takes over the Agenda's page: applications never imports it, and the shell hands the
  Application's page practice's way to tick and rate a prep task. The Agenda's query key stays under
  applications' key, which applications exports (an exception to each module owning its own query
  keys), so a change to a Round, its Self-rating included, still refreshes the Agenda. practice
  refreshes it by the same key after its own writes. Ticking or unticking a prep task also refreshes
  the list it's shown in, by the keys applications exports for a Round's tasks and for those outside
  a Round, so the Application's page shows it. personas can't refresh
  the Agenda, being below both, so its page always reads again when it opens, which covers changes
  made on personas' pages.
- **The Agenda stays the home page** and becomes a schedule: the next Round and the days left, then
  one day at a time, today first and up to 14 ahead, each with its Rounds and its plan. Rounds after
  the last of those days are listed below it by date, then those not scheduled yet, so no upcoming
  Round drops off. The day is still the user's, by time zone.
- **Today's plan is stored** when it's first opened, so it holds still. There's one per user and
  day, kept by a unique constraint: opening it inserts the plan unless one exists, then reads what's
  stored, so two tabs get the same plan. Later days are worked out each time they're read, except
  the places held by More tomorrow. A plan names a prep task by plain id and reads its title and
  whether it's done from applications each time. Prep tasks are deleted, not archived (an exception
  to ADR-0044 rule 3), so an item whose task is gone, whose Round's day has passed, or whose
  Application has ended, is dropped when the plan is read.
- **The rules that choose** are in `docs/roadmap.md`, step 13. They are plain functions of the
  Rounds, the sessions and the day, with no AI.
- **Interview day** means a day with a scheduled Round other than a recruiter screen. It has no
  plan unless the user asks.
- **Sessions outlive Applications.** A session refers to its Skill and Exercise by plain id, and
  keeps the title of the prep task it came from.
- **Ticking a prep task that names a Skill goes through practice**, which writes to two modules. It
  saves the session first, at most one per prep task, then asks applications to tick the task. A
  failure in between leaves a session and an unticked task, and ticking again finishes it (ADR-0044
  rule 4). A task whose Skill has since been archived or hidden still ticks and logs its session:
  the task already named that Skill, so it isn't newly named (ADR-0134). Unticking deletes the
  session first too, so a failure leaves a ticked task to untick again. Ticking a task that already
  has a session updates its ratings rather than adding one. Only the session made by ticking counts
  here: More tomorrow on a prep task logs an ordinary session for that day and leaves the task
  unticked, and the item counts as finished for that day, so it doesn't carry over beside the place
  it holds. applications' own endpoint then refuses to tick or untick a task that names a Skill,
  before or after the change, and to change the Skill of a ticked task: untick it first. It exports
  what practice calls to tick and untick.

## Consequences

- Every item can say why it's there ("System design at Acme in 4 days; caching not practiced
  yet").
- The Outcome of a Round never changes the plan. Practice for a Skill eases off because no Round
  that tests it is near, not because the app concluded the user passed.
- A Round that names no Skill doesn't affect which Skills are picked, though its day still has no
  plan and its prep tasks still count. So the quality of the plan depends on Rounds naming them.
- At a few sessions a week, a Skill with many subskills takes weeks to cover once.
- The rules and intervals are guesses until they've been used. They're in one place so they can
  change, and changing them needs no migration.
- Revisit the rules if the user regularly swaps or skips what's planned.
