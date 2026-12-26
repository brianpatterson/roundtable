import { useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_RATING_NOTE, type Round, type RoundRating as Rating } from '@roundtable/contract';
import { Alert, Button, Dialog, Select, TextArea } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { roundsQueryKey } from './queries';
import styles from './Rounds.module.css';

// A Round's Self-rating (GLOSSARY.md): the user's own score for it, 1 (went badly) to 5 (went
// well), with a note on what went wrong. Both are optional, and saving replaces both.

/** The Self-rating picker's choices, in the order it lists them; their labels are in `en.ts`. */
const RATING_CHOICES = ['none', '1', '2', '3', '4', '5'] as const;

export type RatingChoice = (typeof RATING_CHOICES)[number];

const choiceOf = (selfRating: number | null): RatingChoice =>
  RATING_CHOICES.find((choice) => choice === String(selfRating)) ?? 'none';

/** What the dialog asks the API for: only what's set, so a cleared field is left out. */
const ratingOf = (choice: RatingChoice, note: string): Rating => ({
  ...(choice !== 'none' && { selfRating: Number(choice) }),
  ...(note.trim() && { ratingNote: note }),
});

/** What a Round's Self-rating reads as: `Self-rating: 4 of 5`, or "Not rated yet". */
export const ratingLabel = (
  { selfRating }: Pick<Round, 'selfRating'>,
  t: TFunction<'applications'>,
) =>
  selfRating === null ? t('roundRating.notRated') : t('roundRating.rating', { rating: selfRating });

/** The Round's Self-rating and note as the list shows them, with a button to change them. */
export function RoundRating({ round, name }: { round: Round; name: string }) {
  const { t } = useTranslation('applications');
  const rate = useDialog((dialog) => <RateRound dialog={dialog} round={round} name={name} />);
  const rated = round.selfRating !== null || round.ratingNote !== null;

  return (
    <div role="group" aria-label={t('roundRating.group', { name })} className={styles.rating}>
      <div className={styles.ratingLine}>
        <span>{ratingLabel(round, t)}</span>
        <Button
          variant="text"
          aria-label={
            rated ? t('roundRating.editRatingOf', { name }) : t('roundRating.rateName', { name })
          }
          onClick={rate.open}
        >
          {rated ? t('roundRating.editRating') : t('roundRating.rate')}
        </Button>
      </div>
      {round.ratingNote !== null && <p className={styles.note}>{round.ratingNote}</p>}
      {rate.dialog}
    </div>
  );
}

/**
 * The dialog that sets the Round's Self-rating and note, opened on what it has: from the list, or
 * from the Next step, which says where focus goes when it closes (`returnFocusTo`).
 */
export function RateRound({
  dialog,
  round,
  name,
  returnFocusTo,
}: {
  readonly dialog: DialogState<void>;
  readonly round: Round;
  readonly name: string;
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [choice, setChoice] = useState<RatingChoice>(() => choiceOf(round.selfRating));
  const [note, setNote] = useState(round.ratingNote ?? '');

  const save = useDialogMutation(dialog, {
    mutationFn: (rating: Rating) => api.rateRound(round.applicationId, round.id, rating),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: roundsQueryKey(round.applicationId) }),
  });

  const tooLong = note.length > MAX_RATING_NOTE;

  const ratingOptions = RATING_CHOICES.map((value) => ({
    value,
    label: t(`roundRating.choice.${value}`),
  }));

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('roundRating.rateName', { name })}
      description={t('roundRating.description')}
      pending={save.isPending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={save.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={save.isPending || tooLong}
            onClick={() => save.mutate(ratingOf(choice, note))}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Select
        label={t('roundRating.selfRating')}
        options={ratingOptions}
        value={choice}
        onValueChange={setChoice}
      />
      <TextArea
        label={t('roundRating.whatWentWrong')}
        description={t('roundRating.noteLimit', { max: MAX_RATING_NOTE })}
        value={note}
        error={
          tooLong
            ? t('roundRating.noteTooLong', { count: note.length, max: MAX_RATING_NOTE })
            : null
        }
        onChange={(e) => setNote(e.target.value)}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </Dialog>
  );
}
