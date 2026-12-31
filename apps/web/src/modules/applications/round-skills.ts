import type { TFunction } from 'i18next';
import type { InterviewType, Persona, SkillNode } from '@roundtable/contract';
import { findSkill } from '../personas';
import { interviewTypeLabel } from './format';

// Which Skills a Round's picker lists first (GLOSSARY.md: Round, Skill), read from the Skill tree
// (ADR-0138) and the Application's Persona, both from personas' hooks. Each function that builds
// text takes applications' `t` last: its words are in `en.ts`.

/** The Persona's available Skills, by name: those an Interview type tests, and the rest. */
interface PersonaSkillsForType {
  readonly forType: readonly SkillNode[];
  readonly others: readonly SkillNode[];
}

/**
 * The Persona's available Skills (`allSkills`, by name), as nodes of the tree, split by whether
 * Interview type `type` tests them. The one rule for which of the Persona's Skills a type means:
 * the picker's first group and Add round's starting pick both read it.
 */
export function personaSkillsFor(
  persona: Persona,
  tree: readonly SkillNode[],
  type: InterviewType,
): PersonaSkillsForType {
  const nodes = persona.allSkills.flatMap(({ id }) => {
    const found = findSkill(tree, id);

    return found && found.subskill === null && found.skill.available ? [found.skill] : [];
  });

  return {
    forType: nodes.filter((node) => node.interviewTypes.includes(type)),
    others: nodes.filter((node) => !node.interviewTypes.includes(type)),
  };
}

/**
 * What Add round picks for `type`: the Persona's one available Skill that type tests, when it has
 * exactly one; otherwise nothing.
 */
export function startingSkillIds(
  persona: Persona | undefined,
  tree: readonly SkillNode[],
  type: InterviewType,
): readonly string[] {
  if (!persona) return [];

  const [only, ...more] = personaSkillsFor(persona, tree, type).forType;

  return only && more.length === 0 ? [only.id] : [];
}

/**
 * The Round's Skill picker's groups for `type`: the Persona's Skills that type tests, its others,
 * then every other Skill of the tree. With no Persona, or one with no available Skills, the whole
 * tree is one group with no heading. Each Skill is in one group only; the picker leaves out what
 * isn't available, and a group left empty.
 */
export function roundSkillGroups(
  persona: Persona | undefined,
  tree: readonly SkillNode[],
  type: InterviewType,
  t: TFunction<'applications'>,
): readonly { label: string | null; skills: readonly SkillNode[] }[] {
  const own = persona && personaSkillsFor(persona, tree, type);

  if (!persona || !own || own.forType.length + own.others.length === 0) {
    return [{ label: null, skills: tree }];
  }

  const ownIds = new Set([...own.forType, ...own.others].map((node) => node.id));

  return [
    {
      label: t('roundSkills.forType', {
        persona: persona.name,
        type: interviewTypeLabel(type, t),
      }),
      skills: own.forType,
    },
    { label: t('roundSkills.personaOthers', { persona: persona.name }), skills: own.others },
    { label: t('roundSkills.otherSkills'), skills: tree.filter((node) => !ownIds.has(node.id)) },
  ];
}
