import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SKILL_NAME, MAX_SKILLS, type Skill } from '@roundtable/contract';
import { Alert, Button, FormDialog, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { skillNameProblem } from './names';
import { skillsQueryKey, useRefreshSkills, useSkills, useSkillTree } from './queries';
import { RenameSkill, type SkillToRename } from './RenameSkillDialog';
import styles from './SkillLibraryDialog.module.css';

export interface SkillLibraryDialog {
  /** Opens it with an empty field and the archived section collapsed. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * The skill library (GLOSSARY.md) in a dialog (UX rework step 2), opened in place beside a Prep
 * task's Skill picker: a field to add a Skill, and a way to rename, archive and restore each of the
 * user's own top-level Skills, except those the Skill tree shows as an inherited one (ADR-0138's
 * Matching: their page has them). Archived Skills sit in a collapsed section below the active ones.
 * There's no delete: prep tasks name Skills (ADR-0044 rule 3). It reads `useSkills()`, so a Skill
 * added here shows at once wherever else Skills are listed.
 */
export function useSkillLibraryDialog(): SkillLibraryDialog {
  // Read here, so opening the dialog doesn't ask for the library again.
  const skills = useSkills();
  const tree = useSkillTree();

  return useDialog((dialog) => <SkillLibrary dialog={dialog} skills={skills} tree={tree.data} />);
}

function SkillLibrary({
  dialog,
  skills,
  tree,
}: {
  readonly dialog: DialogState<void>;
  readonly skills: ReturnType<typeof useSkills>;
  readonly tree: ReturnType<typeof useSkillTree>['data'];
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const archivedId = useId();
  const [showArchived, setShowArchived] = useState(false);
  const refresh = useRefreshSkills();

  // Adding, which leaves the library open: a plain mutation, not the dialog's.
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
    // Stryker disable next-line CallExpression: FormDialog prevents the submit's default before it calls this
    event.preventDefault();

    // Until the library has loaded there's no field to send, and at the limit it's disabled.
    if (!skills.data || full) return;

    const why = skillNameProblem(name, t);

    setProblem(why);

    // The client sends the name trimmed (the contract's SkillName), so it's trimmed here first.
    // Stryker disable next-line MethodExpression: the client's SkillName schema trims the name as it sends it
    if (!why) create.mutate({ name: name.trim() });
  }

  // Archive and Restore remove the button that was pressed, so focus moves on once the list has
  // changed: to the "Archived (n)" toggle, or, when nothing is archived any more, the name field,
  // or Close when the field is disabled (a full library). Holds the list the move waits for: the
  // library comes from the caller's render, which can follow this one, so focus moves once the
  // list shown is that one.
  const archivedToggleRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [focusOn, setFocusOn] = useState<typeof skills.data>();

  useEffect(() => {
    if (focusOn === undefined || skills.data !== focusOn) return;

    const field = fieldRef.current?.disabled ? null : fieldRef.current;

    (archivedToggleRef.current ?? field ?? closeRef.current)?.focus();
  }, [focusOn, skills.data]);

  const setArchived = useMutation({
    mutationFn: ({ skill, archived }: { skill: Skill; archived: boolean }) =>
      api.updateSkill(skill.id, { archived }),
    onSuccess: async (skill, { archived }) => {
      await refresh();
      setFocusOn(queryClient.getQueryData<typeof skills.data>(skillsQueryKey));
      showSnackbar(
        t(archived ? 'common.archivedName' : 'common.restoredName', { name: skill.name }),
        'status',
      );
    },
    meta: { errorSnackbar: true },
  });

  // Renaming, in a dialog on top.
  const renameDialog = useDialog<SkillToRename>((renaming) => <RenameSkill dialog={renaming} />);

  const pending = create.isPending;

  // The user's own Skills that show as an inherited one: the tree's node is that one.
  const shownAsInherited = new Set(
    tree?.flatMap((node) => (node.inherited && node.otherId !== null ? [node.otherId] : [])),
  );

  const listed =
    skills.data?.filter((skill) => skill.parentId === null && !shownAsInherited.has(skill.id)) ??
    [];

  const active = listed.filter((skill) => skill.archivedAt === null);
  const archived = listed.filter((skill) => skill.archivedAt !== null);

  const skillItem = (skill: Skill) => (
    <li key={skill.id} className={styles.skill}>
      <span className={styles.name}>{skill.name}</span>
      <span className={styles.actions}>
        <Button
          variant="text"
          aria-label={t('common.renameName', { name: skill.name })}
          onClick={() => renameDialog.open(skill)}
        >
          {t('common.rename')}
        </Button>
        {skill.archivedAt === null ? (
          <Button
            variant="text"
            aria-label={t('common.archiveName', { name: skill.name })}
            disabled={setArchived.isPending}
            onClick={() => setArchived.mutate({ skill, archived: true })}
          >
            {t('common.archive')}
          </Button>
        ) : (
          <Button
            variant="text"
            aria-label={t('common.restoreName', { name: skill.name })}
            disabled={setArchived.isPending}
            onClick={() => setArchived.mutate({ skill, archived: false })}
          >
            {t('common.restore')}
          </Button>
        )}
      </span>
    </li>
  );

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('skillLibraryDialog.title')}
      onSubmit={onSubmit}
      pending={pending}
      actions={
        <Button ref={closeRef} variant="text" disabled={pending} onClick={dialog.close}>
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
            label={t('common.skillName')}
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
      {skills.data && listed.length === 0 && (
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
      {renameDialog.dialog}
    </FormDialog>
  );
}
