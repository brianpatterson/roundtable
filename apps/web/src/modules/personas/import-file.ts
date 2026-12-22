import type { TFunction } from 'i18next';
import { MAX_DOCUMENT_TEXT } from '@roundtable/contract';
import { loadHtmlToMarkdown } from './html-to-markdown';

// Import (GLOSSARY.md, ADR-0126): a file picked for a draft, read in the browser and converted to
// Markdown. Nothing of the file leaves the user's machine until it's Markdown.

/** The largest file Import reads: 5 MB. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** The file as Markdown, and whether it came from Word; or, refused, why. */
export type ImportFileResult =
  | { readonly ok: true; readonly text: string; readonly fromDocx: boolean }
  | { readonly ok: false; readonly message: string };

type Refused = Extract<ImportFileResult, { ok: false }>;

type T = TFunction<'personas'>;

const refuse = (message: string): Refused => ({ ok: false, message });

const decode = (encoding: string, bytes: Uint8Array) => new TextDecoder(encoding).decode(bytes);

/**
 * A `.md` or `.txt` file's text: UTF-8 unless a byte-order mark says UTF-16 (Notepad's "Unicode"),
 * the mark dropped either way.
 */
function decodeText(bytes: Uint8Array): string {
  const [first, second, third] = bytes;

  if (first === 0xef && second === 0xbb && third === 0xbf)
    return decode('utf-8', bytes.subarray(3));

  if (first === 0xff && second === 0xfe) return decode('utf-16le', bytes.subarray(2));

  if (first === 0xfe && second === 0xff) return decode('utf-16be', bytes.subarray(2));

  return decode('utf-8', bytes);
}

type Read<A> = { readonly ok: true; readonly value: A } | Refused;

/** A converter's chunk (`import()`), or `common.loadFailed` if it wouldn't load. */
async function load<A>(chunk: () => Promise<A>, t: T): Promise<Read<A>> {
  try {
    return { ok: true, value: await chunk() };
  } catch {
    return refuse(t('common.loadFailed'));
  }
}

// mammoth's module is the converter itself (`export =`).
type Mammoth = typeof import('mammoth');

/** How Import loads its converters, each in a chunk of its own (ADR-0126). */
export interface ImportConverters {
  readonly mammoth: () => Promise<Mammoth>;
  readonly htmlToMarkdown: () => Promise<(html: string) => string>;
}

/** The app's own converters, loaded on first use. */
export const CONVERTERS: ImportConverters = {
  mammoth: async () => (await import('mammoth')).default,
  htmlToMarkdown: loadHtmlToMarkdown,
};

/**
 * A `.docx` file as Markdown: mammoth makes HTML of it (Word's headers and footers aren't read,
 * nor pictures), and the shared configuration (`html-to-markdown.ts`) makes that Markdown.
 */
async function readDocx(file: File, t: T, converters: ImportConverters): Promise<Read<string>> {
  const loaded = await load(converters.mammoth, t);

  if (!loaded.ok) return loaded;

  const mammoth = loaded.value;
  let html: string;

  try {
    const result = await mammoth.convertToHtml(
      { arrayBuffer: await file.arrayBuffer() },
      // A picture is left out rather than read: only its alt text would be kept.
      { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) },
    );

    html = result.value;
  } catch {
    return refuse(t('importFile.unreadable'));
  }

  const toMarkdown = await load(converters.htmlToMarkdown, t);

  if (!toMarkdown.ok) return toMarkdown;

  return { ok: true, value: toMarkdown.value(html) };
}

/**
 * Reads `file` for Import, or says why it's refused; it never throws for a file it refuses. Its
 * extension decides how (`.md` and `.txt` as text, `.docx` through mammoth), then its size; the
 * text's line endings become `\n`, as the editor's would, before it's checked for being empty, too
 * long for a Document, or not text at all (a NUL). `converters` are the app's own unless a test
 * gives one that fails to load.
 */
export async function readImportFile(
  file: File,
  t: T,
  converters: ImportConverters = CONVERTERS,
): Promise<ImportFileResult> {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase();

  if (extension !== 'docx' && extension !== 'md' && extension !== 'txt')
    return refuse(t('importFile.wrongType'));

  if (file.size > MAX_IMPORT_BYTES) return refuse(t('importFile.tooBig'));

  const fromDocx = extension === 'docx';
  let read: string;

  if (fromDocx) {
    const docx = await readDocx(file, t, converters);

    if (!docx.ok) return docx;

    read = docx.value;
  } else {
    read = decodeText(new Uint8Array(await file.arrayBuffer()));
  }

  const text = read.replace(/\r\n?/g, '\n');

  if (text.trim() === '') return refuse(t('importFile.empty'));

  if (text.length > MAX_DOCUMENT_TEXT)
    return refuse(t('importFile.tooLong', { max: MAX_DOCUMENT_TEXT }));

  if (text.includes('\0')) return refuse(t('importFile.notText'));

  return { ok: true, text, fromDocx };
}
