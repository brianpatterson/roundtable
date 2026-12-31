import { useTranslation } from 'react-i18next';
import { MAX_ROUND_SKILLS, type InterviewType, type Persona } from '@roundtable/contract';
import { Alert, Link } from '../../design-system';
import { findSkill, SkillPicker, usePersonas, useSkillLabel, useSkillTree } from '../personas';
import { useErrorText } from '../../shared/i18n';
import { roundSkillGroups } from './round-skills';
import styles from './Rounds.module.css';

/**
 * What a Round's Skill picker reads: the Skill tree and the Application's Persona (`personaId`),
 * found among `usePersonas()` so a Skill ticked on its page counts at once. `ready` once both have
 * loaded; `persona` is undefined without one, or until then.
 */
export function useRoundSkillSources(personaId: string | null) {
  const tree = useSkillTree();
  const personas = usePersonas();
  const persona: Persona | undefined = personas.data?.find((p) => p.id === personaId);

  return {
    tree: tree.data,
    persona,
    ready: tree.data !== undefined && personas.data !== undefined,
    error: tree.error ?? personas.error,
  };
}

/**
 * The Skills a Round tests, in Add round and Edit round: personas' `SkillPicker`, grouped for the
 * Interview type `type`, up to `MAX_ROUND_SKILLS`. While the tree or the Personas load, or when
 * either failed, a message is in its place and the rest of the form still works.
 */
export function RoundSkillsField({
  personaId,
  type,
  value,
  onChange,
  disabled,
}: {
  readonly personaId: string | null;
  readonly type: InterviewType;
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const { tree, persona, ready, error } = useRoundSkillSources(personaId);

  if (error) {
    return <Alert tone="error">{t('roundSkills.loadFailed', { error: errorText(error) })}</Alert>;
  }

  if (!ready || !tree) return <p>{t('roundSkills.loading')}</p>;

  return (
    <SkillPicker
      label={t('roundSkills.label')}
      groups={roundSkillGroups(persona, tree, type, t)}
      value={value}
      onChange={onChange}
      max={MAX_ROUND_SKILLS}
      fullNote={t('roundSkills.full', { count: MAX_ROUND_SKILLS })}
      disabled={disabled}
    />
  );
}

/**
 * The Skills an open Round tests, in the order saved, each named as personas names it and linked to
 * its page. Two ids for one node show once, and an id the tree doesn't have isn't shown. Nothing
 * shows with none, or while the tree loads or has failed.
 */
export function RoundSkillList({ skillIds }: { readonly skillIds: readonly string[] }) {
  const { t } = useTranslation('applications');
  const tree = useSkillTree();
  const skillLabel = useSkillLabel();

  if (!tree.data) return null;

  const nodes = tree.data;
  const seen = new Set<string>();

  const shown = skillIds.flatMap((id) => {
    const found = findSkill(nodes, id);

    if (!found) return [];

    const node = found.subskill ?? found.skill;

    if (seen.has(node.id)) return [];

    seen.add(node.id);

    return [{ id: node.id, label: skillLabel(found) }];
  });

  if (shown.length === 0) return null;

  return (
    <ul className={styles.skills} aria-label={t('roundSkills.shown')}>
      {shown.map(({ id, label }) => (
        <li key={id}>
          <Link to="/skills/$skillId" params={{ skillId: id }}>
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
