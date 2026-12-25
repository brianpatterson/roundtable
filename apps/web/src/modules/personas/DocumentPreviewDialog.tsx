import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, PagedDocument, PreviewDialog } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { usePreferences } from '../identity';
import styles from './DocumentPreviewDialog.module.css';
import { useDocumentNames } from './documents';
import { useLatestText, type LatestTextSource } from './useDraft';

/**
 * A Document as it will be sent, in a dialog (the design system's `PreviewDialog`): the text of
 * `source`, the Fork's or the Persona's draft, as the pages it prints on at the account's Paper
 * size. Pending Suggestions aren't in it, and its description says so. The text is read again as
 * it opens (`useLatestText`, mounted only while it's open), so "Loading…" or the error shows in
 * place of the pages until then; a Paper size that failed to load shows its error, and the pages
 * at Letter. `actions` go before Close. The browser's own Print prints its pages.
 */
export function DocumentPreviewDialog({
  open,
  onOpenChange,
  source,
  actions,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly source: LatestTextSource;
  /** What else can be done with it, before Close. */
  readonly actions?: ReactNode;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();

  return (
    <PreviewDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('documentPreviewDialog.title', { document: names.kind(source.kind) })}
      description={t('documentPreviewDialog.description')}
      actions={
        <>
          {actions}
          <Button variant="text" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      {open && <Preview source={source} />}
    </PreviewDialog>
  );
}

/** The latest text's pages, or why there are none yet. */
function Preview({ source }: { readonly source: LatestTextSource }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const names = useDocumentNames();
  const latest = useLatestText(source);
  const { paperSize, error } = usePreferences();

  if (latest.state === 'loading') return <p className={styles.line}>{t('common.loading')}</p>;

  if (latest.state === 'failed') return <Alert tone="error">{errorText(latest.error)}</Alert>;

  return (
    <div className={styles.preview}>
      {error && <Alert tone="error">{errorText(error)}</Alert>}
      {latest.text === '' ? (
        <p className={styles.line}>
          {t('documentPreviewDialog.empty', { document: names.kindInSentence(source.kind) })}
        </p>
      ) : (
        <PagedDocument
          text={latest.text}
          paperSize={paperSize}
          label={t('documentView.pages')}
          pageLabel={(page, count) => t('documentView.page', { page, count })}
          pageCountLabel={(count) => t('documentView.pageCount', { count })}
        />
      )}
    </div>
  );
}
