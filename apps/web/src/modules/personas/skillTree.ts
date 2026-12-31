import { useTranslation } from 'react-i18next';
import type { SkillNode, SubskillNode } from '@roundtable/contract';

// Reading the Skill tree (ADR-0138) the one way every module does: what an id means in it, and
// the words for what it found. The tree itself comes from `useSkillTree()`.

/** What an id means in the Skill tree: a whole Skill (`subskill` null), or one of its subskills. */
export interface FoundSkill {
  readonly skill: SkillNode;
  readonly subskill: SubskillNode | null;
}

/** Whether `node` has `id` as either of its ids, ignoring case as Postgres compares uuids. */
const hasId = (node: SubskillNode, id: string) =>
  node.id.toLowerCase() === id || node.otherId?.toLowerCase() === id;

/**
 * The node `id` means in `tree`, by either of its ids: a top-level Skill, or a subskill with the
 * Skill it's under. Undefined when nothing in the tree has that id (a malformed one, another
 * user's, or one the files no longer have).
 */
export function findSkill(tree: readonly SkillNode[], id: string): FoundSkill | undefined {
  const key = id.toLowerCase();

  for (const skill of tree) {
    if (hasId(skill, key)) return { skill, subskill: null };

    const subskill = skill.subskills.find((each) => hasId(each, key));

    if (subskill) return { skill, subskill };
  }

  return undefined;
}

/**
 * Words for what `findSkill` found: "Algorithms" for a Skill and "Algorithms: Graphs" for a
 * subskill, with " (archived)" after one the user archived and " (not available)" after any other
 * unavailable one (ADR-0138's availability, which the tree already worked out).
 */
export function useSkillLabel() {
  const { t } = useTranslation('personas');

  return ({ skill, subskill }: FoundSkill) => {
    const node = subskill ?? skill;

    const name =
      subskill === null
        ? t('skillLabel.skill', { name: skill.name })
        : t('skillLabel.subskill', { skill: skill.name, subskill: subskill.name });

    if (node.archivedAt !== null) return t('skillLabel.archived', { name });

    return node.available ? name : t('skillLabel.unavailable', { name });
  };
}
