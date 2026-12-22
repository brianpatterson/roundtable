import { useTranslation } from 'react-i18next';
import { Alert, PagedDocument, type PaperSize } from '../../design-system';
import { usePreferences } from '../identity';
import { useErrorText } from '../../shared/i18n';

/**
 * The account's Paper size for the paged preview (`usePreferences`, ADR-0126), and the alert to
 * show once on the page when it couldn't be read: the preview then uses Letter.
 */
export function usePaperSize() {
  const errorText = useErrorText();
  const { paperSize, error } = usePreferences();

  return {
    paperSize,
    alert: error ? <Alert tone="error">{errorText(error)}</Alert> : null,
  };
}

/** A Document's text as the pages it prints on, in its catalog's words. */
export function PagedPreview({
  text,
  paperSize,
}: {
  readonly text: string;
  readonly paperSize: PaperSize | undefined;
}) {
  const { t } = useTranslation('personas');

  return (
    <PagedDocument
      text={text}
      paperSize={paperSize}
      label={t('pagedPreview.pages')}
      pageLabel={(page, count) => t('pagedPreview.page', { page, count })}
      pageCountLabel={(count) => t('pagedPreview.pageCount', { count })}
    />
  );
}
