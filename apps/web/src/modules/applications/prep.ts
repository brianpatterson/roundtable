import { useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { MAX_PREP_TASK_TITLE, type Persona, type Skill } from '@roundtable/contract';
import type { SelectGroup, SelectOption } from '../../design-system';
import { agendaQueryKey, roundsQueryKey } from './queries';

// What a Round's Prep (GLOSSARY.md) and each of its prep tasks share: the Skill picker's options,
// the title rule, and what to refresh after a change. Each function that builds text takes
// applications' `t` last: its words are in `en.ts`.

/** The Skill picker's value for a task that names no Skill: never a Skill's id, which is a UUID. */
// Stryker disable next-line StringLiteral: any string that isn't a UUID works, and "" isn't one either
export const NO_SKILL = 'none';

/** A Skill's name as a prep task shows it, marked when it's archived. */
export const skillLabel = (skill: Skill, t: TFunction<'applications'>) =>
  skill.archivedAt === null ? skill.name : t('prep.archived', { name: skill.name });

const skillOption = (skill: Skill, t: TFunction<'applications'>): SelectOption<string> => ({
  value: skill.id,
  label: skillLabel(skill, t),
});

/**
 * The Skill picker's options, for the add and the edit form alike: "No skill", then the active
 * top-level Skills (subskills aren't offered yet). `keep` is the Skill a task already names, which
 * stays selectable if archived or a subskill; null for a new task.
 *
 * When the Application's Persona has active Skills (archived or not, the Application still uses
 * it), they come first in a group named after it, in the Persona's order, and the rest follow in
 * "Other skills" by name (the order `useSkills()` gives them). Otherwise the Skills are one flat
 * list by name. Each Skill is listed once; the Select hides an empty "Other skills".
 */
export function skillGroups(
  skills: readonly Skill[],
  persona: Persona | undefined,
  keep: string | null,
  t: TFunction<'applications'>,
): readonly SelectGroup<string>[] {
  const none = { options: [{ value: NO_SKILL, label: t('prep.noSkill') }] };
  const optionOf = (skill: Skill) => skillOption(skill, t);

  const listed = skills.filter(
    (skill) => (skill.archivedAt === null && skill.parentId === null) || skill.id === keep,
  );

  const ownIds = new Set(persona?.skillIds);

  // Stryker disable next-line ArrayDeclaration: the fallback is used only without a Persona, which returns the flat list before `own` is read
  const own = (persona?.skillIds ?? []).flatMap((id) => listed.filter((skill) => skill.id === id));

  if (!persona || !own.some((skill) => skill.archivedAt === null)) {
    return [none, { options: listed.map(optionOf) }];
  }

  return [
    none,
    { label: persona.name, options: own.map(optionOf) },
    {
      label: t('prep.otherSkills'),
      options: listed.flatMap((skill) => (ownIds.has(skill.id) ? [] : [optionOf(skill)])),
    },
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
