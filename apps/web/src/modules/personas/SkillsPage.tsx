import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SKILL_NAME, MAX_SKILLS, type Skill } from '@roundtable/contract';
import { Alert, Button, Dialog, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { AddSkillForm, skillNameProblem } from './AddSkillForm';
import styles from './SkillsPage.module.css';
import { skillsQueryKey, useSkills } from './queries';

/**
 * The Skills page: the user's skill library (GLOSSARY.md), with a form to add a Skill, and a way
 * to rename, archive and restore each. Archived Skills sit in a collapsed section below the
 * active ones. There's no delete: prep tasks name Skills (ADR-0044 rule 3).
 */
export function SkillsPage() {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const skills = useSkills();
  const archivedId = useId();
  const [showArchived, setShowArchived] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const archivedToggleRef = useRef<HTMLButtonElement>(null);
  // Archive and Restore remove the button that was pressed, so focus moves on once the list has
  // changed: to the "Archived (n)" toggle, or the heading when nothing is archived any more.
  // Counts the moves asked for; each new one runs the effect once, after the list has rendered.
  const [focusMoves, setFocusMoves] = useState(0);

  useEffect(() => {
    // Stryker disable next-line OptionalChaining: the heading always renders, so one of the two refs is set
    if (focusMoves > 0) (archivedToggleRef.current ?? headingRef.current)?.focus();
  }, [focusMoves]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: skillsQueryKey });

  const setArchived = useMutation({
    mutationFn: ({ skill, archived }: { skill: Skill; archived: boolean }) =>
      api.updateSkill(skill.id, { archived }),
    onSuccess: async (skill, { archived }) => {
      await refresh();
      setFocusMoves((moves) => moves + 1);
      showSnackbar(
        t(archived ? 'common.archivedName' : 'common.restoredName', { name: skill.name }),
        'status',
      );
    },
    meta: { errorSnackbar: true },
  });

  // The Skill being renamed stays set while the dialog closes, so its name doesn't vanish mid-fade.
  const [toRename, setToRename] = useState<Skill>();
  const [renaming, setRenaming] = useState(false);
  // Stryker disable next-line StringLiteral: the field shows only in the dialog, and opening it sets the Skill's name first
  const [newName, setNewName] = useState('');
  const [renameProblem, setRenameProblem] = useState<string>();

  const rename = useMutation({
    mutationFn: ({ skill, name }: { skill: Skill; name: string }) =>
      api.updateSkill(skill.id, { name }),
    onSuccess: refresh,
  });

  const askToRename = (skill: Skill) => {
    rename.reset();
    setRenameProblem(undefined);
    setToRename(skill);
    setNewName(skill.name);
    setRenaming(true);
  };

  const closeRename = () => {
    // Closing mid-request would hide a failure, so the dialog waits for the answer.
    if (!rename.isPending) setRenaming(false);
  };

  const save = () => {
    const why = skillNameProblem(newName, t);

    setRenameProblem(why);

    // Stryker disable next-line LogicalOperator: Save shows only once toRename is set, and the client refuses a blank name before sending it
    if (toRename && !why) {
      rename.mutate(
        // Stryker disable next-line MethodExpression: the client's SkillName schema trims the name as it sends it
        { skill: toRename, name: newName.trim() },
        { onSuccess: () => setRenaming(false) },
      );
    }
  };

  const active = skills.data?.filter((skill) => skill.archivedAt === null) ?? [];
  const archived = skills.data?.filter((skill) => skill.archivedAt !== null) ?? [];

  return (
    <section className={styles.page} aria-labelledby="skills-heading">
      <h2 id="skills-heading" ref={headingRef} tabIndex={-1}>
        {t('skillsPage.title')}
      </h2>
      {skills.isPending && <p>{t('common.loading')}</p>}
      {skills.isError && <Alert tone="error">{errorText(skills.error)}</Alert>}
      {skills.data?.length === 0 && <p>{t('skillsPage.empty')}</p>}
      {skills.data && <AddSkillForm full={skills.data.length >= MAX_SKILLS} />}
      {active.length > 0 && (
        <ul className={styles.list} aria-label={t('skillsPage.list')}>
          {active.map((skill) => (
            <li key={skill.id} className={styles.skill}>
              <span className={styles.name}>{skill.name}</span>
              <span className={styles.actions}>
                <Button
                  variant="text"
                  aria-label={t('common.renameName', { name: skill.name })}
                  onClick={() => askToRename(skill)}
                >
                  {t('common.rename')}
                </Button>
                <Button
                  variant="text"
                  aria-label={t('skillsPage.archiveName', { name: skill.name })}
                  disabled={setArchived.isPending}
                  onClick={() => setArchived.mutate({ skill, archived: true })}
                >
                  {t('common.archive')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <div className={styles.archived}>
          <Button
            ref={archivedToggleRef}
            variant="text"
            aria-expanded={showArchived}
            aria-controls={archivedId}
            onClick={() => setShowArchived((shown) => !shown)}
          >
            {t('common.archivedCount', { count: archived.length })}
          </Button>
          <ul
            id={archivedId}
            className={styles.list}
            aria-label={t('common.archived')}
            hidden={!showArchived}
          >
            {archived.map((skill) => (
              <li key={skill.id} className={styles.skill}>
                <span className={styles.name}>{skill.name}</span>
                <span className={styles.actions}>
                  <Button
                    variant="text"
                    aria-label={t('common.renameName', { name: skill.name })}
                    onClick={() => askToRename(skill)}
                  >
                    {t('common.rename')}
                  </Button>
                  <Button
                    variant="text"
                    aria-label={t('skillsPage.restoreName', { name: skill.name })}
                    disabled={setArchived.isPending}
                    onClick={() => setArchived.mutate({ skill, archived: false })}
                  >
                    {t('common.restore')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Dialog
        open={renaming}
        onOpenChange={(open) => {
          if (!open) closeRename();
        }}
        // Stryker disable next-line StringLiteral: the title shows only while open, and toRename is set before it opens
        title={toRename ? t('common.renameName', { name: toRename.name }) : t('common.rename')}
        description={t('skillsPage.renameDescription')}
        actions={
          <>
            <Button variant="text" disabled={rename.isPending} onClick={closeRename}>
              {t('common.cancel')}
            </Button>
            <Button disabled={rename.isPending} onClick={save}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <TextField
          label={t('common.name')}
          value={newName}
          onChange={(e) => {
            setNewName(e.target.value);
            setRenameProblem(undefined);
            rename.reset();
          }}
          maxLength={MAX_SKILL_NAME}
          required
          error={renameProblem ?? (rename.error ? errorText(rename.error) : undefined)}
        />
      </Dialog>
    </section>
  );
}
