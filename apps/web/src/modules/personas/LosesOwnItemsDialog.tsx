import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { LosesOwnItems } from '@roundtable/contract';
import { Alert, Button, Dialog } from '../../design-system';
import { useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import styles from './Personas.module.css';

/** What the dialog is opened about: what would go, and the change to send again, confirmed. */
export interface LosesOwnItemsSubject {
  /** The user's own subskills and Exercises the change would make unavailable. */
  readonly lost: Pick<LosesOwnItems, 'subskills' | 'exercises'>;
  /** Sends the change again with `confirmed: true`, and settles once the page has its answer. */
  readonly confirm: () => Promise<void>;
  /** Called when the user closes it without confirming: puts back what the change showed. */
  readonly cancel: () => void;
}

/**
 * Asks before a change to a Persona (its Archetypes, or a hide) that the API answered with
 * `LosesOwnItems` (ADR-0138): it names the user's own subskills and Exercises that would become
 * unavailable. Confirming sends the change again, confirmed, and a failure shows here; Cancel and
 * Escape leave everything as it was.
 */
export function LosesOwnItemsDialog({
  dialog,
}: {
  readonly dialog: DialogState<LosesOwnItemsSubject>;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const subskillsId = useId();
  const exercisesId = useId();
  const { lost, confirm, cancel } = dialog.subject;
  const save = useDialogMutation(dialog, { mutationFn: confirm });

  const close = () => {
    cancel();
    dialog.close();
  };

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t('losesOwnItemsDialog.title')}
      description={t('losesOwnItemsDialog.description')}
      pending={save.isPending}
      actions={
        <>
          <Button variant="text" disabled={save.isPending} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {t('losesOwnItemsDialog.confirm')}
          </Button>
        </>
      }
    >
      {lost.subskills.length > 0 && (
        <>
          <h3 id={subskillsId} className={styles.dialogHeading}>
            {t('losesOwnItemsDialog.subskills')}
          </h3>
          <ul aria-labelledby={subskillsId} className={styles.lostList}>
            {lost.subskills.map((subskill) => (
              <li key={subskill.id}>{subskill.name}</li>
            ))}
          </ul>
        </>
      )}
      {lost.exercises.length > 0 && (
        <>
          <h3 id={exercisesId} className={styles.dialogHeading}>
            {t('losesOwnItemsDialog.exercises')}
          </h3>
          <ul aria-labelledby={exercisesId} className={styles.lostList}>
            {lost.exercises.map((exercise) => (
              <li key={exercise.id}>{exercise.title}</li>
            ))}
          </ul>
        </>
      )}
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </Dialog>
  );
}
