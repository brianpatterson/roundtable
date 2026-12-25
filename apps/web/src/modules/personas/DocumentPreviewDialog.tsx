import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, PagedDocument, PreviewDialog } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { usePreferences } from '../identity';
import styles from './DocumentPreviewDialog.module.css';
import { useDocumentNames } from './documents';
import { useLatestText, type LatestTextSource } from './useDraft';
import { useWordDownload, type WordWriter } from './useWordDownload';

/**
 * A Document as it will be sent, in a dialog (the design system's `PreviewDialog`): the text of
 * `source`, the Fork's or the Persona's draft, as the pages it prints on at the account's Paper
 * size. Pending Suggestions aren't in it, and its description says so. The text is read again as
 * it opens (`useLatestText`, mounted only while it's open), so "Loading…" or the error shows in
 * place of the pages until then; a Paper size that failed to load shows its error, and the pages
 * at Letter. The browser's own Print prints its pages.
 *
 * Its actions are `actions`, then Download, then Close. Download saves the same text as a Word file
 * (`useWordDownload`, named with `company`), off until the text and the Paper size are known and
 * while the text is empty; why one failed shows above the pages until the next.
 */
export function DocumentPreviewDialog({
  open,
  onOpenChange,
  source,
  company,
  actions,
  wordWriter,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly source: LatestTextSource;
  /** The Application's company, which a downloaded file is named with. */
  readonly company?: string;
  /** What else can be done with it, before Download and Close. */
  readonly actions?: ReactNode;
  /** What loads the Word writer: `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  // Download's place among the actions: the content, which reads the text, renders it there.
  const [downloadSlot, setDownloadSlot] = useState<HTMLSpanElement | null>(null);

  return (
    <PreviewDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('documentPreviewDialog.title', { document: names.kind(source.kind) })}
      description={t('documentPreviewDialog.description')}
      actions={
        <>
          {actions}
          <span ref={setDownloadSlot} className={styles.download} />
          <Button variant="text" onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      {open && (
        <Preview
          source={source}
          company={company}
          wordWriter={wordWriter}
          downloadSlot={downloadSlot}
        />
      )}
    </PreviewDialog>
  );
}

/** The latest text's pages, or why there are none yet, and Download, in its slot. */
function Preview({
  source,
  company,
  wordWriter,
  downloadSlot,
}: {
  readonly source: LatestTextSource;
  readonly company?: string;
  readonly wordWriter?: () => Promise<WordWriter>;
  readonly downloadSlot: HTMLElement | null;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const names = useDocumentNames();
  const latest = useLatestText(source);
  const { paperSize, error } = usePreferences();
  const word = useWordDownload({ kind: source.kind, company, wordWriter });
  const text = latest.state === 'ready' ? latest.text : '';

  const download = (
    <Button
      variant="outlined"
      disabled={!word.ready || text === ''}
      onClick={() => word.download(text)}
    >
      {t('documentPreviewDialog.download')}
    </Button>
  );

  const content =
    latest.state === 'loading' ? (
      <p className={styles.line}>{t('common.loading')}</p>
    ) : latest.state === 'failed' ? (
      <Alert tone="error">{errorText(latest.error)}</Alert>
    ) : (
      <div className={styles.preview}>
        {error && <Alert tone="error">{errorText(error)}</Alert>}
        {word.error && <Alert tone="error">{word.error}</Alert>}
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

  return (
    <>
      {content}
      {downloadSlot && createPortal(download, downloadSlot)}
    </>
  );
}
