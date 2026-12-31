import type { Persona, Skill, SkillNode, SubskillNode } from '@roundtable/contract';
import { findSkill } from './skillTree';

/**
 * One name left to settle on a Persona's page (ADR-0138's Matching): one of the user's own Skills,
 * or subskills, that has the name of one the Persona inherits and doesn't hide, neither matched to
 * anything. The user says they're the same, or renames theirs.
 */
export interface NameToSettle {
  /** The user's own Skill or subskill: its id and name. */
  readonly mine: { readonly id: string; readonly name: string };
  /** The inherited one with the same name: its id and name. */
  readonly inherited: { readonly id: string; readonly name: string };
  /** The node a subskill pair is under, or null for two top-level Skills. */
  readonly under: SkillNode | null;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const unmatched = (node: SubskillNode) => node.otherId === null;

/**
 * The names left to settle on `persona`, from the Skill tree and the user's own Skills
 * (`useSkills()`): first each of the user's active, unmatched top-level Skills with the name of an
 * unmatched Skill the Persona inherits, ignoring case; then, under each Skill the Persona inherits,
 * each of the user's active, unmatched subskills with the name of an unmatched inherited subskill
 * the Persona has there. The Persona's `allSkills` leave out what it hides, so a hidden one never
 * asks. The one place this is worked out: the dialog that asks and the page's notice both read it.
 */
export function namesToSettle(
  tree: readonly SkillNode[],
  skills: readonly Skill[],
  persona: Persona,
): NameToSettle[] {
  const inherited = persona.allSkills
    .filter((each) => each.inherited)
    .flatMap((each) => {
      const found = findSkill(tree, each.id);

      return found?.subskill === null ? [{ node: found.skill, subskillIds: each.subskillIds }] : [];
    });

  const mine = skills.filter(
    (skill) => skill.parentId === null && skill.archivedAt === null && skill.standsFor === null,
  );

  const topLevel = inherited.flatMap(({ node }) =>
    mine.flatMap((skill) =>
      unmatched(node) && sameName(skill.name, node.name)
        ? [
            {
              mine: { id: skill.id, name: skill.name },
              inherited: { id: node.id, name: node.name },
              under: null,
            },
          ]
        : [],
    ),
  );

  const subskills = inherited.flatMap(({ node, subskillIds }) => {
    const has = new Set(subskillIds.map((id) => id.toLowerCase()));

    const theirs = node.subskills.filter(
      (sub) => sub.inherited && unmatched(sub) && has.has(sub.id.toLowerCase()),
    );

    const own = node.subskills.filter(
      (sub) => !sub.inherited && sub.archivedAt === null && unmatched(sub),
    );

    return theirs.flatMap((sub) =>
      own.flatMap((each) =>
        sameName(each.name, sub.name)
          ? [
              {
                mine: { id: each.id, name: each.name },
                inherited: { id: sub.id, name: sub.name },
                under: node,
              },
            ]
          : [],
      ),
    );
  });

  return [...topLevel, ...subskills];
}
