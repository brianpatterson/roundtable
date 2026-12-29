import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { Exercise, ExerciseCredit, SkillNode, SubskillNode } from '@roundtable/contract';
import { Alert, Button, Chip, Disclosure, Select, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { ExerciseDialog, type ExerciseSubject } from './ExerciseDialog';
import { useRefreshSkills, useSkillExercises } from './queries';
import styles from './Skills.module.css';
import { findSkill, useSkillLabel } from './skillTree';

/** The menu's first choice: every Exercise, whichever subskills it names. */
const ALL = 'all';

/** What Archive and Restore send, and what to say once it's done. */
interface Change {
  readonly exercise: Exercise;
  readonly archived: boolean;
}

/**
 * A Skill's Exercises, below its subskills on its page: the files' and the user's own in one list,
 * in the API's order, a menu to show only those that name one subskill, the user's archived ones in
 * a closed section, Add exercise and Edit (`ExerciseDialog`), and the credits for the files' ones.
 * While they load, and if they fail, it says so here and the rest of the page shows.
 */
export function SkillExercises({
  skill,
  tree,
  pageHeading,
}: {
  readonly skill: SkillNode;
  readonly tree: readonly SkillNode[];
  /** Where focus goes after Archive or Restore when no other control is left to take it. */
  readonly pageHeading: RefObject<HTMLHeadingElement | null>;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const label = useSkillLabel();
  const refresh = useRefreshSkills();
  const showSnackbar = useSnackbar();
  const exercises = useSkillExercises(skill.id);
  const headingId = useId();
  const [picked, setPicked] = useState(ALL);
  const [showArchived, setShowArchived] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const archivedRef = useRef<HTMLDivElement>(null);

  // Archive and Restore take away the button that was pressed, so focus goes to a control that's
  // still there once the list has changed: Add exercise, else the archived section's toggle, else
  // the page's heading. Counts the moves asked for; each new one runs the effect once.
  const [focusMoves, setFocusMoves] = useState(0);

  useEffect(() => {
    if (focusMoves === 0) return;

    const target =
      addRef.current ?? archivedRef.current?.querySelector('button') ?? pageHeading.current;

    target?.focus();
  }, [focusMoves, pageHeading]);

  const act = useMutation({
    mutationFn: ({ exercise, archived }: Change) => api.updateExercise(exercise.id, { archived }),
    onSuccess: async (updated, { archived }) => {
      await refresh();
      setFocusMoves((moves) => moves + 1);
      showSnackbar(
        t(archived ? 'common.archivedName' : 'common.restoredName', { name: updated.title }),
        'status',
      );
    },
    meta: { errorSnackbar: true },
  });

  // Not disabled while the request runs: a disabled button loses focus before it can move. A
  // second press waits.
  const run = (change: Change) => {
    if (!act.isPending) act.mutate(change);
  };

  const editor = useDialog<ExerciseSubject>((dialog) => <ExerciseDialog dialog={dialog} />);

  // The menu's subskills: this Skill's available ones. Back to every Exercise when the one picked
  // isn't among them any more (archived since).
  const subskills = skill.subskills.filter((subskill) => subskill.available);
  const selected = subskills.find((subskill) => subskill.id === picked);

  /** The subskills on this page that `exercise` names, once each, in the order it names them. */
  const namedSubskills = (exercise: Exercise) => {
    const named = new Map<string, SubskillNode>();

    for (const id of exercise.skillIds) {
      const found = findSkill(tree, id);
      const subskill = found?.skill.id === skill.id ? found.subskill : null;

      // On this page: available, or the user's own (archived ones in their section).
      if (subskill && (subskill.available || !subskill.inherited)) named.set(subskill.id, subskill);
    }

    return [...named.values()];
  };

  const shown = (exercise: Exercise) =>
    selected === undefined || namedSubskills(exercise).some((each) => each.id === selected.id);

  const openAdd = () =>
    editor.open({ skill, exercise: null, skillIds: [selected?.id ?? skill.id] });

  const item = (exercise: Exercise) => {
    const names = namedSubskills(exercise);
    const archived = exercise.archivedAt !== null;

    return (
      <li key={exercise.id} className={styles.row}>
        <span className={styles.label}>
          <span className={styles.name}>
            {exercise.link === null ? (
              exercise.title
            ) : (
              <a
                href={exercise.link}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('skillExercises.openInNewTab', { title: exercise.title })}
              >
                {exercise.title}
              </a>
            )}
          </span>
          {names.length > 0 && (
            <ul
              className={styles.chips}
              aria-label={t('skillExercises.subskillsOf', { title: exercise.title })}
            >
              {names.map((subskill) => (
                <li key={subskill.id}>
                  <Chip label={label({ skill, subskill })} />
                </li>
              ))}
            </ul>
          )}
          {exercise.note !== null && <p className={styles.note}>{exercise.note}</p>}
        </span>
        {!exercise.inherited && (
          <span className={styles.actions}>
            {!archived && (
              <Button
                variant="outlined"
                aria-label={t('skillExercises.editName', { title: exercise.title })}
                onClick={() => editor.open({ skill, exercise, skillIds: exercise.skillIds })}
              >
                {t('skillExercises.edit')}
              </Button>
            )}
            <Button
              variant="outlined"
              aria-label={t(archived ? 'common.restoreName' : 'common.archiveName', {
                name: exercise.title,
              })}
              onClick={() => run({ exercise, archived: !archived })}
            >
              {archived ? t('common.restore') : t('common.archive')}
            </Button>
          </span>
        )}
      </li>
    );
  };

  const body = () => {
    if (exercises.isPending) return <p>{t('skillExercises.loading')}</p>;

    if (exercises.isError) return <Alert tone="error">{errorText(exercises.error)}</Alert>;

    const all = exercises.data.exercises;
    const listed = all.filter((exercise) => exercise.archivedAt === null && shown(exercise));
    const archived = all.filter((exercise) => exercise.archivedAt !== null && shown(exercise));

    return (
      <>
        {all.length === 0 && <p>{t('skillExercises.none')}</p>}
        {all.length > 0 && listed.length === 0 && archived.length === 0 && (
          <p>{t('skillExercises.noneForSubskill')}</p>
        )}
        {listed.length > 0 && (
          <ul className={styles.list} aria-labelledby={headingId}>
            {listed.map(item)}
          </ul>
        )}
        {archived.length > 0 && (
          <div ref={archivedRef}>
            <Disclosure
              title={t('common.archivedCount', { count: archived.length })}
              level={4}
              open={showArchived}
              onOpenChange={setShowArchived}
            >
              <ul className={styles.list} aria-label={t('common.archived')}>
                {archived.map(item)}
              </ul>
            </Disclosure>
          </div>
        )}
        {exercises.data.credits.length > 0 && <Credits credits={exercises.data.credits} />}
      </>
    );
  };

  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <div className={styles.sectionHeader}>
        <h3 id={headingId}>{t('skillExercises.title')}</h3>
        {skill.available && (
          <Button ref={addRef} variant="text" onClick={openAdd}>
            <Plus size={20} aria-hidden="true" />
            {t('skillExercises.add')}
          </Button>
        )}
      </div>
      {subskills.length > 0 && (
        <div className={styles.filter}>
          <Select
            label={t('skillExercises.show')}
            value={selected?.id ?? ALL}
            onValueChange={setPicked}
            options={[
              { value: ALL, label: t('skillExercises.allSubskills') },
              ...subskills.map((subskill) => ({ value: subskill.id, label: subskill.name })),
            ]}
          />
        </div>
      )}
      {body()}
      {editor.dialog}
    </section>
  );
}

/** Whose work the files' Exercises draw on: each source linked, its license linked, and what we changed. */
function Credits({ credits }: { readonly credits: readonly ExerciseCredit[] }) {
  const { t } = useTranslation('personas');
  const headingId = useId();

  return (
    <div className={styles.credits}>
      <h4 id={headingId}>{t('skillExercises.credits')}</h4>
      <ul className={styles.creditList} aria-labelledby={headingId}>
        {credits.map((credit) => (
          <li key={`${credit.url} ${credit.licenseUrl}`}>
            <Trans
              t={t}
              i18nKey="skillExercises.credit"
              values={{ name: credit.name, license: credit.license, changes: credit.changes }}
              components={{
                work: <a href={credit.url} target="_blank" rel="noopener noreferrer" />,
                license: <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer" />,
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
