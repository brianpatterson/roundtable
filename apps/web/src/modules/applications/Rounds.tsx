import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  INTERVIEW_TYPES,
  RoundNotFound,
  type InterviewType,
  type Round,
  type RoundSchedule,
} from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';
import {
  Alert,
  Button,
  Dialog,
  FormDialog,
  Select,
  Surface,
  useSnackbar,
} from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import styles from './Rounds.module.css';
import {
  EMPTY_SCHEDULE,
  ScheduleFields,
  draftOf,
  scheduleOf,
  type ScheduleDraft,
} from './Schedule';
import { inUserTimeZone, interviewTypeLabel, roundNames, scheduleLabel } from './format';
import { agendaQueryKey, applicationsQueryKey, roundsQueryKey, useRounds } from './queries';
import { RoundOutcome } from './RoundOutcome';
import { RoundPrep } from './RoundPrep';
import { RoundRating } from './RoundRating';
import { RoundTags } from './RoundTags';

/** A Round with the name the list gives it (`Coding 2`), for a dialog about it. */
interface NamedRound {
  round: Round;
  name: string;
}

/**
 * Deletes a Round. One that is already gone (deleted in another tab) is the outcome the user asked
 * for, so its 404 counts as done: the list refetches and the dialog closes.
 */
async function deleteRound({ applicationId, id }: Round) {
  try {
    await api.deleteRound(applicationId, id);
  } catch (error) {
    if (error instanceof ApiError && error.cause instanceof RoundNotFound) return;

    throw error;
  }
}

/**
 * An application's Rounds, dated ones first in date order and the rest as they were added (the
 * server's order), with a dialog to add one and one to change one's schedule. `personaId` is the
 * application's Persona, whose Skills each Round's Prep offers first. A `saved` Application shows
 * them only once it has some: while they load they're hidden, and a failure shows.
 */
export function Rounds({
  applicationId,
  personaId,
  saved,
}: {
  applicationId: string;
  personaId: string | null;
  saved: boolean;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const headingId = useId();
  const rounds = useRounds(applicationId);

  const addButton = useRef<HTMLButtonElement>(null);

  const adder = useDialog((dialog) => (
    <AddRound dialog={dialog} applicationId={applicationId} returnFocusTo={addButton} />
  ));

  const editor = useDialog<NamedRound>((dialog) => <EditSchedule dialog={dialog} />);
  const deleter = useDialog<NamedRound>((dialog) => <DeleteRound dialog={dialog} />);

  // Stryker disable next-line ArrayDeclaration: names are read only while rounds.data is set
  const names = rounds.data ? roundNames(rounds.data, t) : [];

  if (saved && !rounds.isError && (rounds.data?.length ?? 0) === 0) return null;

  return (
    <section className={styles.rounds} aria-labelledby={headingId}>
      <div className={styles.header}>
        <h3 id={headingId}>{t('rounds.title')}</h3>
        <Button ref={addButton} variant="tonal" onClick={adder.open}>
          {t('rounds.add')}
        </Button>
      </div>
      {rounds.isPending && <p>{t('rounds.loading')}</p>}
      {rounds.isError && <Alert tone="error">{errorText(rounds.error)}</Alert>}
      {rounds.data?.length === 0 && <p>{t('rounds.empty')}</p>}
      {rounds.data && rounds.data.length > 0 && (
        <ol className={styles.list} aria-label={t('rounds.title')}>
          {rounds.data.map((round, i) => {
            // Stryker disable next-line StringLiteral: roundNames names every Round, so the fallback is never used
            const name = names[i] ?? '';

            return (
              <Surface key={round.id} as="li">
                <div className={styles.round}>
                  <div className={styles.heading}>
                    <span className={styles.summary}>
                      <span>{name}</span>
                      <span className={styles.when}>{scheduleLabel(round, t)}</span>
                    </span>
                    <span className={styles.actions}>
                      <Button
                        variant="text"
                        aria-label={t('rounds.editScheduleOf', { name })}
                        onClick={() => editor.open({ round, name })}
                      >
                        {t('rounds.editSchedule')}
                      </Button>
                      <Button
                        variant="text"
                        aria-label={t('rounds.deleteRound', { name })}
                        onClick={() => deleter.open({ round, name })}
                      >
                        {t('common.delete')}
                      </Button>
                    </span>
                  </div>
                  <RoundOutcome round={round} name={name} />
                  <RoundRating round={round} name={name} />
                  <RoundTags round={round} name={name} />
                  <RoundPrep round={round} name={name} personaId={personaId} />
                </div>
              </Surface>
            );
          })}
        </ol>
      )}
      {adder.dialog}
      {editor.dialog}
      {deleter.dialog}
    </section>
  );
}

/** A Round rescheduled or deleted moves on, or leaves, the Agenda too. */
function useRefreshRounds() {
  const queryClient = useQueryClient();

  return (applicationId: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: roundsQueryKey(applicationId) }),
      queryClient.invalidateQueries({ queryKey: agendaQueryKey }),
    ]);
}

/**
 * Add round: its type and schedule, and why it couldn't be added. From the list, or from the Next
 * step, each saying where focus goes when it closes.
 */
export function AddRound({
  dialog,
  applicationId,
  returnFocusTo,
}: {
  readonly dialog: DialogState<void>;
  readonly applicationId: string;
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const [interviewType, setInterviewType] = useState<InterviewType>(INTERVIEW_TYPES[0]);
  const [schedule, setSchedule] = useState<ScheduleDraft>(EMPTY_SCHEDULE);
  const [problem, setProblem] = useState<string>();

  const typeOptions = INTERVIEW_TYPES.map((type) => ({
    value: type,
    label: interviewTypeLabel(type, t),
  }));

  const add = useDialogMutation(dialog, {
    mutationFn: ({ type, when }: { type: InterviewType; when: RoundSchedule }) =>
      api.createRound(applicationId, { interviewType: type, ...when, ...inUserTimeZone() }),
    onSuccess: async () => {
      // Adding the first Round can move the application to interviewing, so the application and
      // the list of applications are asked again along with the Rounds, whose Outcomes it can
      // infer. Awaited, so the new Round is listed when the dialog closes.
      await queryClient.invalidateQueries({ queryKey: applicationsQueryKey });
      showSnackbar(t('rounds.added'), 'status');
    },
  });

  const submit = () => {
    const result = scheduleOf(schedule, t);

    setProblem(result.ok ? undefined : result.error);

    if (result.ok) add.mutate({ type: interviewType, when: result.schedule });
  };

  const message = problem ?? (add.error && errorText(add.error));

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('rounds.addRoundTitle')}
      onSubmit={submit}
      pending={add.isPending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={add.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={add.isPending}>
            {t('rounds.add')}
          </Button>
        </>
      }
    >
      <Select
        label={t('rounds.interviewType')}
        options={typeOptions}
        value={interviewType}
        onValueChange={setInterviewType}
      />
      <ScheduleFields draft={schedule} onChange={setSchedule} />
      {message && <Alert tone="error">{message}</Alert>}
    </FormDialog>
  );
}

/** Edit schedule: the Round's date and time, opened on what it has. */
function EditSchedule({ dialog }: { readonly dialog: DialogState<NamedRound> }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const refreshRounds = useRefreshRounds();
  const { round, name } = dialog.subject;
  const [draft, setDraft] = useState<ScheduleDraft>(() => draftOf(round));
  const [problem, setProblem] = useState<string>();

  const reschedule = useDialogMutation(dialog, {
    mutationFn: (when: RoundSchedule) => api.scheduleRound(round.applicationId, round.id, when),
    onSuccess: () => refreshRounds(round.applicationId),
  });

  const save = () => {
    const result = scheduleOf(draft, t);

    setProblem(result.ok ? undefined : result.error);

    if (result.ok) reschedule.mutate(result.schedule);
  };

  const message = problem ?? (reschedule.error && errorText(reschedule.error));

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('rounds.scheduleTitle', { name })}
      description={t('rounds.scheduleDescription')}
      pending={reschedule.isPending}
      actions={
        <>
          <Button variant="text" disabled={reschedule.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={reschedule.isPending} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <ScheduleFields draft={draft} onChange={setDraft} />
      {message && <Alert tone="error">{message}</Alert>}
    </Dialog>
  );
}

/** Asks before deleting a Round, naming it. */
function DeleteRound({ dialog }: { readonly dialog: DialogState<NamedRound> }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const refreshRounds = useRefreshRounds();
  const { round, name } = dialog.subject;

  const remove = useDialogMutation(dialog, {
    mutationFn: () => deleteRound(round),
    onSuccess: () => refreshRounds(round.applicationId),
  });

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('rounds.deleteTitle')}
      description={t('rounds.deleteDescription', { name })}
      pending={remove.isPending}
      actions={
        <>
          <Button variant="text" disabled={remove.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t('common.delete')}
          </Button>
        </>
      }
    >
      {remove.error && <Alert tone="error">{errorText(remove.error)}</Alert>}
    </Dialog>
  );
}
