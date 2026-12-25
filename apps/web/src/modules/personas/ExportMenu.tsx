import { useTranslation } from 'react-i18next';
import type { DocumentKind } from '@roundtable/contract';
import { Button, Menu, MenuItem, useSnackbar } from '../../design-system';
import { useAccountName } from '../identity';
import { useDocumentNames } from './documents';
import { saveFile, useWordDownload, type WordWriter } from './useWordDownload';

/**
 * Export (GLOSSARY.md), part of `DocumentView`: a Document's text as a Word file (`useWordDownload`,
 * at the account's Paper size, which it waits for) or Markdown, each named with the account's name,
 * the kind and the company, if `company` is given (`useDocumentNames().fileName`). It exports
 * `text` as given, so an editor's current text, saved or not, and is off while it's empty. A Word
 * file that fails says why in a snackbar. No PDF: the browser's own Print prints the pages
 * (ADR-0131).
 */
export function ExportMenu({
  text,
  kind,
  company,
  wordWriter,
}: {
  readonly text: string;
  readonly kind: DocumentKind;
  /** The Application's company, on a Fork's page. */
  readonly company?: string;
  /** What loads the Word writer: `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('personas');

  // Nothing to export: the button, off, with no menu behind it to open.
  if (text === '') {
    return (
      <Button variant="outlined" disabled>
        {t('exportMenu.export')}
      </Button>
    );
  }

  return <Exporting text={text} kind={kind} company={company} wordWriter={wordWriter} />;
}

/**
 * The menu, once there's something to export: mounted while the text isn't empty, open or not, so
 * a Word file still being written when the menu closes is downloaded, and its failure shown.
 */
function Exporting({
  text,
  kind,
  company,
  wordWriter,
}: {
  readonly text: string;
  readonly kind: DocumentKind;
  readonly company?: string;
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('personas');
  const showSnackbar = useSnackbar();
  const names = useDocumentNames();
  const account = useAccountName();

  const word = useWordDownload({
    kind,
    company,
    wordWriter,
    onError: (error) => showSnackbar(error),
  });

  return (
    <Menu align="start" trigger={<Button variant="outlined">{t('exportMenu.export')}</Button>}>
      <MenuItem disabled={!word.ready} onClick={() => word.download(text)}>
        {t('exportMenu.word')}
      </MenuItem>
      <MenuItem
        onClick={() =>
          saveFile(
            new Blob([text], { type: 'text/markdown;charset=utf-8' }),
            names.fileName({ account, kind, company }, 'md'),
          )
        }
      >
        {t('exportMenu.markdown')}
      </MenuItem>
    </Menu>
  );
}
