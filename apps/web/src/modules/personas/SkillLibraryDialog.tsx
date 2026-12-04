import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SKILL_NAME, MAX_SKILLS, type Skill } from '@roundtable/contract';
import { Alert, Button, Dialog, FormDialog, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { skillNameProblem } from './names';
import { skillsQueryKey, useSkills } from './queries';
import styles from './SkillLibraryDialog.module.css';

export interface SkillLibraryDialog {
  /** Opens it with an empty field and the archived section collapsed. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * The skill library (GLOSSARY.md) in a dialog (UX rework step 2), opened in place from wherever a
 * Skill is picked: a field to add a Skill, and a way to rename, archive and restore each. Archived
 * Skills sit in a collapsed section below the active ones. There's no delete: prep tasks name
 * Skills (ADR-0044 rule 3). It reads `useSkills()`, so a Skill added here shows at once wherever
 * else the library is listed.
 */
export function useSkillLibraryDialog(): SkillLibraryDialog {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const skills = useSkills();
  const archivedId = useId();
  const [open, setOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: skillsQueryKey });

  // Adding.
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();

  const create = useMutation({
    mutationFn: api.createSkill,
    onSuccess: async () => {
      // The list is asked again first, so the new Skill shows as the field clears.
      await refresh();
      setName('');
    },
  });

  const full = (skills.data?.length ?? 0) >= MAX_SKILLS;

  function onSubmit(event: FormEvent) {
    event.preventDefault();

    // Until the library has loaded there's no field to send, and at the limit it's disabled.
    if (!skills.data || full) return;

    const why = skillNameProblem(name, t);

    setProblem(why);

    // The client sends the name trimmed (the contract's SkillName), so it's trimmed here first.
    if (!why) create.mutate({ name: name.trim() });
  }

  // Archive and Restore remove the button that was pressed, so focus moves on once the list has
  // changed: to the "Archived (n)" toggle, or, when nothing is archived any more, the name field,
  // or Close when the field is disabled (a full library). Counts the moves asked for; each new one
  // runs the effect once, after the list has rendered.
  const archivedToggleRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [focusMoves, setFocusMoves] = useState(0);

  useEffect(() => {
    if (focusMoves === 0) return;

    const field = fieldRef.current?.disabled ? null : fieldRef.current;

    (archivedToggleRef.current ?? field ?? closeRef.current)?.focus();
  }, [focusMoves]);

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

  // Renaming, in a dialog on top. The Skill being renamed stays set while it closes, so its name
  // doesn't vanish mid-fade.
  const [toRename, setToRename] = useState<Skill>();
  const [renaming, setRenaming] = useState(false);
  // Stryker disable next-line StringLiteral: the field shows only in the dialog, and opening it sets the Skill's name first
  const [newName, setNewName] = useState('');
  const [renameProblem, setRenameProblem] = useState<string>();

  const rename = useMutation({
    mutationFn: ({ skill, name: renamed }: { skill: Skill; name: string }) =>
      api.updateSkill(skill.id, { name: renamed }),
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

  function openDialog() {
    setName('');
    setProblem(undefined);
    create.reset();
    setShowArchived(false);
    setRenaming(false);
    setRenameProblem(undefined);
    rename.reset();
    setOpen(true);
  }

  const pending = create.isPending;
  const active = skills.data?.filter((skill) => skill.archivedAt === null) ?? [];
  const archived = skills.data?.filter((skill) => skill.archivedAt !== null) ?? [];

  const skillItem = (skill: Skill) => (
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
        {skill.archivedAt === null ? (
          <Button
            variant="text"
            aria-label={t('skillLibraryDialog.archiveName', { name: skill.name })}
            disabled={setArchived.isPending}
            onClick={() => setArchived.mutate({ skill, archived: true })}
          >
            {t('common.archive')}
          </Button>
        ) : (
          <Button
            variant="text"
            aria-label={t('skillLibraryDialog.restoreName', { name: skill.name })}
            disabled={setArchived.isPending}
            onClick={() => setArchived.mutate({ skill, archived: false })}
          >
            {t('common.restore')}
          </Button>
        )}
      </span>
    </li>
  );

  return {
    open: openDialog,
    dialog: (
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t('skillLibraryDialog.title')}
        onSubmit={onSubmit}
        pending={pending}
        actions={
          <Button ref={closeRef} variant="text" disabled={pending} onClick={() => setOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        {skills.isPending && <p className={styles.text}>{t('common.loading')}</p>}
        {skills.isError && <Alert tone="error">{errorText(skills.error)}</Alert>}
        {skills.data && (
          <div className={styles.add}>
            <TextField
              ref={fieldRef}
              label={t('skillLibraryDialog.name')}
              description={full ? t('skillLibraryDialog.full', { count: MAX_SKILLS }) : undefined}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setProblem(undefined);
                create.reset();
              }}
              maxLength={MAX_SKILL_NAME}
              required
              disabled={full}
              error={problem ?? (create.error ? errorText(create.error) : undefined)}
            />
            <Button type="submit" disabled={full || pending}>
              {t('skillLibraryDialog.add')}
            </Button>
          </div>
        )}
        {skills.data?.length === 0 && (
          <p className={styles.text}>{t('skillLibraryDialog.empty')}</p>
        )}
        {active.length > 0 && (
          <ul className={styles.list} aria-label={t('skillLibraryDialog.list')}>
            {active.map(skillItem)}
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
              {archived.map(skillItem)}
            </ul>
          </div>
        )}
        {/* Inside the library's dialog, so it's nested in it: Escape closes only this one. */}
        <Dialog
          open={renaming}
          onOpenChange={(next) => {
            if (!next) closeRename();
          }}
          // Stryker disable next-line StringLiteral: the title shows only while open, and toRename is set before it opens
          title={toRename ? t('common.renameName', { name: toRename.name }) : t('common.rename')}
          description={t('skillLibraryDialog.renameDescription')}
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
      </FormDialog>
    ),
  };
}
