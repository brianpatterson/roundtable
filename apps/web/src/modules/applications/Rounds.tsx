import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  INTERVIEW_TYPES,
  RoundNotFound,
  type InterviewType,
  type Round,
  type RoundSchedule,
} from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';
import { Alert, Button, Dialog, FormDialog, Select, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import styles from './Rounds.module.css';
import {
  EMPTY_SCHEDULE,
  ScheduleFields,
  draftOf,
  scheduleOf,
  type ScheduleDraft,
} from './Schedule';
import {
  inLocalOrder,
  inUserTimeZone,
  interviewTypeLabel,
  roundNames,
  scheduleLabel,
} from './format';
import { agendaQueryKey, applicationsQueryKey, roundsQueryKey } from './queries';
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
 * application's Persona, whose Skills each Round's Prep offers first.
 */
export function Rounds({
  applicationId,
  personaId,
}: {
  applicationId: string;
  personaId: string | null;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const headingId = useId();

  const typeOptions = INTERVIEW_TYPES.map((type) => ({
    value: type,
    label: interviewTypeLabel(type, t),
  }));

  const rounds = useQuery({
    queryKey: roundsQueryKey(applicationId),
    queryFn: () => api.listRounds(applicationId),
    select: inLocalOrder,
  });

  // The Add round dialog: what it adds, and why it couldn't.
  const [adding, setAdding] = useState(false);
  const [interviewType, setInterviewType] = useState<InterviewType>(INTERVIEW_TYPES[0]);
  const [schedule, setSchedule] = useState<ScheduleDraft>(EMPTY_SCHEDULE);
  const [addError, setAddError] = useState<string>();
  const addButton = useRef<HTMLButtonElement>(null);

  // Adding the first Round can move the application to interviewing, so the application and the
  // list of applications are asked again along with the Rounds, whose Outcomes it can infer.
  const refresh = () => queryClient.invalidateQueries({ queryKey: applicationsQueryKey });

  const add = useMutation({
    mutationFn: ({ type, when }: { type: InterviewType; when: RoundSchedule }) =>
      api.createRound(applicationId, { interviewType: type, ...when, ...inUserTimeZone() }),
    onSuccess: refresh,
  });

  // Opens it empty, with no error from an earlier try.
  const askToAdd = () => {
    add.reset();
    setAddError(undefined);
    setInterviewType(INTERVIEW_TYPES[0]);
    setSchedule(EMPTY_SCHEDULE);
    setAdding(true);
  };

  const closeAdder = () => {
    if (!add.isPending) setAdding(false);
  };

  const submitAdd = () => {
    const result = scheduleOf(schedule, t);

    setAddError(result.ok ? undefined : result.error);

    if (result.ok) {
      // Called once the refresh above is done, so the new Round is listed when the dialog closes.
      add.mutate(
        { type: interviewType, when: result.schedule },
        {
          onSuccess: () => {
            setAdding(false);
            showSnackbar(t('rounds.added'), 'status');
          },
        },
      );
    }
  };

  const addMessage = addError ?? (add.error && errorText(add.error));

  // A Round rescheduled or deleted moves on, or leaves, the Agenda too.
  const refreshRounds = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: roundsQueryKey(applicationId) }),
      queryClient.invalidateQueries({ queryKey: agendaQueryKey }),
    ]);

  // The Round being deleted stays set while the dialog closes, so its text doesn't vanish mid-fade.
  const [toDelete, setToDelete] = useState<NamedRound>();
  const [confirming, setConfirming] = useState(false);

  const remove = useMutation({ mutationFn: deleteRound, onSuccess: refreshRounds });

  const askToDelete = (named: NamedRound) => {
    remove.reset();
    setToDelete(named);
    setConfirming(true);
  };

  const closeDialog = () => {
    // Closing mid-request would hide a failure, so the dialog waits for the answer.
    if (!remove.isPending) setConfirming(false);
  };

  // The same for the Round whose schedule is being edited.
  const [toEdit, setToEdit] = useState<NamedRound>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ScheduleDraft>(EMPTY_SCHEDULE);
  const [editError, setEditError] = useState<string>();

  const reschedule = useMutation({
    mutationFn: ({ round, when }: { round: Round; when: RoundSchedule }) =>
      api.scheduleRound(round.applicationId, round.id, when),
    onSuccess: refreshRounds,
  });

  const askToEdit = (named: NamedRound) => {
    reschedule.reset();
    setEditError(undefined);
    setToEdit(named);
    setDraft(draftOf(named.round));
    setEditing(true);
  };

  const closeEditor = () => {
    if (!reschedule.isPending) setEditing(false);
  };

  const save = () => {
    const result = scheduleOf(draft, t);

    setEditError(result.ok ? undefined : result.error);

    if (result.ok && toEdit) {
      reschedule.mutate(
        { round: toEdit.round, when: result.schedule },
        { onSuccess: () => setEditing(false) },
      );
    }
  };

  const editMessage = editError ?? (reschedule.error && errorText(reschedule.error));

  // Stryker disable next-line ArrayDeclaration: names are read only while rounds.data is set
  const names = rounds.data ? roundNames(rounds.data, t) : [];

  return (
    <section className={styles.rounds} aria-labelledby={headingId}>
      <div className={styles.header}>
        <h3 id={headingId}>{t('rounds.title')}</h3>
        <Button ref={addButton} variant="tonal" onClick={askToAdd}>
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
              <li key={round.id} className={styles.round}>
                <div className={styles.heading}>
                  <span className={styles.summary}>
                    <span>{name}</span>
                    <span className={styles.when}>{scheduleLabel(round, t)}</span>
                  </span>
                  <span className={styles.actions}>
                    <Button
                      variant="text"
                      aria-label={t('rounds.editScheduleOf', { name })}
                      onClick={() => askToEdit({ round, name })}
                    >
                      {t('rounds.editSchedule')}
                    </Button>
                    <Button
                      variant="text"
                      aria-label={t('rounds.deleteRound', { name })}
                      onClick={() => askToDelete({ round, name })}
                    >
                      {t('common.delete')}
                    </Button>
                  </span>
                </div>
                <RoundOutcome round={round} name={name} />
                <RoundRating round={round} name={name} />
                <RoundTags round={round} name={name} />
                <RoundPrep round={round} name={name} personaId={personaId} />
              </li>
            );
          })}
        </ol>
      )}
      <FormDialog
        open={adding}
        onOpenChange={(open) => {
          if (!open) closeAdder();
        }}
        title={t('rounds.addRoundTitle')}
        onSubmit={submitAdd}
        pending={add.isPending}
        returnFocusTo={addButton}
        actions={
          <>
            <Button variant="text" disabled={add.isPending} onClick={closeAdder}>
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
        {addMessage && <Alert tone="error">{addMessage}</Alert>}
      </FormDialog>
      <Dialog
        open={editing}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
        title={
          toEdit
            ? t('rounds.scheduleTitle', { name: toEdit.name })
            : // Stryker disable next-line StringLiteral: the title shows only while open, and toEdit is set before it opens
              t('rounds.scheduleTitleFallback')
        }
        description={t('rounds.scheduleDescription')}
        actions={
          <>
            <Button variant="text" disabled={reschedule.isPending} onClick={closeEditor}>
              {t('common.cancel')}
            </Button>
            <Button disabled={reschedule.isPending} onClick={save}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <ScheduleFields draft={draft} onChange={setDraft} />
        {editMessage && <Alert tone="error">{editMessage}</Alert>}
      </Dialog>
      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
        title={t('rounds.deleteTitle')}
        description={toDelete && t('rounds.deleteDescription', { name: toDelete.name })}
        actions={
          <>
            <Button variant="text" disabled={remove.isPending} onClick={closeDialog}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={remove.isPending}
              onClick={() => {
                if (toDelete) {
                  remove.mutate(toDelete.round, { onSuccess: () => setConfirming(false) });
                }
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        {remove.error && <Alert tone="error">{errorText(remove.error)}</Alert>}
      </Dialog>
    </section>
  );
}
