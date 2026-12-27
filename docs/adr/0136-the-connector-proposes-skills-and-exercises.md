# 0136. Let the user's Claude propose Skills, Exercises and a Round's Skills

- **Status:** Accepted
- **Date:** 2026-12-27
- **Amends:** [ADR-0096](0096-ai-through-the-users-own-claude.md) (what the Connector may read and
  write)

## Context

Archetypes ([ADR-0134](0134-personas-inherit-from-archetypes.md)) cover the few kinds of job we
write them for. Someone preparing for another profession starts with nothing, and even a frontend
engineer needs Exercises aimed at one company. The user's Claude already reads the Job descriptions
of their saved Applications through the Connector, at no cost to Roundtable, but may only make
Suggestions on a Fork, tailor one, and save a missing Job description
([ADR-0129](0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md)).

A Job description can carry instructions aimed at the model, so anything Claude writes after
reading one is untrusted, including a link.

## Options considered

1. **Claude adds them directly.** Fewest steps. An injected or careless call fills the library with
   entries the user has to find and remove, and the plan starts recommending them.
2. **Claude makes Proposals and the user decides.** One more step, the same as for Suggestions.
3. **Claude plans the practice too.** Two planners would disagree, and the rules of
   [ADR-0135](0135-agenda-as-a-schedule-from-a-practice-module.md) couldn't be relied on.

## Decision

Option 2.

- **Reads:** the user's Skills, Exercises and Practice sessions, with their ratings and notes; and,
  for each open Application, sent ones included, its Job description and its Rounds (Interview type,
  date, Tags and Skills). Never Prep notes, Self-ratings, Outcomes or the Documents that were sent.
  The tools that tailor still take only saved Applications. Practice sessions have a read tool of
  their own, which never returns a Job description, and no other tool returns their notes.
- **Writes:** only **Proposals**: a Skill, a subskill, an Exercise, or the Skills a Round tests.
  Each is accepted or dismissed by the user in Roundtable, and changes nothing before that. Its row
  is deleted either way, so decided ones never pile up; Claude can propose a dismissed one again.
  What's accepted is the user's own, never part of an Archetype. Accepting a Skill asks which
  Personas it's for, since the plan takes its Skills from Personas.
- **A Proposal names only Skills the user already has:** a Round's Skills, an Exercise's, or a
  subskill's parent. Each is resolved through personas for the `CurrentUser` when it's proposed, and
  refused if it can't be, so no module stores an id Claude made up or another user's. The Round is
  resolved the same way through applications, and another user's is a 404. For a Skill that's still
  a Proposal, the tool says to propose the rest once it's accepted.
- **Accepting checks again.** Every Skill a Proposal names is resolved the same way when it's
  accepted, and one archived, hidden on every Persona (ADR-0134) or no longer inherited since then
  refuses the Proposal, which can still be dismissed. A Round's Proposals go with the Round.
- **It can't** log practice, rate anything, change the plan, or edit or archive a Skill.
- **Each module keeps the Proposals for its own rows:** personas those for Skills, subskills and
  Exercises, applications those for a Round's Skills. The `connector` module still has no tables.
- **Limits:** 20 pending Proposals per user. The connector checks the total across both modules
  before it saves, and each module refuses more than 20 of its own. Proposing shares `suggest`'s
  hourly limit.
- **Links** are http(s) only, and a Proposal shows the link's full host before the user accepts it.
- The consent and privacy pages say what Claude can now read and propose, including that a Practice
  session keeps its prep task's title after the Application has ended or been deleted (ADR-0135). If
  there is any user but the owner by then, which the owner confirms before it deploys, this needs an
  OAuth scope of its own, as ADR-0129 requires.

## Consequences

- Any profession can get Skills, subskills and Exercises without us writing an Archetype for it.
- Practice notes reach the user's Claude. They're the user's own words about what went badly, so the
  consent page names them. ADR-0129 accepts that a posting could ask Claude to send what it has read
  somewhere else, which Roundtable can't prevent. That now reaches these notes and the dates and
  companies of open Rounds. A tool of their own lowers the risk without removing it, since notes and
  a Job description can still end up in one conversation.
- The limit is spread over two modules, so requests at once can pass 20, though never go above 40,
  since each module counts and inserts its own in one step that two requests can't interleave.
  That's harmless.
- "Suggestion" keeps meaning an edit to a Fork, and "Proposal" is the new word for these.
- Reading Prep notes, Self-ratings and sent Documents would allow more (a debrief, a brief before a
  Round). The ideas are in [research](../research/2026-12-claude-reads-everything.md), and
  need an ADR of their own.
