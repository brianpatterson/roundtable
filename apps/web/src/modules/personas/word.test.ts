import { describe, expect, it } from 'vitest';
import { unzipText } from '../../shared/testing/unzip';
import { toWord, type PrintSizes } from './word';

// jsdom has no stylesheets, so the sizes are given here; the browser test reads the real ones.
const SIZES: PrintSizes = {
  fontFamily: 'Arial',
  fontSizeBody: 11,
  lineHeightBody: 14,
  fontSizeName: 20,
  fontSizeSection: 13,
  fontSizeSubsection: 12,
  spaceBlock: 4,
  spaceSection: 10,
  spaceSubsection: 6,
  spaceListItem: 1,
  indentList: 14,
};

const TEXT = [
  '# Ada Lovelace',
  '',
  '## Experience',
  '',
  '### Analyst',
  '',
  '#### Notes',
  '',
  'Wrote the *first* program, on **paper**, see [my site](https://example.com).',
  '',
  '![a *portrait*](https://example.com/x.png)',
  '',
  '- Analytical Engine',
  '  - Difference Engine',
  '- Notes',
  '',
  '3. Translate',
  '4. Annotate',
  '',
  '> The engine weaves algebra.',
  '',
  'Uses `Note G` and:',
  '',
  '```js',
  'v1 = v2 * v3',
  'v4 = v1',
  '```',
  '',
  '---',
  '',
  '| Year | Role |',
  '| ---- | ---- |',
  '| 1843 | Author |',
  '| 1852 | Mathematician |',
].join('\n');

const documentXml = async (text: string, paperSize: 'letter' | 'a4' = 'letter') => {
  const blob = await toWord(text, paperSize, SIZES);

  return unzipText(new Uint8Array(await blob.arrayBuffer()), 'word/document.xml');
};

const stylesXml = async (text: string) => {
  const blob = await toWord(text, 'letter', SIZES);

  return unzipText(new Uint8Array(await blob.arrayBuffer()), 'word/styles.xml');
};

const numberingXml = async (text: string) => {
  const blob = await toWord(text, 'letter', SIZES);

  return unzipText(new Uint8Array(await blob.arrayBuffer()), 'word/numbering.xml');
};

/** Each paragraph of the XML, with its style and its text. */
const paragraphs = (xml: string) =>
  [...xml.matchAll(/<w:p>([\s\S]*?)<\/w:p>|<w:p [^>]*>([\s\S]*?)<\/w:p>/g)].map((match) => {
    const body = match[1] ?? match[2] ?? '';

    return {
      style: /<w:pStyle w:val="([^"]+)"/.exec(body)?.[1],
      text: [...body.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(([, t]) => t).join(''),
      body,
    };
  });

describe('toWord', () => {
  it('makes #, ## and ### Heading 1, 2 and 3, and deeper headings Heading 3', async () => {
    const styled = paragraphs(await documentXml(TEXT)).filter((p) =>
      p.style?.startsWith('Heading'),
    );

    expect(styled.map((p) => [p.style, p.text])).toEqual([
      ['Heading1', 'Ada Lovelace'],
      ['Heading2', 'Experience'],
      ['Heading3', 'Analyst'],
      ['Heading3', 'Notes'],
    ]);
  });

  it('styles the headings with the print sizes, bold, and the body in Arial at its size', async () => {
    const styles = await stylesXml(TEXT);

    const style = (id: string) =>
      new RegExp(`<w:style [^>]*w:styleId="${id}"[^>]*>([\\s\\S]*?)</w:style>`).exec(styles)?.[1];

    // Half-points: 20pt is 40.
    expect(style('Heading1')).toMatch(/<w:b\/>[\s\S]*<w:sz w:val="40"\/>/);
    expect(style('Heading2')).toContain('<w:sz w:val="26"/>');
    expect(style('Heading3')).toContain('<w:sz w:val="24"/>');
    expect(styles).toMatch(/<w:docDefaults>[\s\S]*w:ascii="Arial"[\s\S]*<w:sz w:val="22"\/>/);
  });

  it('keeps bold and italic as run formatting, and links and images as their text', async () => {
    const xml = await documentXml(TEXT);
    const body = paragraphs(xml).find((p) => p.text.startsWith('Wrote the'));

    expect(body?.text).toBe('Wrote the first program, on paper, see my site.');
    expect(body?.body).toMatch(/<w:i\/>[\s\S]*?<w:t[^>]*>first<\/w:t>/);
    expect(body?.body).toMatch(/<w:b\/>[\s\S]*?<w:t[^>]*>paper<\/w:t>/);
    expect(paragraphs(xml).map((p) => p.text)).toContain('a portrait');
    expect(xml).not.toContain('w:hyperlink');
    expect(xml).not.toContain('example.com');
    expect(xml).not.toContain('<w:drawing');
  });

  it('makes a soft line break a space and a hard one a line break', async () => {
    const soft = paragraphs(await documentXml('one\ntwo')).find((p) => p.text !== '');
    const hard = paragraphs(await documentXml('one  \ntwo')).find((p) => p.text !== '');

    expect(soft?.text).toBe('one two');
    expect(soft?.body).not.toContain('<w:br/>');
    expect(hard?.text).toBe('onetwo');
    expect(hard?.body).toContain('<w:br/>');
  });

  it('makes lists real Word lists, nested levels kept, a numbered one from its start', async () => {
    const xml = await documentXml(TEXT);

    const listed = paragraphs(xml)
      .filter((p) => p.body.includes('<w:numPr>'))
      .map((p) => [p.text, /<w:ilvl w:val="(\d)"/.exec(p.body)?.[1]]);

    expect(listed).toEqual([
      ['Analytical Engine', '0'],
      ['Difference Engine', '1'],
      ['Notes', '0'],
      ['Translate', '0'],
      ['Annotate', '0'],
    ]);

    const numbering = await numberingXml(TEXT);

    expect(numbering).toMatch(/<w:numFmt w:val="bullet"\/>/);
    expect(numbering).toMatch(
      /<w:lvl w:ilvl="0"[^>]*><w:start w:val="3"\/><w:numFmt w:val="decimal"\/>/,
    );
  });

  it('indents a blockquote, and writes code in Courier New', async () => {
    const all = paragraphs(await documentXml(TEXT));
    const quote = all.find((p) => p.text === 'The engine weaves algebra.');
    const code = all.find((p) => p.text.startsWith('v1 = v2'));
    const inline = all.find((p) => p.text.startsWith('Uses'));

    // 14pt is 280 twips.
    expect(quote?.body).toContain('<w:ind w:left="280"/>');
    expect(code?.text).toBe('v1 = v2 * v3v4 = v1');
    expect(code?.body).toContain('w:ascii="Courier New"');
    expect(code?.body).toContain('<w:br/>');
    expect(inline?.body).toMatch(/w:ascii="Courier New"[\s\S]*?<w:t[^>]*>Note G<\/w:t>/);
  });

  it('makes --- a paragraph with a bottom border', async () => {
    const xml = await documentXml('above\n\n---\n\nbelow');

    expect(xml).toMatch(/<w:pBdr><w:bottom w:val="single"[^>]*\/><\/w:pBdr>/);
  });

  it('makes a table a Word table, its first row the header', async () => {
    const xml = await documentXml(TEXT);
    const rows = [...xml.matchAll(/<w:tr>([\s\S]*?)<\/w:tr>/g)].map(([, row]) => row ?? '');

    expect(rows.map((row) => paragraphs(row).map((p) => p.text))).toEqual([
      ['Year', 'Role'],
      ['1843', 'Author'],
      ['1852', 'Mathematician'],
    ]);
    expect(rows[0]).toContain('<w:tblHeader/>');
    expect(rows[1]).not.toContain('<w:tblHeader/>');
  });

  it.each([
    ['letter', 12240, 15840],
    ['a4', 11906, 16838],
  ] as const)('sets the page for %s in twips, with its margins', async (size, width, height) => {
    const xml = await documentXml('# Ada', size);

    expect(xml).toContain(`<w:pgSz w:w="${width}" w:h="${height}"`);
    expect(xml).toMatch(
      /<w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"[^>]*\/>/,
    );
  });

  it('writes an empty Document as one empty paragraph', async () => {
    const xml = await documentXml('');

    const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? '';

    expect(body.match(/<w:p[\s/>]/g)).toHaveLength(1);
    expect(body).not.toContain('<w:t');
  });
});
