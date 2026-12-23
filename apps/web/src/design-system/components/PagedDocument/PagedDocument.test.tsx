import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pagedCss from './PagedDocument.module.css?raw';
import { PagedDocument, type PagedDocumentProps } from './PagedDocument';

// jsdom lays nothing out: every element is stubbed `BLOCK` pixels tall (a list as tall as its
// items), stacked under its previous siblings, in a column `width` wide. A Letter sheet's content
// is (792 − 2 × 54)pt × 4/3 = 912px tall, so it holds two blocks. The splitting rules themselves
// are `paginate`'s tests.
const BLOCK = 400;

let width = 800;

const observers: Array<() => void> = [];
const disconnect = vi.fn();

/** The column's width changes, and every ResizeObserver hears it. */
const resize = (to: number) => {
  width = to;
  act(() => {
    for (const notify of observers) notify();
  });
};

const THREE = 'First.\n\nSecond.\n\nThird.';

const renderPaged = (props: Partial<PagedDocumentProps> = {}) => {
  const all: PagedDocumentProps = {
    text: THREE,
    paperSize: 'letter',
    label: 'Pages',
    pageLabel: (page, count) => `Page ${page} of ${count}`,
    pageCountLabel: (count) => `${count} pages`,
    ...props,
  };

  const view = render(<PagedDocument {...all} />);

  return {
    ...view,
    rerender: (changed: Partial<PagedDocumentProps>) =>
      view.rerender(<PagedDocument {...all} {...changed} />),
  };
};

const marked = () => [...document.querySelectorAll('[data-prints]')];

const pageRule = () => document.querySelector('style')?.textContent;

beforeEach(() => {
  width = 800;
  observers.length = 0;
  disconnect.mockClear();

  vi.stubGlobal(
    'ResizeObserver',
    vi.fn(function ResizeObserver(notify: () => void) {
      return {
        observe: () => observers.push(notify),
        unobserve: () => {},
        disconnect,
      };
    }),
  );

  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(
    this: Element,
  ) {
    const siblings = this.parentElement ? [...this.parentElement.children] : [this];
    const list = this.tagName === 'UL' || this.tagName === 'OL';

    return DOMRect.fromRect({
      x: 0,
      y: siblings.indexOf(this) * BLOCK,
      width,
      height: list ? this.children.length * BLOCK : BLOCK,
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('PagedDocument', () => {
  it('shows the Document as sheets, each labeled, in one region with no article', async () => {
    renderPaged();

    const region = await screen.findByRole('region', { name: 'Pages' });

    expect(within(region).getByText('Page 1 of 2')).toBeDefined();
    expect(within(region).getByText('Page 2 of 2')).toBeDefined();
    // Its text once, and the sheets are parts of one Document: no article is exposed.
    expect(within(region).getAllByText('Third.')).toHaveLength(1);
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(within(region).queryByRole('status')).toBeNull();
    expect(region.querySelector('[aria-live]')).toBeNull();
  });

  it('measures a copy hidden from everyone, at the sheet’s content width', async () => {
    renderPaged();
    await screen.findByRole('region', { name: 'Pages' });

    const measuring = document.querySelector('[inert]');

    expect(measuring?.getAttribute('aria-hidden')).toBe('true');
    expect(measuring?.querySelector('article')?.textContent).toContain('Third.');
    // (612 − 2 × 54)pt at 4/3.
    expect(measuring instanceof HTMLElement && measuring.style.width).toBe('672px');
  });

  it('marks one copy to print, hidden on screen, beside the sheets', async () => {
    renderPaged();
    await screen.findByRole('region', { name: 'Pages' });

    const [prints, ...others] = marked();

    expect(others).toHaveLength(0);
    expect(prints instanceof HTMLElement && prints.hidden).toBe(true);
    expect(prints?.querySelector('article')?.textContent).toContain('Third.');
  });

  it('continues an ordered list split across sheets with its own numbers', async () => {
    renderPaged({ text: '1. One\n2. Two\n3. Three' });

    const region = await screen.findByRole('region', { name: 'Pages' });
    const [first, second] = within(region).getAllByRole('list');

    expect(within(region).getByText('Page 2 of 2')).toBeDefined();

    const items = (list: HTMLElement | undefined) =>
      within(list ?? document.body)
        .getAllByRole('listitem')
        .map((item) => item.textContent);

    expect(items(first)).toEqual(['One', 'Two']);
    expect(items(second)).toEqual(['Three']);
    expect(first?.hasAttribute('start')).toBe(false);
    expect(second?.getAttribute('start')).toBe('3');
  });

  it('shows one empty sheet for empty text', async () => {
    renderPaged({ text: '' });

    const region = await screen.findByRole('region', { name: 'Pages' });

    expect(within(region).getByText('Page 1 of 1')).toBeDefined();
  });

  it('sets the printed page from PAPER for each size', async () => {
    const view = renderPaged();

    await screen.findByRole('region', { name: 'Pages' });
    expect(pageRule()).toBe('@page { size: 612pt 792pt; margin: 54pt; }');

    view.rerender({ paperSize: 'a4' });

    expect(pageRule()).toBe('@page { size: 595.28pt 841.89pt; margin: 54pt; }');
  });

  it('scales the sheets to a narrower column, never enlarging them', async () => {
    renderPaged();

    const region = await screen.findByRole('region', { name: 'Pages' });
    // The sheet holds the frame that holds the clones.
    const sheet = () => within(region).getByText('First.').parentElement?.parentElement;

    // A Letter sheet is 612pt × 792pt: 816px × 1056px.
    resize(612);
    expect(sheet()?.style.transform).toBe('scale(0.75)');
    expect(sheet()?.parentElement?.style.width).toBe('612px');
    expect(sheet()?.parentElement?.style.height).toBe('792px');

    resize(2000);
    expect(sheet()?.style.transform).toBe('scale(1)');
    expect(sheet()?.parentElement?.style.width).toBe('816px');
  });

  it('reflows the text below 400px, marked to print, with the count of pages', async () => {
    renderPaged();
    await screen.findByRole('region', { name: 'Pages' });

    resize(399);

    expect(screen.queryByRole('region', { name: 'Pages' })).toBeNull();

    const [article, ...others] = screen.getAllByRole('article');

    expect(others).toHaveLength(0);
    expect(within(article ?? document.body).getByText('Third.')).toBeDefined();
    expect(marked()).toEqual([article?.parentElement]);
    expect(screen.getByText('2 pages')).toBeDefined();
  });

  it('reflows the text, marked to print, with no count or page while the size is unknown', () => {
    renderPaged({ paperSize: undefined });

    const [article, ...others] = screen.getAllByRole('article');

    expect(others).toHaveLength(0);
    expect(marked()).toEqual([article?.parentElement]);
    expect(screen.queryByText(/pages?$/)).toBeNull();
    expect(pageRule()).toBeUndefined();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('reflows the text until the web fonts are ready', async () => {
    let ready: () => void = () => {};

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise<void>((resolve) => (ready = resolve)) },
    });

    try {
      renderPaged();

      expect(screen.getAllByRole('article')).toHaveLength(1);
      expect(screen.queryByRole('region', { name: 'Pages' })).toBeNull();

      await act(async () => ready());

      expect(screen.getByRole('region', { name: 'Pages' })).toBeDefined();
    } finally {
      Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('measures again 500ms after the text stops changing', async () => {
    vi.useFakeTimers();

    const view = renderPaged();

    expect(screen.getByText('Page 2 of 2')).toBeDefined();

    view.rerender({ text: `${THREE}\n\nFourth.\n\nFifth.` });
    act(() => vi.advanceTimersByTime(300));
    view.rerender({ text: `${THREE}\n\nFourth.\n\nFifth.\n\nSixth.` });
    act(() => vi.advanceTimersByTime(499));

    expect(screen.getByText('Page 2 of 2')).toBeDefined();

    act(() => vi.advanceTimersByTime(1));

    expect(screen.getByText('Page 3 of 3')).toBeDefined();
  });

  it('redraws the sheets at once on a new Paper size', () => {
    vi.useFakeTimers();

    const view = renderPaged();

    const sheet = () =>
      within(screen.getByRole('region', { name: 'Pages' })).getByText('First.').parentElement
        ?.parentElement;

    // A Letter sheet is 612pt: 816px.
    expect(sheet()?.style.width).toBe('816px');

    view.rerender({ paperSize: 'a4' });

    // An A4 sheet is 595.28pt: 793.7px, without waiting for the text to settle.
    expect(sheet()?.style.width).toMatch(/^793\.70\d*px$/);
  });

  it('stops watching the column when it unmounts', async () => {
    const view = renderPaged();

    await screen.findByRole('region', { name: 'Pages' });
    view.unmount();

    expect(disconnect).toHaveBeenCalled();
  });

  it('prints only the marked copy, keeping headings, items and tables whole', () => {
    const rules = pagedCss.replaceAll(/\/\*[\s\S]*?\*\//g, '');
    const print = rules.slice(rules.indexOf('@media print'));
    const bodyRules = print.match(/:global\(body\)[^{]*/g) ?? [];

    expect(bodyRules).not.toHaveLength(0);

    for (const selector of bodyRules) {
      expect(selector).toMatch(/^:global\(body\):has\(\[data-prints\]\)/);
    }

    expect(rules).not.toContain('.document');
    expect(print).toMatch(
      /\[data-prints\] :is\(li, table, pre, blockquote\) \{\s*break-inside: avoid;/,
    );
    expect(print).toMatch(/\[data-prints\] :is\(h1, h2, h3, h4, h5, h6\) \{\s*break-after: avoid;/);
  });
});
