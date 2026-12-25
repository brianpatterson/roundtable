import { useQueryClient } from '@tanstack/react-query';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApplicationDocument, ApplicationStatus } from '@roundtable/contract';
import type { TFunction } from 'i18next';
import { Alert, Button, Dialog } from '../../design-system';
import { api } from '../../shared/api';
import type { DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { applicationDocumentsQueryKey, useChangeStatus } from './queries';

// Sending an Application deletes the Suggestions still pending on its Forks (ADR-0124), so every
// send from its page asks first while any wait: the Next step's I applied and the status menu with
// this confirm, I already applied with a warning inside its own dialog.

/** How many Suggestions wait on the Application's Forks, of either kind. */
export const pendingSuggestions = (documents: readonly ApplicationDocument[]) =>
  documents.reduce(
    (sum, document) => sum + (document.source === 'fork' ? document.fork.pendingSuggestions : 0),
    0,
  );

/**
 * Reads Application `id`'s Documents again and answers how many Suggestions wait, or null when
 * they can't be read: the question then says some may.
 */
export function useReadPendingSuggestions(id: string) {
  const queryClient = useQueryClient();

  return async () => {
    try {
      const documents = await queryClient.fetchQuery({
        queryKey: applicationDocumentsQueryKey(id),
        queryFn: () => api.listApplicationDocuments(id),
        staleTime: 0,
      });

      return pendingSuggestions(documents);
    } catch {
      return null;
    }
  };
}

/** What the confirm asks about: the status to send, and how many Suggestions wait (null: unknown). */
export interface Unreviewed {
  readonly status: ApplicationStatus;
  readonly count: number | null;
}

/** The warning I already applied's dialog shows while Suggestions wait, or null when none do. */
export function unreviewedWarning(count: number | null, t: TFunction<'applications'>) {
  if (count === null) return t('unreviewedSuggestions.warningUnknown');

  return count > 0 ? t('unreviewedSuggestions.warning', { count }) : null;
}

/**
 * The confirm before a send while Suggestions wait: "2 suggestions haven't been reviewed. Apply
 * anyway?", or "Change status anyway?" for a status other than applied. Confirming sends the
 * status; a failure shows here, and the dialog stays open.
 */
export function ConfirmUnreviewed({
  dialog,
  applicationId,
  returnFocusTo,
}: {
  readonly dialog: DialogState<Unreviewed>;
  readonly applicationId: string;
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const changeStatus = useChangeStatus(applicationId, { showsError: true });
  const { status, count } = dialog.subject;
  const applying = status === 'applied';

  const title =
    count === null
      ? t(applying ? 'unreviewedSuggestions.applyUnknown' : 'unreviewedSuggestions.changeUnknown')
      : t(applying ? 'unreviewedSuggestions.apply' : 'unreviewedSuggestions.change', { count });

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={title}
      description={t('unreviewedSuggestions.description')}
      pending={changeStatus.isPending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={changeStatus.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={changeStatus.isPending}
            onClick={() => changeStatus.mutate({ status }, { onSuccess: dialog.close })}
          >
            {applying
              ? t('unreviewedSuggestions.applyAction')
              : t('unreviewedSuggestions.changeAction')}
          </Button>
        </>
      }
    >
      {changeStatus.error && <Alert tone="error">{errorText(changeStatus.error)}</Alert>}
    </Dialog>
  );
}
