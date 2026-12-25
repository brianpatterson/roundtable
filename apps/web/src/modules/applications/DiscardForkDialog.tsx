import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ApplicationDocument, DocumentKind } from '@roundtable/contract';
import { Alert, Button, Dialog } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { useDocumentNames } from '../personas';
import { applicationDocumentsQueryKey, forkQueryKey, suggestionsQueryKey } from './queries';

/**
 * Discard's confirm for an Application's Fork of `kind` (GLOSSARY.md): on confirm it deletes the
 * Fork, marks it as having no pending Suggestions in the cached list of what the Application sends,
 * then calls `onDiscarded` (which may navigate away) before dropping it from the cache, so no page
 * that showed it reads it again (its Suggestions with it), and refreshes that list. The dialog
 * waits for the answer and shows a failure in place.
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
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const name = useDocumentNames().kindInSentence(kind);

  const discard = useMutation({
    mutationFn: () => api.discardFork(applicationId, kind),
    onSuccess: async () => {
      // The application's page asks for a Fork, and its Suggestions, only while the list names it
      // with some pending: until the list is asked again, the one it holds says none are, so
      // neither is asked for again, on the page open now or the one `onDiscarded` opens.
      queryClient.setQueryData<readonly ApplicationDocument[]>(
        applicationDocumentsQueryKey(applicationId),
        (documents) =>
          documents?.map((document) =>
            document.kind === kind && document.source === 'fork'
              ? { ...document, fork: { ...document.fork, pendingSuggestions: 0 } }
              : document,
          ),
      );
      await onDiscarded();
      queryClient.removeQueries({
        queryKey: forkQueryKey(applicationId, kind),
        // Stryker disable next-line BooleanLiteral: the only key extending the Fork's is its Suggestions', removed next anyway
        exact: true,
      });
      // Its Suggestions went with it: a Fork tailored again never shows the old one's cards.
      queryClient.removeQueries({
        queryKey: suggestionsQueryKey(applicationId, kind),
        // Stryker disable next-line BooleanLiteral: no query key extends the Suggestions', so a prefix match removes the same one
        exact: true,
      });
      // What the Application sends of this kind is its Persona's again.
      await queryClient.invalidateQueries({
        queryKey: applicationDocumentsQueryKey(applicationId),
        // Stryker disable next-line BooleanLiteral: no query key extends the Documents', so a prefix match refreshes the same one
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
      title={t('discardForkDialog.title', { document: name })}
      description={t('discardForkDialog.description', { document: name })}
      actions={
        <>
          <Button variant="text" disabled={discard.isPending} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={discard.isPending}
            onClick={() => {
              if (!discard.isPending) discard.mutate();
            }}
          >
            {t('common.discard')}
          </Button>
        </>
      }
    >
      {discard.error && <Alert tone="error">{errorText(discard.error)}</Alert>}
    </Dialog>
  );
}
