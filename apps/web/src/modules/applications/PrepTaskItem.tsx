import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Persona, PrepTask, Round, Skill } from '@roundtable/contract';
import { Alert, Button, Checkbox, Dialog, Select, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { NO_SKILL, skillGroups, skillIdOf, skillLabel, titleProblem, useRefreshPrep } from './prep';
import styles from './Rounds.module.css';

interface PrepTaskItemProps {
  round: Round;
  task: PrepTask;
  /** The skill library from `useSkills()`; undefined until it loads. */
  skills: readonly Skill[] | undefined;
  /** The application's Persona, whose Skills the picker lists first. */
  persona: Persona | undefined;
}

/**
 * One prep task: a Checkbox to mark it done, the Skill it practices, and buttons to edit it in a
 * dialog or delete it.
 */
export function PrepTaskItem({ round, task, skills, persona }: PrepTaskItemProps) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const refresh = useRefreshPrep(round.applicationId);
  const skill = skills?.find((s) => s.id === task.skillId);

  const toggle = useMutation({
    mutationFn: (done: boolean) =>
      api.updatePrepTask(round.applicationId, round.id, task.id, { done }),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: () => api.deletePrepTask(round.applicationId, round.id, task.id),
    onSuccess: refresh,
  });

  // While a tick is saved, the box shows what the user asked for.
  const done = toggle.isPending ? toggle.variables : task.completedAt !== null;

  const editor = useDialog((dialog) => (
    <EditPrepTask dialog={dialog} round={round} task={task} skills={skills} persona={persona} />
  ));

  const error = toggle.error ?? remove.error;

  return (
    <li className={styles.task}>
      <div className={styles.taskLine}>
        <div className={done ? styles.done : styles.todo}>
          <Checkbox
            label={task.title}
            checked={done}
            disabled={toggle.isPending || remove.isPending}
            onCheckedChange={(next) => {
              remove.reset();
              toggle.mutate(next);
            }}
          />
        </div>
        {skill && <span className={styles.skill}>{skillLabel(skill, t)}</span>}
        <span className={styles.actions}>
          <Button
            variant="text"
            aria-label={t('prepTaskItem.editTask', { title: task.title })}
            onClick={editor.open}
          >
            {t('prepTaskItem.edit')}
          </Button>
          <Button
            variant="text"
            aria-label={t('prepTaskItem.deleteTask', { title: task.title })}
            disabled={remove.isPending}
            onClick={() => {
              toggle.reset();
              remove.mutate();
            }}
          >
            {t('common.delete')}
          </Button>
        </span>
      </div>
      {error && <Alert tone="error">{errorText(error)}</Alert>}
      {editor.dialog}
    </li>
  );
}

/** The dialog that edits a prep task's title and Skill, opened on what it has. */
function EditPrepTask({
  dialog,
  round,
  task,
  skills,
  persona,
}: PrepTaskItemProps & { readonly dialog: DialogState<void> }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const refresh = useRefreshPrep(round.applicationId);
  const [title, setTitle] = useState(task.title);
  const [choice, setChoice] = useState(task.skillId ?? NO_SKILL);
  const [problem, setProblem] = useState<string>();

  const edit = useDialogMutation(dialog, {
    mutationFn: () =>
      api.updatePrepTask(round.applicationId, round.id, task.id, {
        title,
        skillId: skillIdOf(choice),
      }),
    onSuccess: refresh,
  });

  const save = () => {
    const why = titleProblem(title, t);

    setProblem(why);

    if (!why) edit.mutate();
  };

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('prepTaskItem.title')}
      description={t('prepTaskItem.description')}
      pending={edit.isPending}
      actions={
        <>
          <Button variant="text" disabled={edit.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={edit.isPending} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <TextField
        label={t('prepTaskItem.titleLabel')}
        value={title}
        error={problem}
        onChange={(e) => {
          setProblem(undefined);
          setTitle(e.target.value);
        }}
      />
      <Select
        label={t('common.skill')}
        // Stryker disable next-line ArrayDeclaration: skillGroups lists no entry without an id or archivedAt, so any filler acts as []
        groups={skillGroups(skills ?? [], persona, task.skillId, t)}
        value={choice}
        onValueChange={setChoice}
      />
      {edit.error && <Alert tone="error">{errorText(edit.error)}</Alert>}
    </Dialog>
  );
}
