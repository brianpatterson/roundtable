import { render } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { MarkdownDocument } from '../../design-system';
import { loadHtmlToMarkdown } from './html-to-markdown';

const convert = async (html: string) => (await loadHtmlToMarkdown())(html);

/** What the user reads once `markdown` is rendered as a Document. */
const rendered = (markdown: string) => {
  const { container, unmount } = render(createElement(MarkdownDocument, { text: markdown }));
  const text = container.textContent;

  unmount();

  return text.trim();
};

describe('loadHtmlToMarkdown', () => {
  it('builds one converter and reuses it', async () => {
    expect(await loadHtmlToMarkdown()).toBe(await loadHtmlToMarkdown());
  });

  it('writes headings as ATX, keeping h4 to h6', async () => {
    expect(await convert('<h1>Ada</h1><h2>Work</h2><h4>Four</h4><h6>Six</h6>')).toBe(
      '# Ada\n\n## Work\n\n#### Four\n\n###### Six',
    );
  });

  it('keeps what Google Docs wraps a copy in, its `b` of normal weight, out of the Markdown', async () => {
    const copied =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b">' +
      '<h2 dir="ltr"><span>Experience</span></h2>' +
      '<ul><li dir="ltr"><p dir="ltr"><span>Led a team</span></p></li></ul></b>';

    expect(await convert(copied)).toMatch(/^## Experience\n\n- +Led a team$/);
  });

  it('writes bullets with -, numbered lists with their numbers', async () => {
    expect(await convert('<ul><li>One</li><li>Two</li></ul>')).toMatch(/^- +One\n- +Two$/);
    expect(await convert('<ol><li>First</li><li>Second</li></ol>')).toMatch(
      /^1\. +First\n2\. +Second$/,
    );
  });

  it('writes bold as **, italics as *, a rule as --- and code fenced', async () => {
    expect(await convert('<p><strong>Lead</strong> and <em>soft</em></p>')).toBe(
      '**Lead** and *soft*',
    );
    expect(await convert('<p>Above</p><hr><p>Below</p>')).toBe('Above\n\n---\n\nBelow');
    expect(await convert('<pre><code>npm test</code></pre>')).toBe('```\nnpm test\n```');
  });

  it('keeps a link’s text and drops its URL', async () => {
    const markdown = await convert('<p>See <a href="https://example.com/x">my site</a>.</p>');

    expect(markdown).toBe('See my site.');
  });

  it('writes an image as its alt text, or nothing without one', async () => {
    expect(await convert('<p>A <img src="data:image/png;base64,AAAA" alt="Logo"> B</p>')).toBe(
      'A Logo B',
    );
    expect(await convert('<p>A<img src="file:///C:/me.png">B</p>')).toBe('AB');
  });

  it('writes a table with its first row as the header, a | in a cell escaped', async () => {
    const markdown = await convert(
      '<table><tr><td><p>Skill</p></td><td>Years</td></tr>' +
        '<tr><td><strong>Go</strong></td><td>a | b<br>c</td></tr></table>',
    );

    expect(markdown).toBe('| Skill | Years |\n| --- | --- |\n| **Go** | a \\| b c |');
  });

  it('keeps a backslash beside a | in a cell, in text and in code', async () => {
    const markdown = await convert(
      '<table><tr><td>Head</td></tr><tr><td>a\\|b <code>c\\|d</code></td></tr></table>',
    );

    expect(rendered(markdown)).toMatch(/^Head\s+a\\\|b c\\\|d$/);
  });

  it('keeps the rows of a table with merged cells as they come', async () => {
    const markdown = await convert(
      '<table><thead><tr><th colspan="2">Both</th></tr></thead>' +
        '<tbody><tr><td>One</td><td>Two</td></tr></tbody></table>',
    );

    expect(markdown).toBe('| Both |\n| --- |\n| One | Two |');
  });

  it.each([
    ['C++', 'C++'],
    ['2.5 years', '2.5 years'],
    ['e-mail', 'e-mail'],
    ['snake_case', 'snake_case'],
    ['#1 in sales', '#1 in sales'],
    ['Q&A', 'Q&A'],
    ['1. First', '1\\. First'],
    ['- Dash', '\\- Dash'],
    ['# Hash', '\\# Hash'],
    ['> Quote', '\\> Quote'],
    ['*word*', '\\*word\\*'],
  ])('escapes the paragraph %j only where Markdown would change it', async (text, expected) => {
    const html = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const markdown = await convert(`<p>${html}</p>`);

    expect(markdown).toBe(expected);
    expect(rendered(markdown)).toBe(text);
  });
});
