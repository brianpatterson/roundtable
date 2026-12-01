import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import tokensCss from '../../tokens/tokens.css?raw';
import documentCss from './MarkdownDocument.module.css?raw';
import { MarkdownDocument } from './MarkdownDocument';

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

  it('styles with the design tokens only, black on white in print', () => {
    const rules = documentCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');

    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    expect(rules).not.toMatch(/font-size|@page/);

    const print = rules.slice(rules.indexOf('@media print'));

    expect(print).toContain('color: var(--ds-color-print-ink)');
    expect(print).toContain('background: var(--ds-color-print-paper)');
    expect(tokensCss).toContain('--ds-color-print-ink: #000000;');
    expect(tokensCss).toContain('--ds-color-print-paper: #ffffff;');
  });

  it('changes how a page prints only when it holds a document', () => {
    const rules = documentCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');
    const print = rules.slice(rules.indexOf('@media print'));
    const bodyRules = print.match(/:global\(body\)[^{]*/g) ?? [];

    expect(bodyRules).not.toHaveLength(0);

    for (const selector of bodyRules) {
      expect(selector).toMatch(/^:global\(body\):has\(\.document\)/);
    }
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
