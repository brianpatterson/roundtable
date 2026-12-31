import { useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { MAX_PREP_TASK_TITLE, type Persona, type SkillNode } from '@roundtable/contract';
import type { SelectGroup, SelectOption } from '../../design-system';
import { findSkill, type FoundSkill } from '../personas';
import { agendaQueryKey, roundsQueryKey } from './queries';

// What a Round's Prep (GLOSSARY.md) and each of its prep tasks share: the Skill picker's options,
// the title rule, and what to refresh after a change. Each function that builds text takes
// applications' `t` last: its words are in `en.ts`.

/** The Skill picker's value for a task that names no Skill: never a Skill's id, which is a UUID. */
// Stryker disable next-line StringLiteral: any string that isn't a UUID works, and "" isn't one either
export const NO_SKILL = 'none';

/** The node `found` names: the subskill, or the whole Skill. */
const nodeOf = (found: FoundSkill) => found.subskill ?? found.skill;

/** Every available Skill of the tree, each followed by its available subskills, in the tree's order. */
const availableIn = (tree: readonly SkillNode[]): FoundSkill[] =>
  tree.flatMap((skill) =>
    skill.available
      ? [
          { skill, subskill: null },
          ...skill.subskills.flatMap((subskill) =>
            subskill.available ? [{ skill, subskill }] : [],
          ),
        ]
      : [],
  );

/**
 * The Persona's available Skills (`allSkills`, by name), each followed by the subskills in its
 * `subskillIds` that are available.
 */
const personaEntries = (persona: Persona, tree: readonly SkillNode[]): FoundSkill[] =>
  persona.allSkills.flatMap(({ id, subskillIds }) => {
    const found = findSkill(tree, id);

    if (!found || found.subskill !== null || !found.skill.available) return [];

    const subskills = subskillIds.flatMap((subskillId) => {
      const sub = findSkill(tree, subskillId);

      return sub?.subskill && sub.skill.id === found.skill.id && sub.subskill.available
        ? [sub]
        : [];
    });

    return [found, ...subskills];
  });

/**
 * The Skill picker's options, for the add and the edit form alike, from the Skill tree (ADR-0138),
 * undefined while it loads or when it failed: "No skill", then the Persona's available Skills under
 * its name, each followed by its subskills, then every other available Skill and subskill under
 * "Other skills". With no Persona, or one with no available Skills, they're one list. `label` names
 * a node as personas does (`useSkillLabel`): "Algorithms: Graphs" for a subskill.
 *
 * `keep` is the id a task already names (null for a new task), which stays its option's value so
 * saving sends it back as it was. One that isn't available is listed too, marked, in a last group
 * with no heading; one the tree doesn't have, or any while there's no tree, is "Unknown skill".
 */
export function skillGroups(
  tree: readonly SkillNode[] | undefined,
  persona: Persona | undefined,
  keep: string | null,
  label: (found: FoundSkill) => string,
  t: TFunction<'applications'>,
): readonly SelectGroup<string>[] {
  const none = { options: [{ value: NO_SKILL, label: t('prep.noSkill') }] };
  const kept = keep === null || tree === undefined ? undefined : findSkill(tree, keep);
  const keptNode = kept && nodeOf(kept);

  const optionOf = (found: FoundSkill): SelectOption<string> => {
    const node = nodeOf(found);

    return { value: keep !== null && node === keptNode ? keep : node.id, label: label(found) };
  };

  const last =
    keep === null
      ? []
      : kept === undefined
        ? [{ options: [{ value: keep, label: t('prep.unknownSkill') }] }]
        : nodeOf(kept).available
          ? []
          : [{ options: [optionOf(kept)] }];

  if (tree === undefined) return [none, ...last];

  const available = availableIn(tree);
  const own = persona ? personaEntries(persona, tree) : [];

  if (!persona || own.length === 0) return [none, { options: available.map(optionOf) }, ...last];

  const ownIds = new Set(own.map((found) => nodeOf(found).id));

  return [
    none,
    { label: persona.name, options: own.map(optionOf) },
    {
      label: t('prep.otherSkills'),
      options: available.filter((found) => !ownIds.has(nodeOf(found).id)).map(optionOf),
    },
    ...last,
  ];
}

/** What the API is sent for a picked option: a Skill's id, or null for "No skill". */
export const skillIdOf = (choice: string) => (choice === NO_SKILL ? null : choice);

/** Why a task's title can't be sent, in plain words: blank or too long. */
export function titleProblem(value: string, t: TFunction<'applications'>) {
  const length = value.trim().length;

  if (length === 0) return t('prep.enterTask');

  return length > MAX_PREP_TASK_TITLE ? t('prep.tooLong', { max: MAX_PREP_TASK_TITLE }) : undefined;
}

/**
 * Refreshes what a change to a Round's Prep shows in: the application's Rounds, and the Agenda,
 * which carries each Round's prep tasks.
 */
export function useRefreshPrep(applicationId: string) {
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: roundsQueryKey(applicationId) }),
      queryClient.invalidateQueries({ queryKey: agendaQueryKey }),
    ]);
}
