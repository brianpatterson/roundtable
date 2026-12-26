import type { ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Application, ApplicationStatus } from '@roundtable/contract';
import { Alert, Button, Dialog } from '../../design-system';
import { useDialog, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { usePendingOnOpen, useReadPending } from './documents-list';
import { useChangeStatus } from './queries';

// Sending an Application deletes the Suggestions still pending on its Forks (ADR-0124), so every
// send from its page asks first while any wait. The rule is decided here: the Next step and the
// status menu send through `useSend`, which asks with a confirm; I already applied has a dialog of
// its own (ADR-0130) and shows `useUnreviewedWarning` inside it. Both read the count through the
// Documents list.

/** What the confirm asks about: the status to send, and how many Suggestions wait (null: unknown). */
interface Unreviewed {
  readonly status: ApplicationStatus;
  readonly count: number | null;
  readonly returnFocusTo: RefObject<HTMLElement | null> | undefined;
}

/** Sending from the application page, as `useSend` answers it. */
export interface Send {
  /**
   * Sets the status: at once unless it leaves saved while Suggestions wait (or may: the count
   * couldn't be read), which opens the confirm first. The status it has already sends nothing.
   */
  readonly send: (status: ApplicationStatus) => Promise<void>;
  /** The confirm: render it once, outside any `<form>`. */
  readonly dialog: ReactNode;
}

/**
 * Sending `application` (ADR-0124): only a send that leaves saved asks, and only after reading the
 * pending count fresh. A send at once shows its failure in the shell's snackbar; one confirmed shows
 * it in the confirm, which stays open. The confirm returns focus to `returnFocusTo` as it was when
 * `send` was called (ADR-0109), and the caller renders `dialog`.
 */
export function useSend(
  application: Pick<Application, 'id' | 'status'>,
  { returnFocusTo }: { readonly returnFocusTo?: RefObject<HTMLElement | null> } = {},
): Send {
  const changeStatus = useChangeStatus(application.id);
  const readPending = useReadPending(application.id);

  const confirm = useDialog<Unreviewed>((dialog) => (
    <ConfirmUnreviewed dialog={dialog} applicationId={application.id} />
  ));

  const send = async (status: ApplicationStatus) => {
    if (status === application.status) return;

    if (application.status !== 'saved') {
      changeStatus.mutate({ status });

      return;
    }

    const count = await readPending();

    if (count === 0) changeStatus.mutate({ status });
    else confirm.open({ status, count, returnFocusTo });
  };

  return { send, dialog: confirm.dialog };
}

/**
 * The warning I already applied's dialog shows while Suggestions wait on Application `id`'s Forks,
 * read again as the dialog opens (the cached count answers meanwhile, since a send in that window
 * still deletes them); undefined while none wait or none are known yet.
 */
export function useUnreviewedWarning(id: string): string | undefined {
  const { t } = useTranslation('applications');
  const pending = usePendingOnOpen(id);

  if (pending === undefined) return undefined;

  if (pending === null) return t('unreviewedSuggestions.warningUnknown');

  return pending > 0 ? t('unreviewedSuggestions.warning', { count: pending }) : undefined;
}

/**
 * The confirm before a send while Suggestions wait: "2 suggestions haven't been reviewed. Apply
 * anyway?", or "Change status anyway?" for a status other than applied. Confirming sends the
 * status; a failure shows here, and the dialog stays open.
 */
function ConfirmUnreviewed({
  dialog,
  applicationId,
}: {
  readonly dialog: DialogState<Unreviewed>;
  readonly applicationId: string;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const changeStatus = useChangeStatus(applicationId, { showsError: true });
  const { status, count, returnFocusTo } = dialog.subject;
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
