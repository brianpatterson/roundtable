import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DocumentKind } from '@roundtable/contract';
import { Alert, Button, Dialog } from '../../design-system';
import { api } from '../../shared/api';
import { useDocumentKindNameInSentence } from '../personas';
import { applicationDocumentsQueryKey, forkQueryKey } from './queries';

/**
 * Discard's confirm for an Application's Fork of `kind` (GLOSSARY.md): on confirm it deletes the
 * Fork, then calls `onDiscarded` (which may navigate away) before dropping it from the cache, so
 * the page that showed it never reads it again, and refreshes what the Application sends. The dialog waits for the answer and shows a
 * failure in place.
 */
export function DiscardForkDialog({
  applicationId,
  kind,
  open,
  onOpenChange,
  onDiscarded,
}: {
  readonly applicationId: string;
  readonly kind: DocumentKind;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDiscarded: () => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  const name = useDocumentKindNameInSentence()(kind);

  const discard = useMutation({
    mutationFn: () => api.discardFork(applicationId, kind),
    onSuccess: async () => {
      await onDiscarded();
      queryClient.removeQueries({ queryKey: forkQueryKey(applicationId, kind), exact: true });
      // What the Application sends of this kind is its Persona's again.
      await queryClient.invalidateQueries({
        queryKey: applicationDocumentsQueryKey(applicationId),
        exact: true,
      });
    },
  });

  const close = () => {
    // Closing mid-request would hide a failure, so the dialog waits for the answer. A failure
    // shown goes with it: the next time it opens, it asks afresh.
    if (discard.isPending) return;

    discard.reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Discard the tailored ${name}?`}
      description={`This deletes this application's copy. Your Persona's ${name} is unchanged.`}
      actions={
        <>
          <Button variant="text" disabled={discard.isPending} onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={discard.isPending}
            onClick={() => {
              if (!discard.isPending) discard.mutate();
            }}
          >
            Discard
          </Button>
        </>
      }
    >
      {discard.error && <Alert tone="error">{discard.error.message}</Alert>}
    </Dialog>
  );
}
