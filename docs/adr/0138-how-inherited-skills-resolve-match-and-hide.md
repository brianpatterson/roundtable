# 0138. Resolve every Skill id through one tree, match Skills the user says are the same, and hide only Skills

- **Status:** Accepted
- **Date:** 2026-12-28
- **Amends:** [ADR-0134](0134-personas-inherit-from-archetypes.md) (when the user is asked whether
  two Skills are the same and what they can answer, what can be hidden, and which of NeetCode's
  problems are used)

## Context

ADR-0134 has a Persona inherit Skills from files, beside the user's own rows, and leaves open how
the two are read together. Planning roadmap step 11 settled that, and found three things to change:

- It asks whether two Skills are the same only when their names are equal. A user's "System design"
  would never match "Backend system design".
- It lets the user keep two Skills of one name in one place. Every picker would then show the same
  words twice.
- It says a Persona hides "things", which could mean Exercises too. That's one more list to store
  and a control on every row, for something Swap (step 13) mostly covers.

## Options considered

For reading Skills:

1. **Return the user's Skills and the files' separately,** and let each caller combine them. The
   rules for matching, hiding and archiving would be written once per caller.
2. **One tree, resolved by personas,** that every caller reads.

For two Skills with the same name:

1. **Keep both,** and remember that the user said they're different.
2. **The user matches them or renames theirs.** Nothing more to store.

## Decision

**One tree, resolved by personas.** It holds every Skill in the files and every Skill of the
user's, each once:

- **A node** has an id, a name, whether it's inherited, whether it's **available**, when the user
  archived it (null for an inherited one), the Interview types that test it, its subskills, and the
  other id that means the same Skill, if there is one. Looking a Skill up by either id finds the
  same node. Skills are in name order; under each, inherited subskills in the file's order, then the
  user's own by name.
- **An inherited Skill is available** while at least one Persona is based on an Archetype that has
  it and doesn't hide it. An archived Persona counts, since its Applications still use it. An
  inherited subskill is available when a Persona has its Skill that way and doesn't hide the
  subskill either. A retired one is never available.
- **A retired Archetype** can't be newly chosen. A Persona already based on it keeps it, and
  everything it holds that isn't itself retired.
- **A Skill of the user's is available** while it isn't archived, and a subskill of theirs only
  while the Skill it's under is available too.
- **Something unavailable is still in the tree,** so whatever names it can show its name. Newly
  naming it is refused with `SkillArchived`. A Prep task or a Round that names it already may keep
  it, and so may an Exercise. "Already" compares nodes, not ids, and is decided inside the
  transaction that holds the row. This also applies to the user's own archived Skills on Prep tasks,
  which the API accepts today and only the picker leaves out.
- **A saved id that nothing knows** is left out of the tree and the pages, and never an error. It
  can happen after a deploy that added to the files is rolled back, since the database keeps rows
  the new release saved. The row stays, so the item is back once the files have it again. A row that
  already holds such an id may keep it: responses still carry the id, a form sends it back though it
  can't show it, and the save accepts it. Naming it anywhere new is a `SkillNotFound` or an
  `ArchetypeNotFound`.

**Matching.** The user says that one of their Skills stands for an inherited one:

- They're asked when they base a Persona on an Archetype and a name matches, and they can choose
  "Same as…" on their own Skill's page whatever it's called.
- At most one of the user's Skills stands for each inherited one: a second is refused with
  `SkillAlreadyMatched`. A Skill matches only a Skill, and a subskill only a subskill of the same
  node: anything else is a `SkillNotFound`. The inherited one must be available, or it's
  `SkillArchived`. Matching a Skill that's already matched to another undoes the first match.
- While the inherited Skill is available, the tree has one node for the two: the inherited one, with
  its name, available even if the user's own is archived. While it isn't, the node is the user's
  own, with its own name and still the inherited one's Interview types. Either way, the subskills
  under both ids are under that node, and the inherited subskills are then unavailable with their
  Skill.
- A subskill the user adds to a matched node is stored under their own Skill, so undoing the match
  leaves it with them.
- It can be undone at any time, which also undoes the matches of the subskills stored under the
  user's Skill. Nothing that names either id is rewritten, by matching or by undoing it.
- **Equal names under one parent** are matched, or the user renames theirs. Until then both are
  listed, and the Persona's page keeps asking.
- **`SkillNameTaken`** refuses a new or changed name that one of the user's own already has under
  the same node, archived or not, or that an available inherited one has, unless it's the one this
  Skill stands for. It also refuses a match that would put two of the user's own subskills with one
  name under one node. Restoring a Skill is never refused for its name: the Persona's page asks
  instead.

**A Persona has whole Skills.** Its Skills are the ones it inherits and doesn't hide, and the user's
own top-level Skills added to it, each with all its available subskills except the ones this Persona
hides. A Skill the Persona inherits and hides stays hidden there even when the user's own Skill that
stands for it was added.

**Hiding** is for Skills and subskills, not Exercises. What a Persona hides is kept when it stops
using the Archetype, so it's still hidden if it's based on it again. Until then a kept hide does
nothing: it applies only while the Persona is based on an Archetype that holds the Skill. Hiding
something, or changing a Persona's Archetypes, is refused when it would make any of the user's own
subskills or Exercises unavailable, with their names, until it's sent again as confirmed. Archiving
a Skill or undoing a match never asks, since the user is acting on their own Skill and can reverse
it. The server decides this, so no client works out the rules a second time. An Exercise is
available while it's neither archived nor retired and at least one Skill it names is available.

**Algorithms has 143 of NeetCode's core 150.** The 7 that need a paid LeetCode account are left out.

## Consequences

- One function decides what's available, and other modules and the web app ask for its answer
  instead of deciding again.
- The files are small (tens of Skills, a few hundred Exercises), so the whole tree is worked out
  for each request, with nothing cached.
- A Persona can stop using an Archetype between the check and the save. The saved id then names
  something unavailable, which is already allowed, so no lock spans the two.
- Names and titles in the files are data, like a Skill the user typed: they're in English and in no
  message catalog ([ADR-0100](0100-ui-text-in-message-catalogs.md)).
- Two Skills the user thinks of as different can't have the same name in one place.
- Retiring a Skill or a subskill can make the user's own subskills and Exercises unavailable at a
  deploy, with no save to warn them. Settle how they keep them before the first one is retired.
- Revisit hiding Exercises if users ask for it once the Practice plan picks them.
