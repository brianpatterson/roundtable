import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { DocumentKind } from '@roundtable/contract';
import { Alert, PagedDocument, Surface } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { usePreferences } from '../identity';
import styles from './DocumentPage.module.css';
import { ExportMenu, loadWordWriter, type WordWriter } from './ExportMenu';

/**
 * A Document's text wherever it shows (a draft, a Fork, a sent Fork, a Version): the alert when
 * the account's Paper size couldn't be read (`usePreferences`, ADR-0126; the preview then uses
 * Letter), the toolbar (Export, the page's `actions`, its `status`), the page's `between`, then the
 * text as the pages it prints on, at the Paper size.
 *
 * Those pages are the copy `PagedDocument` marks to print, with the `@page` it writes, so they're
 * what Export's PDF prints. With `children` (an editor), they go in a Preview beside them, stacked
 * on a phone with the editor first, and an empty text shows a placeholder in their place; without,
 * the pages are the Text. Export is off while the text is empty: an editor's draft then has no
 * pages to print, and an empty file of any format is of no use.
 */
export function DocumentView({
  text,
  kind,
  company,
  actions,
  status,
  between,
  children,
  wordWriter = loadWordWriter,
}: {
  readonly text: string;
  /** The Document's kind, which Export names the file by. */
  readonly kind: DocumentKind;
  /** The Application's company, on a Fork's page, which Export names the file by. */
  readonly company?: string;
  /** The page's own buttons, after Export. */
  readonly actions?: ReactNode;
  /**
   * A status line at the end of the toolbar (an editor's save status), announced as it changes:
   * pass `''` rather than nothing while there's nothing to say, so the line is there before it.
   */
  readonly status?: ReactNode;
  /** What the page shows between the toolbar and the text (a Version's Compare with…). */
  readonly between?: ReactNode;
  /** The editor of `text`, beside its preview. */
  readonly children?: ReactNode;
  /** What loads Export's Word writer: `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const { paperSize, error } = usePreferences();

  const pages = (
    <PagedDocument
      text={text}
      paperSize={paperSize}
      label={t('documentView.pages')}
      pageLabel={(page, count) => t('documentView.page', { page, count })}
      pageCountLabel={(count) => t('documentView.pageCount', { count })}
    />
  );

  return (
    <>
      {error && <Alert tone="error">{errorText(error)}</Alert>}
      <div className={styles.toolbar}>
        <ExportMenu
          text={text}
          kind={kind}
          company={company}
          paperSize={paperSize}
          wordWriter={wordWriter}
        />
        {actions}
        {status !== undefined && (
          <p role="status" className={styles.status}>
            {status}
          </p>
        )}
      </div>
      {between}
      {children === undefined ? (
        <Surface as="section" aria-label={t('documentView.text')}>
          {pages}
        </Surface>
      ) : (
        <div className={styles.columns}>
          <div className={styles.editor}>{children}</div>
          <Surface as="section" aria-label={t('documentView.preview')}>
            {text === '' ? (
              <p className={styles.placeholder}>
                <Trans
                  t={t}
                  i18nKey="documentView.placeholder"
                  components={{
                    wide: <span className={styles.wide} />,
                    narrow: <span className={styles.narrow} />,
                  }}
                />
              </p>
            ) : (
              pages
            )}
          </Surface>
        </div>
      )}
    </>
  );
}
