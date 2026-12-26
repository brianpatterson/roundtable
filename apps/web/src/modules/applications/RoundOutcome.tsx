import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { OUTCOMES, isInferredOutcome, type Outcome, type Round } from '@roundtable/contract';
import { Alert, Select } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { roundsQueryKey } from './queries';
import styles from './Rounds.module.css';

// A Round's Outcome (GLOSSARY.md): whether the user advanced past it. Picking one saves it at
// once, and the API records that the user set it, so an inferred one never replaces it. One the
// API inferred is marked as such (ADR-0061).

/** What a Round's Outcome reads as. An inferred one reads `Passed (inferred)`. */
export const outcomeLabel = (round: Round, t: TFunction<'applications'>) => {
  const outcome = t(`outcome.${round.outcome}`);

  return isInferredOutcome(round) ? t('roundOutcome.inferred', { outcome }) : outcome;
};

/** The Round's Outcome, as a menu that sets it. */
export function RoundOutcome({ round, name }: { round: Round; name: string }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();

  // Pending until the Rounds are fetched again, so the menu never flips back to the old Outcome.
  const save = useMutation({
    mutationFn: (outcome: Outcome) =>
      api.setRoundOutcome(round.applicationId, round.id, { outcome }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: roundsQueryKey(round.applicationId) }),
  });

  const outcomeOptions = OUTCOMES.map((outcome) => ({
    value: outcome,
    label: t(`outcome.${outcome}`),
  }));

  // An inferred Outcome reads `Passed (inferred)`, so the user can tell it from one they set.
  // Picking another sets theirs.
  const optionsFor = (shown: Round) =>
    isInferredOutcome(shown)
      ? outcomeOptions.map((option) =>
          option.value === shown.outcome ? { ...option, label: outcomeLabel(shown, t) } : option,
        )
      : outcomeOptions;

  return (
    <div role="group" aria-label={t('roundOutcome.group', { name })} className={styles.outcome}>
      <Select
        label={t('roundOutcome.label')}
        options={save.isPending ? outcomeOptions : optionsFor(round)}
        value={save.isPending ? save.variables : round.outcome}
        disabled={save.isPending}
        onValueChange={(outcome) => save.mutate(outcome)}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </div>
  );
}
