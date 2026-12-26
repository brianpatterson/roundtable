import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_PREP_NOTES,
  MAX_PREP_TASKS,
  prepProgress,
  type CreatePrepTask,
  type Persona,
  type Round,
  type Skill,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  Dialog,
  Disclosure,
  Select,
  TextArea,
  TextField,
} from '../../design-system';
import { usePersonas, useSkillLibraryDialog, useSkills } from '../personas';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { NO_SKILL, skillGroups, skillIdOf, titleProblem, useRefreshPrep } from './prep';
import { PrepTaskItem } from './PrepTaskItem';
import styles from './Rounds.module.css';

/** The id of a Round's Prep section: `prep-<round id>`. */
export const prepSectionId = (roundId: string) => `prep-${roundId}`;

/** Scrolls to the Round's Prep section, once it's open, and focuses it. */
export function focusPrep(roundId: string) {
  const section = document.getElementById(prepSectionId(roundId));

  section?.scrollIntoView?.({ block: 'start' });
  section?.focus();
}

interface RoundPrepProps {
  round: Round;
  name: string;
  /** The application's Persona, whose Skills the Skill pickers list first. */
  personaId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * A Round's Prep (GLOSSARY.md): its notes, and its checklist of prep tasks with how many are done,
 * each optionally naming a Skill from the skill library, which the personas module owns. The
 * Persona is found in `usePersonas()` by id, so a Skill ticked on its page shows here at once.
 */
export function RoundPrep({ round, name, personaId, open, onOpenChange }: RoundPrepProps) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const skills = useSkills();
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === personaId);
  const refresh = useRefreshPrep(round.applicationId);
  const progress = prepProgress(round);

  const progressLabel =
    progress && t('roundPrep.progress', { done: progress.done, total: progress.total });

  // Named with the Round too, so each Round's Prep section has a name of its own. Its id is what the
  // Next step's Prepare, and its link to the Round still to come, scroll to and focus.
  return (
    <section
      id={prepSectionId(round.id)}
      tabIndex={-1}
      className={styles.prep}
      aria-label={
        progressLabel
          ? t('roundPrep.sectionWithProgress', { name, progress: progressLabel })
          : t('roundPrep.section', { name })
      }
    >
      <Disclosure
        title={t('roundPrep.heading')}
        level={5}
        summary={progressLabel ?? undefined}
        open={open}
        onOpenChange={onOpenChange}
      >
        <div className={styles.section}>
          <PrepNotes round={round} name={name} refresh={refresh} />
          {round.prepTasks.length > 0 && (
            <ul className={styles.tasks} aria-label={t('roundPrep.tasks')}>
              {round.prepTasks.map((task) => (
                <PrepTaskItem
                  key={task.id}
                  round={round}
                  task={task}
                  skills={skills.data}
                  persona={persona}
                />
              ))}
            </ul>
          )}
          {skills.isError && <Alert tone="error">{errorText(skills.error)}</Alert>}
          <AddPrepTask
            round={round}
            name={name}
            refresh={refresh}
            skills={skills.data}
            persona={persona}
          />
        </div>
      </Disclosure>
    </section>
  );
}

interface PartProps {
  round: Round;
  name: string;
  refresh: ReturnType<typeof useRefreshPrep>;
}

interface AddPrepTaskProps extends PartProps {
  /** The skill library from `useSkills()`; undefined until it loads. */
  skills: readonly Skill[] | undefined;
  persona: Persona | undefined;
}

/** The Round's Prep notes, with their line breaks, and a dialog to write or clear them. */
function PrepNotes({ round, name, refresh }: PartProps) {
  const { t } = useTranslation('applications');

  const editor = useDialog((dialog) => (
    <EditPrepNotes dialog={dialog} round={round} name={name} refresh={refresh} />
  ));

  const written = round.prepNotes !== null;

  return (
    <div className={styles.rating}>
      <div className={styles.ratingLine}>
        {!written && <span>{t('roundPrep.noNotes')}</span>}
        <Button
          variant="text"
          aria-label={
            written ? t('roundPrep.editNotesFor', { name }) : t('roundPrep.addNotesFor', { name })
          }
          onClick={editor.open}
        >
          {written ? t('roundPrep.editNotes') : t('roundPrep.addNotes')}
        </Button>
      </div>
      {written && <p className={styles.note}>{round.prepNotes}</p>}
      {editor.dialog}
    </div>
  );
}

/** The dialog that writes or clears the Round's Prep notes, opened on what they say. */
function EditPrepNotes({
  dialog,
  round,
  name,
  refresh,
}: PartProps & { dialog: DialogState<void> }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const [notes, setNotes] = useState(round.prepNotes ?? '');

  const save = useDialogMutation(dialog, {
    mutationFn: (value: string) =>
      api.setPrepNotes(round.applicationId, round.id, value.trim() ? value : null),
    onSuccess: refresh,
  });

  const tooLong = notes.length > MAX_PREP_NOTES;

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('roundPrep.notesTitle', { name })}
      description={t('roundPrep.notesDescription')}
      pending={save.isPending}
      actions={
        <>
          <Button variant="text" disabled={save.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={save.isPending || tooLong} onClick={() => save.mutate(notes)}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <TextArea
        label={t('roundPrep.notes')}
        description={t('roundPrep.notesLimit', { max: MAX_PREP_NOTES })}
        rows={8}
        value={notes}
        error={
          tooLong ? t('roundPrep.notesTooLong', { count: notes.length, max: MAX_PREP_NOTES }) : null
        }
        onChange={(e) => setNotes(e.target.value)}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </Dialog>
  );
}

/**
 * The form that adds a prep task, last and not done. A blank or too-long title is refused here;
 * at `MAX_PREP_TASKS` the form is disabled and says why. Skill library, beside the Skill picker,
 * opens personas' skill library in place (enabled even when full), and a Skill added there is
 * offered in the picker at once.
 */
function AddPrepTask({ round, name, refresh, skills, persona }: AddPrepTaskProps) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const [title, setTitle] = useState('');
  const [choice, setChoice] = useState(NO_SKILL);
  const [problem, setProblem] = useState<string>();
  const library = useSkillLibraryDialog();

  const add = useMutation({
    mutationFn: (task: CreatePrepTask) => api.addPrepTask(round.applicationId, round.id, task),
    onSuccess: () => {
      setTitle('');
      setChoice(NO_SKILL);

      return refresh();
    },
  });

  const full = round.prepTasks.length >= MAX_PREP_TASKS;

  const form = (
    <form
      className={styles.addTask}
      aria-label={t('roundPrep.addTaskTo', { name })}
      onSubmit={(e) => {
        e.preventDefault();

        const why = titleProblem(title, t);

        setProblem(why);

        if (!why) add.mutate({ title, skillId: skillIdOf(choice) });
      }}
    >
      <div className={styles.add}>
        <TextField
          label={t('roundPrep.task')}
          value={title}
          disabled={full}
          error={problem ?? (add.error ? errorText(add.error) : undefined)}
          onChange={(e) => {
            setProblem(undefined);
            add.reset();
            setTitle(e.target.value);
          }}
        />
        <Select
          label={t('common.skill')}
          // Stryker disable next-line ArrayDeclaration: skillGroups lists only Skill objects that aren't archived, so a string in the fallback is never listed
          groups={skillGroups(skills ?? [], persona, null, t)}
          value={choice}
          disabled={full}
          onValueChange={setChoice}
        />
        {/* A plain button (`type="button"`): it opens the library, never submits this form. */}
        <Button variant="text" onClick={library.open}>
          {t('roundPrep.library')}
        </Button>
        <Button type="submit" variant="text" disabled={full || add.isPending}>
          {t('roundPrep.addTask')}
        </Button>
      </div>
      {full && <p className={styles.hint}>{t('roundPrep.full', { max: MAX_PREP_TASKS })}</p>}
    </form>
  );

  // The library's dialog has a form of its own, so it's rendered outside this one.
  return (
    <>
      {form}
      {library.dialog}
    </>
  );
}
