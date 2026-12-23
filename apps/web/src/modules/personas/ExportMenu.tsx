import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentKind } from '@roundtable/contract';
import { Button, Menu, MenuItem, useSnackbar, type PaperSize } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useAccountName } from '../identity';
import styles from './DocumentPage.module.css';
import { useDocumentNames } from './documents';

/** The Word writer's module: `docx` and `word.ts`, in a chunk of their own. */
export type WordWriter = typeof import('./word');

/** The app's Word writer, loaded on first use (ADR-0126). */
export const loadWordWriter = (): Promise<WordWriter> => import('./word');

/** The Word writer's chunk wouldn't load (a tab open across a deploy). */
class WordWriterUnloaded extends Error {
  override name = 'WordWriterUnloaded';
}

/**
 * Saves `blob` as a file named `name`: the one way Export downloads, through an object URL and a
 * link that's clicked and gone. The URL is let go once the click has started the download.
 */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');

  link.href = url;
  link.download = name;
  window.document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Export (GLOSSARY.md), part of `DocumentView`, which prints: a Document's text as a PDF (the
 * browser's print of the copy `DocumentView` shows beside it, the page titled with the file's name
 * while the dialog is open), a Word file, or Markdown, each named with the account's name, the kind
 * and the company, if `company` is given (`useDocumentNames().fileName`). It exports `text` as
 * given, so an editor's current text, saved or not, and is off while it's empty. PDF and Word wait
 * for the Paper size; Markdown doesn't need it. Once PDF is chosen, the hint to save it as a PDF
 * shows beside the button.
 */
export function ExportMenu({
  text,
  kind,
  company,
  paperSize,
  wordWriter,
}: {
  readonly text: string;
  readonly kind: DocumentKind;
  /** The Application's company, on a Fork's page. */
  readonly company?: string;
  /** The account's Paper size, as `DocumentView` read it: undefined until it's known. */
  readonly paperSize: PaperSize | undefined;
  /** What loads the Word writer: `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const [printed, setPrinted] = useState(false);

  const printPdf = (fileName: string) => {
    const title = window.document.title;

    // The browser names the PDF after the page's title. Put back once the dialog has closed, not
    // when `print()` returns, which doesn't wait for it everywhere (iOS Safari).
    window.addEventListener(
      'afterprint',
      () => {
        window.document.title = title;
      },
      { once: true },
    );
    window.document.title = fileName;
    setPrinted(true);
    window.print();
  };

  const word = useMutation({
    mutationFn: async ({ paperSize, fileName }: { paperSize: PaperSize; fileName: string }) => {
      let writer: WordWriter;

      try {
        writer = await wordWriter();
      } catch {
        throw new WordWriterUnloaded();
      }

      download(await writer.toWord(text, paperSize, writer.readPrintSizes()), fileName);
    },
    onError: (error) => {
      showSnackbar(error instanceof WordWriterUnloaded ? t('common.loadFailed') : errorText(error));
    },
  });

  // Nothing to export: the button, off, with no menu behind it to open.
  if (text === '') {
    return (
      <Button variant="outlined" disabled>
        {t('exportMenu.export')}
      </Button>
    );
  }

  return (
    <>
      <Menu align="start" trigger={<Button variant="outlined">{t('exportMenu.export')}</Button>}>
        <ExportItems
          kind={kind}
          company={company}
          paperSize={paperSize}
          onPdf={printPdf}
          onWord={(variables) => {
            if (!word.isPending) word.mutate(variables);
          }}
          onMarkdown={(fileName) =>
            download(new Blob([text], { type: 'text/markdown;charset=utf-8' }), fileName)
          }
        />
      </Menu>
      {printed && <p className={styles.hint}>{t('exportMenu.printHint')}</p>}
    </>
  );
}

/**
 * The menu's three formats, each telling `ExportMenu` the file's name. Mounted only while the
 * menu is open, so the account's name is read only when there's something to export.
 */
function ExportItems({
  kind,
  company,
  paperSize,
  onPdf,
  onWord,
  onMarkdown,
}: {
  readonly kind: DocumentKind;
  readonly company?: string;
  readonly paperSize: PaperSize | undefined;
  /** PDF, with the page's title to print under: the file's name without its extension. */
  readonly onPdf: (title: string) => void;
  readonly onWord: (variables: { paperSize: PaperSize; fileName: string }) => void;
  readonly onMarkdown: (fileName: string) => void;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const account = useAccountName();

  const fileName = (extension: string) => names.fileName({ account, kind, company }, extension);

  return (
    <>
      <MenuItem
        disabled={paperSize === undefined}
        onClick={() => {
          if (paperSize !== undefined) onPdf(fileName('pdf').slice(0, -'.pdf'.length));
        }}
      >
        {t('exportMenu.pdf')}
      </MenuItem>
      <MenuItem
        disabled={paperSize === undefined}
        onClick={() => {
          if (paperSize !== undefined) onWord({ paperSize, fileName: fileName('docx') });
        }}
      >
        {t('exportMenu.word')}
      </MenuItem>
      <MenuItem onClick={() => onMarkdown(fileName('md'))}>{t('exportMenu.markdown')}</MenuItem>
    </>
  );
}
