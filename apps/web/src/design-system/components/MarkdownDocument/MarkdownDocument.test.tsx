import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import tokensCss from '../../tokens/tokens.css?raw';
import documentCss from './MarkdownDocument.module.css?raw';
import styles from './MarkdownDocument.module.css';
import {
  MarkdownDocument,
  MarkdownFrame,
  markdownTokens,
  type MarkdownToken,
} from './MarkdownDocument';

// Every token, children included, in document order.
const allTokens = (tokens: readonly MarkdownToken[]): MarkdownToken[] =>
  tokens.flatMap((token) => [token, ...allTokens(token.children ?? [])]);

describe('markdownTokens', () => {
  const text = [
    'See [my site](https://example.com), <https://example.org> and https://example.net.',
    '',
    'Me: ![a *portrait*](https://example.com/x.png)',
    '',
    '[ref][r]',
    '',
    '[r]: javascript:alert(1)',
    '',
    '```javascript:alert(1)',
    'code',
    '```',
  ].join('\n');

  it('holds no href or src attribute, and no link or image token', () => {
    const tokens = allTokens(markdownTokens(text));

    expect(tokens.filter((token) => token.attrGet('href') !== null)).toEqual([]);
    expect(tokens.filter((token) => token.attrGet('src') !== null)).toEqual([]);
    expect(tokens.map((token) => token.type)).not.toContain('link_open');
    expect(tokens.map((token) => token.type)).not.toContain('link_close');
    expect(tokens.map((token) => token.type)).not.toContain('image');
  });

  it('keeps a link’s text, and puts an image’s alt text, flattened, in its place', () => {
    const inline = markdownTokens(text).filter((token) => token.type === 'inline');

    const textOf = (token: MarkdownToken | undefined) =>
      (token?.children ?? []).map((child) => child.content).join('');

    expect(textOf(inline[0])).toBe('See my site, https://example.org and https://example.net.');
    expect(textOf(inline[1])).toBe('Me: a portrait');
    expect(inline[1]?.children?.at(-1)?.type).toBe('text');
  });

  it('empties every fence’s info string, keeping its code', () => {
    const fences = markdownTokens(text).filter((token) => token.type === 'fence');

    expect(fences.map((fence) => [fence.info, fence.content])).toEqual([['', 'code\n']]);
  });

  it('keeps raw HTML as text', () => {
    const tokens = allTokens(markdownTokens('<b>bold</b>\n\n<div>x</div>'));

    expect(tokens.map((token) => token.type)).not.toContain('html_inline');
    expect(tokens.map((token) => token.type)).not.toContain('html_block');
  });
});

const renderDocument = (text: string) => {
  render(<MarkdownDocument text={text} />);

  return screen.getByRole('article');
};

// Every attribute value on every element the document rendered.
const attributeValues = (article: HTMLElement) =>
  [...article.querySelectorAll('*')].flatMap((element) =>
    [...element.attributes].map((attribute) => attribute.value),
  );

describe('MarkdownDocument', () => {
  it('renders the Markdown inside an article', () => {
    const article = renderDocument(
      [
        '# Ada Lovelace',
        '',
        '## Experience',
        '',
        'Wrote the *first* program, on **paper**.',
        '',
        '- Analytical Engine',
        '- Notes',
        '',
        '1. Translate',
        '2. Annotate',
        '',
        '> The engine weaves algebra.',
        '',
        'Uses `Note G` and:',
        '',
        '```',
        'v1 = v2 * v3',
        '```',
        '',
        '---',
        '',
        '| Year | Role |',
        '| ---- | ---- |',
        '| 1843 | Author |',
      ].join('\n'),
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Experience' })).toBeDefined();
    expect(screen.getByText('first').tagName).toBe('EM');
    expect(screen.getByText('paper').tagName).toBe('STRONG');
    expect(screen.getAllByRole('list')).toHaveLength(2);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Analytical Engine',
      'Notes',
      'Translate',
      'Annotate',
    ]);
    expect(screen.getByText('The engine weaves algebra.').closest('blockquote')).not.toBeNull();
    expect(screen.getByText('Note G').tagName).toBe('CODE');
    expect(screen.getByText('v1 = v2 * v3').closest('pre')).not.toBeNull();
    expect(screen.getByRole('separator')).toBeDefined();
    expect(screen.getByRole('table')).toBeDefined();
    expect(screen.getByRole('columnheader', { name: 'Role' })).toBeDefined();
    expect(screen.getByRole('cell', { name: 'Author' })).toBeDefined();

    // Everything it rendered is inside the article.
    expect(article.contains(screen.getByRole('table'))).toBe(true);
  });

  it('shows raw HTML as text and creates no element from it', () => {
    const html = '<script>alert(1)</script> <img src="x" onerror="alert(1)"> <b>bold</b>';
    const article = renderDocument(html);

    expect(article.textContent).toContain(html);
    expect(article.querySelector('script, img, b')).toBeNull();
    expect(attributeValues(article)).toEqual([]);
  });

  it('shows an image as its alt text, with no img and nothing requested', () => {
    const article = renderDocument('Me: ![a *portrait*](https://example.com/x.png)');

    expect(screen.queryByRole('img')).toBeNull();
    expect(article.querySelector('img, [src]')).toBeNull();
    expect(article.textContent.trim()).toBe('Me: a portrait');
    expect(article.textContent).not.toContain('example.com');
  });

  it('shows a link, an autolink and a bare URL as plain text', () => {
    const article = renderDocument(
      'See [my site](https://example.com), <https://example.org> and https://example.net.',
    );

    expect(screen.queryByRole('link')).toBeNull();
    expect(article.querySelector('a, [href]')).toBeNull();
    expect(article.textContent.trim()).toBe(
      'See my site, https://example.org and https://example.net.',
    );
  });

  it('never puts a javascript: URL in an attribute', () => {
    const article = renderDocument(
      [
        '[click](javascript:alert(1))',
        '',
        '<javascript:alert(1)>',
        '',
        '![x](javascript:alert(1))',
        '',
        '[ref][r]',
        '',
        '[r]: javascript:alert(1)',
        '',
        '```javascript:alert(1)',
        'code',
        '```',
      ].join('\n'),
    );

    expect(article.querySelector('a, img')).toBeNull();
    expect(attributeValues(article).filter((value) => /javascript/i.test(value))).toEqual([]);
  });

  it('renders an empty article for empty text', () => {
    const article = renderDocument('');

    expect(article.childElementCount).toBe(0);
    expect(article.textContent).toBe('');
  });

  it('adds the paper look only when asked', () => {
    const { rerender } = render(<MarkdownDocument text="# Ada" />);
    const article = screen.getByRole('article');

    expect(styles.paper).toBeTruthy();
    expect([...article.classList]).toEqual([styles.document]);

    rerender(<MarkdownDocument text="# Ada" paper />);

    expect([...article.classList]).toEqual([styles.document, styles.paper]);
  });

  it('styles with the design tokens only, black on white on paper and in print', () => {
    const rules = documentCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');

    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    // No size of its own: sizes travel inside each local `font` value.
    expect(rules).not.toMatch(/(^|[\s;{])font-size\s*:|@page/m);

    const print = rules.slice(rules.indexOf('@media print'));
    const paper = rules.slice(rules.indexOf('.paper {'), rules.indexOf('@media print'));

    for (const look of [paper, print]) {
      expect(look).toContain('--doc-ink: var(--ds-color-print-ink);');
      expect(look).toContain('--doc-paper: var(--ds-color-print-paper);');
    }

    expect(tokensCss).toContain('--ds-color-print-ink: #000000;');
    expect(tokensCss).toContain('--ds-color-print-paper: #ffffff;');
  });

  it('sets the paper look from the print tokens, the same in both places', () => {
    const rules = documentCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');

    const assignments = (block: string) =>
      (block.match(/--doc-[\w-]+:[^;]+;/g) ?? []).map((line) => line.replaceAll(/\s+/g, ' '));

    const paper = assignments(
      rules.slice(rules.indexOf('.paper {'), rules.indexOf('@media print')),
    );

    const print = assignments(rules.slice(rules.indexOf('@media print')));
    const screenLook = assignments(rules.slice(0, rules.indexOf('.paper {')));

    expect(paper).not.toHaveLength(0);
    expect(print).toEqual(paper);
    // Every property the screen's look sets, the paper's sets too.
    expect(paper.map((line) => line.split(':')[0])).toEqual(
      screenLook.map((line) => line.split(':')[0]),
    );
    expect(paper.join('\n')).not.toMatch(/--ds-(type|space|font-family)\b/);
  });

  it('puts each of the paper’s spaces and indents where the print tokens say', () => {
    const rules = documentCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');
    const paper = rules.slice(rules.indexOf('.paper {'), rules.indexOf('@media print'));

    const spaces = [
      ...paper.matchAll(/(--doc-[\w-]+(?:margin|space|indent)[\w-]*):\s*([^;]+);/g),
    ].map(([, name, value]) => [name, value]);

    expect(Object.fromEntries(spaces)).toEqual({
      '--doc-h1-margin-top': '0',
      '--doc-h1-margin-bottom': 'var(--ds-print-space-block)',
      '--doc-h2-margin-top': 'var(--ds-print-space-section)',
      '--doc-h2-margin-bottom': 'var(--ds-print-space-block)',
      '--doc-h3-margin-top': 'var(--ds-print-space-subsection)',
      '--doc-h3-margin-bottom': 'var(--ds-print-space-block)',
      '--doc-block-space': 'var(--ds-print-space-block)',
      '--doc-hr-space': 'var(--ds-print-space-section)',
      '--doc-list-indent': 'var(--ds-print-indent-list)',
      '--doc-quote-indent': 'var(--ds-print-indent-list)',
      '--doc-list-item-space': 'var(--ds-print-space-list-item)',
    });
  });

  it('gives each print token but the family one size in points, in the base theme only', () => {
    const print = [...tokensCss.matchAll(/(--ds-print-[\w-]+):\s*([^;]+);/g)];

    expect(print.map(([, name]) => name)).toEqual([
      '--ds-print-font-family',
      '--ds-print-font-size-body',
      '--ds-print-line-height-body',
      '--ds-print-font-size-name',
      '--ds-print-font-size-section',
      '--ds-print-font-size-subsection',
      '--ds-print-space-block',
      '--ds-print-space-section',
      '--ds-print-space-subsection',
      '--ds-print-space-list-item',
      '--ds-print-indent-list',
    ]);

    for (const [, name, value] of print) {
      if (name === '--ds-print-font-family') {
        expect(value).toBe('Arial, Helvetica, sans-serif');
      } else {
        expect(value, name).toMatch(/^\d+(\.\d+)?pt$/);
      }
    }

    // All in the base `:root` block, which no Theme or Mode overrides.
    const base = tokensCss.slice(
      tokensCss.indexOf(':root {\n  /* Color roles */'),
      tokensCss.indexOf(":root[data-theme='fantasy'] {"),
    );

    expect([...base.matchAll(/--ds-print-[\w-]+:/g)]).toHaveLength(print.length);
  });

  it('leaves what prints to PagedDocument: no rule outside the Document, nothing hidden', () => {
    const rules = documentCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');

    expect(rules).not.toContain(':global');
    expect(rules).not.toMatch(/display\s*:/);
  });

  it('frames given children in a div with the paper look, not an article', () => {
    render(
      <MarkdownFrame>
        <p>Ada</p>
      </MarkdownFrame>,
    );

    const frame = screen.getByText('Ada').parentElement;

    expect(screen.queryByRole('article')).toBeNull();
    expect(frame?.tagName).toBe('DIV');
    expect([...(frame?.classList ?? [])]).toEqual([styles.document, styles.paper]);
  });

  it('is the only file that imports markdown-it or sets inner HTML', () => {
    const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });

    const using = (pattern: RegExp) =>
      Object.entries(sources)
        .filter(([, source]) => pattern.test(source))
        .map(([path]) => path);

    expect(using(/from 'markdown-it'/)).toEqual([
      '/src/design-system/components/MarkdownDocument/MarkdownDocument.tsx',
    ]);
    expect(using(/dangerouslySetInnerHTML/)).toEqual([
      '/src/design-system/components/MarkdownDocument/MarkdownDocument.tsx',
    ]);
  });
});
