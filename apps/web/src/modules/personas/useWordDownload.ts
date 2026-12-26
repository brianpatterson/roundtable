import { useMutation } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentKind } from '@roundtable/contract';
import type { PaperSize } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useAccountName, usePreferences } from '../identity';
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
 * Saves `blob` as a file named `name`: the one way a Document downloads, through an object URL and
 * a link that's clicked and gone. The URL is let go once the click has started the download.
 */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');

  link.href = url;
  link.download = name;
  window.document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** What `useWordDownload` answers. */
export interface WordDownload {
  /** Whether a download can start: once the Paper size is known (Letter, if it failed to load). */
  readonly ready: boolean;
  /** Whether a download is running. */
  readonly running: boolean;
  /** Why the last download failed, in personas' words, until the next starts; else null. */
  readonly error: string | null;
  /** Downloads `text` as a Word file; does nothing before it's ready or while one runs. */
  readonly download: (text: string) => void;
}

/**
 * Downloading a Document as Word, as Export, the preview and Submit do: the text as given, at the
 * account's Paper size, in a file named with the account's name, `kind` and `company`
 * (`useDocumentNames().fileName`). The writer loads on first use (`wordWriter`); a second download
 * while one runs starts nothing. `onError` hears why one failed, as `error` says it. Reads the
 * account's name, so only for the signed-in tree inside `AuthGate`.
 */
export function useWordDownload({
  kind,
  company,
  wordWriter = loadWordWriter,
  onError,
}: {
  readonly kind: DocumentKind;
  /** The Application's company, which the file is named with. */
  readonly company?: string;
  /** What loads the Word writer: `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter?: () => Promise<WordWriter>;
  readonly onError?: (error: string) => void;
}): WordDownload {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const names = useDocumentNames();
  const account = useAccountName();
  const { paperSize } = usePreferences();
  // Set by the click itself, so a second click before React renders the first still waits.
  const running = useRef(false);

  const describe = (error: Error) =>
    error instanceof WordWriterUnloaded ? t('common.loadFailed') : errorText(error);

  const word = useMutation({
    mutationFn: async ({
      text,
      size,
      fileName,
    }: {
      text: string;
      size: PaperSize;
      fileName: string;
    }) => {
      let writer: WordWriter;

      try {
        writer = await wordWriter();
      } catch {
        throw new WordWriterUnloaded();
      }

      saveFile(await writer.toWord(text, size, writer.readPrintSizes()), fileName);
    },
    onError: (error) => onError?.(describe(error)),
    onSettled: () => {
      running.current = false;
    },
  });

  return {
    ready: paperSize !== undefined,
    running: word.isPending,
    error: word.error ? describe(word.error) : null,
    download: (text) => {
      if (paperSize === undefined || running.current) return;

      running.current = true;
      word.mutate({
        text,
        size: paperSize,
        fileName: names.fileName({ account, kind, company }, 'docx'),
      });
    },
  };
}
