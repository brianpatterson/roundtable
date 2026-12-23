import {
  Document,
  HeadingLevel,
  Header,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
import i18next from 'i18next';
import { MAX_DOCUMENT_TEXT } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { CONVERTERS, MAX_IMPORT_BYTES, readImportFile } from './import-file';

const t = () => i18next.getFixedT(null, 'personas');

const read = (file: File) => readImportFile(file, t());

const fileOf = (name: string, content: BlobPart | BlobPart[]) =>
  new File(Array.isArray(content) ? content : [content], name);

const bytes = (...values: number[]) => new Uint8Array(values);

/** `text` as UTF-16 code units in the given byte order, with no mark. */
const utf16 = (text: string, order: 'le' | 'be') =>
  new Uint8Array(
    [...text].flatMap((character) => {
      const unit = character.charCodeAt(0);
      const pair = [unit & 0xff, unit >> 8];

      return order === 'le' ? pair : pair.reverse();
    }),
  );

const docxFile = async (name = 'resume.docx') => {
  const document = new Document({
    sections: [
      {
        headers: { default: new Header({ children: [new Paragraph('In the page header')] }) },
        children: [
          new Paragraph({ text: 'Ada Lovelace', heading: HeadingLevel.HEADING_1 }),
          new Paragraph({ children: [new TextRun({ text: 'Analyst', bold: true })] }),
          new Paragraph({ text: 'Notes on the Engine', bullet: { level: 0 } }),
          new Paragraph({ text: 'First program', bullet: { level: 0 } }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('Skill')] }),
                  new TableCell({ children: [new Paragraph('Years')] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('Mathematics')] }),
                  new TableCell({ children: [new Paragraph('20')] }),
                ],
              }),
            ],
          }),
        ],
      },
    ],
  });

  return fileOf(name, await Packer.toArrayBuffer(document));
};

describe('readImportFile: which files', () => {
  it.each(['resume.pdf', 'resume', 'resume.md.exe', 'notes.markdown'])(
    'refuses %s',
    async (name) => {
      expect(await read(fileOf(name, '# Ada'))).toEqual({
        ok: false,
        message: 'Choose a .docx, .md or .txt file.',
      });
    },
  );

  it.each(['resume.md', 'resume.txt', 'RESUME.MD', 'Resume.Txt'])(
    'reads %s as text',
    async (name) => {
      expect(await read(fileOf(name, '# Ada'))).toEqual({
        ok: true,
        text: '# Ada',
        fromDocx: false,
      });
    },
  );

  it('reads an upper-case .DOCX through Word’s converter', async () => {
    const result = await read(await docxFile('Resume.DOCX'));

    expect(result).toMatchObject({ ok: true, fromDocx: true });
  });

  it('refuses a file over 5 MB, and reads one of exactly 5 MB', async () => {
    const over = fileOf('big.txt', new Uint8Array(MAX_IMPORT_BYTES + 1).fill(0x61));

    expect(MAX_IMPORT_BYTES).toBe(5 * 1024 * 1024);
    expect(await read(over)).toEqual({ ok: false, message: 'This file is over 5 MB.' });

    // Refused for its length as a Document, not its size.
    const exact = fileOf('big.txt', new Uint8Array(MAX_IMPORT_BYTES).fill(0x61));

    expect(await read(exact)).toEqual({
      ok: false,
      message: `This file has more than ${MAX_DOCUMENT_TEXT.toLocaleString('en')} characters.`,
    });
  });

  it('refuses a file of another type before reading its size', async () => {
    const big = fileOf('big.pdf', new Uint8Array(MAX_IMPORT_BYTES + 1));

    expect(await read(big)).toMatchObject({ message: 'Choose a .docx, .md or .txt file.' });
  });
});

describe('readImportFile: text files', () => {
  it('drops a UTF-8 byte-order mark', async () => {
    const file = fileOf('a.txt', [bytes(0xef, 0xbb, 0xbf), 'Café']);

    expect(await read(file)).toMatchObject({ text: 'Café' });
  });

  it('decodes UTF-16 little-endian behind its mark, the mark dropped', async () => {
    const file = fileOf('a.txt', [bytes(0xff, 0xfe), utf16('Café', 'le')]);

    expect(await read(file)).toMatchObject({ text: 'Café' });
  });

  it('decodes UTF-16 big-endian behind its mark, the mark dropped', async () => {
    const file = fileOf('a.txt', [bytes(0xfe, 0xff), utf16('Café', 'be')]);

    expect(await read(file)).toMatchObject({ text: 'Café' });
  });

  it('gives only \\n for CRLF and lone CR line endings', async () => {
    const file = fileOf('a.txt', 'One\r\nTwo\rThree\nFour');

    expect(await read(file)).toMatchObject({ text: 'One\nTwo\nThree\nFour' });
  });

  it('counts the length after the line endings are normalized', async () => {
    // MAX_DOCUMENT_TEXT characters once each \r\n is one \n.
    const file = fileOf('a.txt', 'a\r\n'.repeat(MAX_DOCUMENT_TEXT / 2));

    expect(await read(file)).toMatchObject({ ok: true });
  });

  it.each([
    ['empty', ''],
    ['only blank', ' \n\t\r\n '],
  ])('refuses a file that is %s', async (_, content) => {
    expect(await read(fileOf('a.md', content))).toEqual({
      ok: false,
      message: 'This file has no text.',
    });
  });

  it('refuses a file longer than a Document can be, saying the limit', async () => {
    const file = fileOf('a.md', 'a'.repeat(MAX_DOCUMENT_TEXT + 1));

    expect(await read(file)).toEqual({
      ok: false,
      message: 'This file has more than 50,000 characters.',
    });
    expect(await read(fileOf('a.md', 'a'.repeat(MAX_DOCUMENT_TEXT)))).toMatchObject({ ok: true });
  });

  it('refuses a file holding a NUL', async () => {
    expect(await read(fileOf('a.txt', 'Ada\0Lovelace'))).toEqual({
      ok: false,
      message: "This file isn't a text document.",
    });
  });
});

describe('readImportFile: Word files', () => {
  it('converts a .docx to Markdown, leaving its page header out', async () => {
    const result = await read(await docxFile());

    expect(result).toEqual({
      ok: true,
      text:
        '# Ada Lovelace\n\n**Analyst**\n\n' +
        '-   Notes on the Engine\n-   First program\n\n' +
        '| Skill | Years |\n| --- | --- |\n| Mathematics | 20 |',
      fromDocx: true,
    });
  });

  it('says a file Word’s converter can’t open couldn’t be opened', async () => {
    expect(await read(fileOf('resume.docx', 'not a zip'))).toEqual({
      ok: false,
      message: "Couldn't open this file.",
    });
  });

  // What a chunk's `import()` does in a tab open across a deploy: the old chunk is gone.
  const chunkGone = () =>
    Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

  it.each([
    ['Word’s converter', { mammoth: chunkGone }],
    ['the HTML-to-Markdown converter', { htmlToMarkdown: chunkGone }],
  ])('says to reload, not that the file is bad, when %s won’t load', async (_, failing) => {
    const converters = { ...CONVERTERS, ...failing };

    expect(await readImportFile(await docxFile(), t(), converters)).toEqual({
      ok: false,
      message: "Couldn't load this. Reload the page.",
    });
  });
});
