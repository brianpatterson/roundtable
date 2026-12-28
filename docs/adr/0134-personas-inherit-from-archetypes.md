# 0134. Let a Persona inherit its Skills and Exercises from Archetypes kept in the repository

- **Status:** Accepted, amended by [ADR-0138](0138-how-inherited-skills-resolve-match-and-hide.md)
- **Date:** 2026-12-27

## Context

The Practice plan (roadmap step 13) recommends what to practice, so it needs to know which Skills
a user should have and what they break down into. Today a Skill is a name the user typed, in a flat
library that starts empty (`GLOSSARY.md`). A frontend and a backend engineer need different
subskills for interviews of the same type, other professions need different Skills altogether, and a
user can't list what they don't yet know they should study.

Exercises raise a second question. The owner learns on NeetCode, GreatFrontEnd and Hello Interview,
whose question banks would fill the list. Search summaries of their terms of service, not the pages
themselves, say that they restrict scraping or copying. NeetCode's public GitHub repository is MIT
licensed and lists 450 problems with a topic, a difficulty and a LeetCode link, 150 of them marked
as its core list. The [System Design Primer](https://github.com/donnemartin/system-design-primer) is
licensed CC BY 4.0: it has an index of backend system design topics, 8 system design and 6
object-oriented design questions with solutions, and 23 more system design questions with outside
links.

Five more repositories cover what the Primer doesn't:

- [Grokking System Design](https://github.com/design-gurus/grokking-system-design) (CC BY 4.0): 30
  pattern pages and 59 walkthroughs, each listed with its key patterns or idea, 8 of them on AI
  systems. It covers what the Primer lacks (WebSockets, geospatial search, idempotency). Started
  in June 2026, by a company that sells courses. Its notice keeps its names and logos out of the
  license.
- [Frontend System Design
  Interview](https://github.com/design-gurus/frontend-system-design-interview) (CC BY 4.0): 10
  concepts, 8 walkthroughs, each listed with its main topics and linked to two of the concepts, and
  a bank of 40 questions.
- [Amazon Leadership Principles](https://github.com/design-gurus/amazon-leadership-principles) (CC
  BY 4.0, the same company, from November 2026): a page for each of the 16 principles, with
  questions and what separates a weak answer from a strong one, and guides to building a set of
  stories.
- [Frontend interview questions](https://github.com/sumitsingh4411/frontend-interview-questions)
  (MIT): component exercises, 7 of them worked through. Started in July 2026, and it promotes a
  practice site, UIRound, throughout.
- [Awesome Low Level Design](https://github.com/ashishps1/awesome-low-level-design) (GPL-3.0): 33
  design problems, each with its own page.

## Options considered

For where Skills come from:

1. **The user types them all.** Works for every profession, and leaves the hard part to the user.
2. **Starter sets copied into the library.** Simple: every Skill stays the user's own row. A
   correction or a new Exercise never reaches anyone who already copied the set.
3. **Archetypes a Persona is linked to and inherits from.** Improvements reach everyone, and two
   Archetypes that share Algorithms share its practice history. Skills then come from two places,
   Roundtable and the user, where today every Skill is a user's row.

For where Archetypes are kept: files in the repository, or tables with a screen to edit them.

For what an Exercise holds: the question's text, or a title and a link.

## Decision

**Option 3, with Archetypes as files in the `personas` module.**

- A Persona is based on any number of Archetypes. Its Skills are theirs, plus the ones the user
  adds, minus the ones they hide. Basing it on two is how a full-stack Persona is made.
- What's inherited can't be edited, so there is never a question of whose version wins. The user can
  add their own subskills and Exercises under an inherited Skill.
- **Hiding is per Persona.** Something hidden on every Persona that would inherit it, or no longer
  inherited by any, is treated like something archived: whatever already names its id still reads,
  but nothing new can name it (a Round, an accepted Proposal, a session other than one from ticking
  a prep task that already does), and the plan doesn't pick it. The user's own subskills under it go
  with it, and so do their Exercises that name nothing else. Nothing is deleted: inheriting or
  showing it again brings them back, and the Persona's page says so, naming them, before the user
  hides the Skill or stops using the Archetype.
- Every Archetype, Skill, subskill and Exercise in the files has a permanent UUID, the kind of id a
  prep task's `skill_id` already holds. They're in no table, so a column that can name one (a
  subskill's parent, an Exercise's Skills, what a Persona hides or an inherited Skill one of the
  user's stands for) can't be a foreign key, even inside personas: the code checks the id against
  the files and the user's own rows before storing it. A rename keeps the id. One that's dropped is
  marked retired and stays in the file: it's no longer recommended, and history that names it still
  reads.
- A Skill is one level deep at most: a subskill has no subskills. Names are unique within a parent.
- When a Persona is based on an Archetype and the user already has a Skill of the same name, they
  say whether it's the same one. If it is, personas records on the user's Skill which inherited
  Skill it stands for, and resolves either id to the inherited Skill's. Once no Persona inherits it
  any more, or every one hides it, either id resolves to the user's own Skill instead, so that Skill
  can still be named and planned, with its whole history. Nothing in another module is rewritten.
  When an Archetype later adds a name the user already has under the same parent, both are kept and
  the Persona's page asks the same question.
- An Exercise is a title, an optional http(s) link, the Skills it's best for (one to three subskills
  in our lists) and the user's note. **The question's text is never stored by us.** A behavioral
  question is one line long, so there the title is the question.
- A top-level Skill in the files lists the Interview types that test it, or none. A user's own Skill
  has none, unless it stands for an inherited one.
- The user's own subskills and Exercises are archived, never deleted, since Practice sessions, plans
  and Rounds name them (ADR-0044 rule 3).
- Algorithms gets NeetCode's core 150 from its repository, with its MIT notice kept beside the file.
  Backend system design draws its topics and questions from Grokking System Design, and Frontend
  system design from the Frontend System Design Interview repository, linking to their walkthroughs,
  with the credit, license link and note of our changes that CC BY asks for, shown in the app as
  well as beside the file. The design-gurus notices give the credit to use, which names the
  repository; their names appear nowhere else. Component design draws on the MIT list, with its
  notice kept.
- Behavioral takes its questions from Amazon Leadership Principles on the same CC BY terms. Its
  subskills are named for what any company asks about ("disagreement", "ownership", "failure"),
  grouping the 16 principles, since most Rounds aren't at Amazon.
- Low-level design uses the Primer's object-oriented questions, on the same CC BY terms. For the
  rest we write our own titles and **only link** to Awesome Low Level Design's pages: nothing is
  copied from it, so its GPL terms don't reach our files.
- Which subskills an Exercise is best for is our own judgment, starting from the key patterns
  Grokking System Design, and the topics Frontend System Design Interview, list for each
  walkthrough. The Primer isn't the main source because its solutions each link to nearly every
  topic. Every other list is written by us. No site is scraped. Each repository's license file was
  read on 2026-12-27; only the three websites' terms were seen as search summaries.

## Consequences

- A profession we have no Archetype for starts blank, and is filled by the user or by their Claude's
  Proposals ([ADR-0136](0136-the-connector-proposes-skills-and-exercises.md)).
- Changing an Archetype is a pull request, reviewed and deployed like code. We maintain the lists.
- Code that resolves a Skill id has to look in the user's library and in the files. Only
  `personas/index.ts` does it, so other modules still ask one question: is this Skill the user's to
  use?
- Links can die, or lead to a page the user must pay for. The title is usually enough to find it.
- Revisit files if someone other than a developer has to maintain Archetypes.
