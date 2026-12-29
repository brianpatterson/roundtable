import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isWebUrl,
  MAX_EXERCISE_LINK,
  MAX_EXERCISE_NOTE,
  MAX_EXERCISE_SKILLS,
  MAX_EXERCISE_TITLE,
  type Exercise,
  type SkillNode,
} from '@roundtable/contract';
import { Alert, Button, FormDialog, TextArea, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useRefreshSkills, useSkillTree } from './queries';
import { SkillPicker } from './SkillPicker';

/**
 * What the form opens on: the Skill whose page it's on and the Skills beside it, and the Exercise
 * to edit, or for a new one, the ids it starts with picked.
 */
export interface ExerciseSubject {
  readonly skill: SkillNode;
  readonly exercise: Exercise | null;
  readonly skillIds: readonly string[];
}

/** Why each field can't be sent, in plain words; none when it can. */
interface Problems {
  readonly title?: string;
  readonly link?: string;
  readonly skills?: string;
}

/**
 * Add exercise, or Edit one of the user's own: a title, a link, a note, and up to
 * `MAX_EXERCISE_SKILLS` Skills or subskills, this page's Skill first. A field that can't be sent
 * says why on itself and nothing is sent; an API error shows in the dialog. Once saved, everything
 * read about Skills is asked again (`useRefreshSkills`) and the dialog closes.
 */
export function ExerciseDialog({ dialog }: { readonly dialog: DialogState<ExerciseSubject> }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const refresh = useRefreshSkills();
  const showSnackbar = useSnackbar();
  const tree = useSkillTree();
  const { skill, exercise } = dialog.subject;
  const [title, setTitle] = useState(exercise?.title ?? '');
  const [link, setLink] = useState(exercise?.link ?? '');
  const [note, setNote] = useState(exercise?.note ?? '');
  const [skillIds, setSkillIds] = useState(dialog.subject.skillIds);
  const [problems, setProblems] = useState<Problems>({});

  const save = useDialogMutation(dialog, {
    mutationFn: (fields: {
      title: string;
      link: string | null;
      note: string | null;
      skillIds: readonly string[];
    }) => (exercise ? api.updateExercise(exercise.id, fields) : api.createExercise(fields)),
    onSuccess: async (saved) => {
      // Awaited, so the list already has it when the dialog closes.
      await refresh();

      if (!exercise) showSnackbar(t('exerciseDialog.added', { title: saved.title }), 'status');
    },
  });

  const problemsNow = (): Problems => {
    const trimmed = title.trim();
    const url = link.trim();

    return {
      title:
        trimmed === ''
          ? t('exerciseDialog.enterTitle')
          : trimmed.length > MAX_EXERCISE_TITLE
            ? t('exerciseDialog.titleTooLong', { max: MAX_EXERCISE_TITLE })
            : undefined,
      link: url === '' || isWebUrl(url) ? undefined : t('exerciseDialog.invalidLink'),
      skills: skillIds.length === 0 ? t('exerciseDialog.pickSkill') : undefined,
    };
  };

  function onSubmit(event: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog prevents the default before it calls onSubmit
    event.preventDefault();

    const why = problemsNow();

    setProblems(why);

    if (why.title || why.link || why.skills || save.isPending) return;

    const url = link.trim();

    save.mutate({
      // The client sends the title trimmed (the contract's ExerciseTitle), so it's trimmed here first.
      title: title.trim(),
      link: url === '' ? null : url,
      note: note.trim() === '' ? null : note,
      skillIds,
    });
  }

  const pending = save.isPending;

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={
        exercise
          ? t('exerciseDialog.editTitle', { title: exercise.title })
          : t('exerciseDialog.addTitle')
      }
      onSubmit={onSubmit}
      pending={pending}
      actions={
        <>
          <Button variant="text" disabled={pending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={pending}>
            {exercise ? t('common.save') : t('exerciseDialog.add')}
          </Button>
        </>
      }
    >
      <TextField
        label={t('exerciseDialog.title')}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          setProblems((last) => ({ ...last, title: undefined }));
        }}
        required
        error={problems.title}
      />
      <TextField
        label={t('exerciseDialog.link')}
        inputMode="url"
        autoComplete="url"
        value={link}
        maxLength={MAX_EXERCISE_LINK}
        onChange={(e) => {
          setLink(e.target.value);
          setProblems((last) => ({ ...last, link: undefined }));
        }}
        error={problems.link}
      />
      <TextArea
        label={t('exerciseDialog.note')}
        value={note}
        maxLength={MAX_EXERCISE_NOTE}
        onChange={(e) => setNote(e.target.value)}
      />
      <SkillPicker
        label={t('exerciseDialog.skills')}
        groups={[
          { label: null, skills: [skill] },
          {
            label: t('exerciseDialog.otherSkills'),
            skills: (tree.data ?? []).filter((node) => node.id !== skill.id),
          },
        ]}
        value={skillIds}
        onChange={(next) => {
          setSkillIds(next);
          setProblems((last) => ({ ...last, skills: undefined }));
        }}
        max={MAX_EXERCISE_SKILLS}
        fullNote={t('exerciseDialog.full', { count: MAX_EXERCISE_SKILLS })}
        disabled={pending}
        error={problems.skills}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </FormDialog>
  );
}
