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

- **A node** has an id, a name, whether it's inherited, whether it's **available**, the Interview
  types that test it, its subskills, and the other id that means the same Skill, if there is one.
  Looking a Skill up by either id finds the same node.
- **An inherited Skill is available** while at least one Persona is based on an Archetype that has
  it and doesn't hide it. An archived Persona counts, since its Applications still use it. An
  inherited subskill is available when a Persona has its Skill that way and doesn't hide the
  subskill either. A retired one is never available.
- **A Skill of the user's is available** while it isn't archived, and a subskill of theirs only
  while the Skill it's under is available too.
- **Something unavailable is still in the tree,** so whatever names it can show its name. Newly
  naming it is refused with `SkillArchived`. A Prep task or a Round that names it already may keep
  it. This also applies to the user's own archived Skills on Prep tasks, which the API accepts
  today and only the picker leaves out.

**Matching.** The user says that one of their Skills stands for an inherited one:

- They're asked when they base a Persona on an Archetype and a name matches, and they can choose
  "Same as…" on their own Skill's page whatever it's called.
- At most one of the user's Skills stands for each inherited one. A Skill matches only a Skill, and
  a subskill only a subskill of the same Skill.
- While the inherited Skill is available, the tree has one node for the two: the inherited one,
  available even if the user's own is archived. While it isn't, the node is the user's own.
  Subskills the user added under either id are under that node.
- It can be undone at any time, which also undoes it for the subskills of the user's Skill. Nothing
  that names either id is rewritten, by matching or by undoing it.
- **Equal names under one parent** are matched, or the user renames theirs. Until then both are
  listed, and the Persona's page keeps asking. Creating or renaming a Skill to a name already
  available under the same parent is refused with `SkillNameTaken`.

**A Persona has whole Skills.** Its Skills are the ones it inherits and doesn't hide, and the user's
own top-level Skills added to it, each with its subskills. A Skill the Persona hides stays hidden
there even when the user's own Skill that stands for it was added.

**Hiding** is for Skills and subskills, not Exercises. What a Persona hides is kept when it stops
using the Archetype, so it's still hidden if it's based on it again.

**Algorithms has 143 of NeetCode's core 150.** The 7 that need a paid LeetCode account are left out.

## Consequences

- One function decides what's available, and other modules and the web app ask for its answer
  instead of deciding again.
- The files are small (tens of Skills, a few hundred Exercises), so the whole tree is worked out
  for each request, with nothing cached.
- A Persona can stop using an Archetype between the check and the save. The saved id then names
  something unavailable, which is already allowed, so no lock spans the two.
- Two Skills the user thinks of as different can't have the same name in one place.
- Revisit hiding Exercises if users ask for it once the Practice plan picks them.
