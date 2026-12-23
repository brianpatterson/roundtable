import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { unzipText } from '../../shared/testing/unzip';
import { loadWordWriter, type WordWriter } from './ExportMenu';
import type { PrintSizes } from './word';

// Inside AuthGate, as in the app: the session and the Paper size are the in-memory API's, signed
// in as Ada.
const fake = setUpFakeApi();

// Better Auth's session store lets go of `window` a second after the last test unmounts it: wait
// for that, or it runs after jsdom is gone.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));

// jsdom has no stylesheets, so the Word writer is given the print tokens' sizes.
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

/** The real Word writer, reading those sizes. */
const writer = async (): Promise<WordWriter> => ({
  ...(await loadWordWriter()),
  readPrintSizes: () => SIZES,
});

// What a chunk's `import()` does in a tab open across a deploy: the old chunk is gone.
const chunkGone = () =>
  Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

/** Every file downloaded, by its name and contents, as the link clicked would save it. */
let downloads: { name: string; blob: Blob }[] = [];

beforeEach(() => {
  downloads = [];

  const blobs = new Map<string, Blob>();

  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn((blob: Blob) => {
        const url = `blob:test/${blobs.size}`;

        blobs.set(url, blob);

        return url;
      }),
      revokeObjectURL: vi.fn(),
    }),
  );

  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);

    if (blob) downloads.push({ name: this.download, blob });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const renderView = async (
  props: {
    text?: string;
    company?: string;
    wordWriter?: () => Promise<WordWriter>;
    actions?: ReactNode;
    status?: ReactNode;
    between?: ReactNode;
    children?: ReactNode;
  } = {},
) => {
  // Better Auth's session store is created with the client, and read once as it loads: fresh
  // modules give each test its own, reading the in-memory API.
  vi.resetModules();
  const { AuthGate } = await import('../identity');
  const { DocumentView } = await import('./DocumentView');
  const { SnackbarProvider, createSnackbars } = await import('../../design-system');
  const snackbars = createSnackbars();

  render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AuthGate>
          {() => (
            <DocumentView
              text={props.text ?? '# Ada Lovelace'}
              kind="resume"
              company={props.company}
              actions={props.actions}
              status={props.status}
              between={props.between}
              wordWriter={props.wordWriter ?? writer}
            >
              {props.children}
            </DocumentView>
          )}
        </AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );
};

const exportButton = () => screen.findByRole('button', { name: 'Export' });

/** The `@page` rule the paged preview writes, at the size it prints on. */
const pageRule = () => document.querySelector('style')?.textContent ?? '';

/**
 * The text a region shows: the paged preview also holds a copy to measure and one to print, which
 * nobody meets, so the text is found in the one exposed (jsdom's column is too narrow for sheets,
 * so it's the reflowed article).
 */
const shown = (region: HTMLElement) => within(within(region).getByRole('article'));

/** What the print shows: only the copy marked to print, the rest of the page hidden. */
const printed = () =>
  Array.from(document.querySelectorAll('[data-prints]'), (copy) => copy.textContent);

const item = (format: RegExp) => screen.getByRole('menuitem', { name: format });

const enabled = (format: RegExp) =>
  waitFor(() => expect(item(format).getAttribute('aria-disabled')).not.toBe('true'));

/** Opens the menu and chooses `format` once it's on (PDF and Word wait for the Paper size). */
const choose = async (format: RegExp) => {
  await userEvent.click(await exportButton());
  await enabled(format);
  await userEvent.click(item(format));
};

const HINT = 'In the print dialog, choose “Save as PDF”.';

describe('DocumentView: the text', () => {
  it('shows a read-only text as the pages it prints on, at the account’s Paper size', async () => {
    fake.seedPaperSize('a4');
    await renderView({ text: '# Ada Lovelace\n\nAnalyst.' });

    const text = await screen.findByRole('region', { name: 'Text' });

    expect(within(text).getByRole('heading', { name: 'Ada Lovelace' })).toBeDefined();
    expect(shown(text).getByText('Analyst.')).toBeDefined();
    // jsdom's column is narrow: the reflowed text, with the count of pages under it.
    expect(await within(text).findByText('1 page')).toBeDefined();
    expect(pageRule()).toContain('size: 595.28pt 841.89pt');
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
  });

  it('previews an editor’s text beside it, the editor first', async () => {
    await renderView({ text: 'Analyst.', children: <textarea aria-label="Resume" /> });

    const preview = await screen.findByRole('region', { name: 'Preview' });
    const editor = screen.getByRole('textbox', { name: 'Resume' });

    expect(shown(preview).getByText('Analyst.')).toBeDefined();
    expect(editor.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Text' })).toBeNull();
  });

  it('says where to write in place of an editor’s empty preview, and prints nothing', async () => {
    await renderView({ text: '', children: <textarea aria-label="Resume" /> });

    const preview = await screen.findByRole('region', { name: 'Preview' });

    expect(preview.textContent).toBe('Nothing here yet. Write in Markdown on the leftabove.');
    expect(within(preview).queryByRole('article')).toBeNull();
    expect(printed()).toEqual([]);
    expect(pageRule()).toBe('');
  });

  it('says once, above the toolbar, why the Paper size couldn’t be read, and previews at Letter', async () => {
    fake.on('me.getPreferences', serverError);
    await renderView();
    await exportButton();

    const alert = await screen.findByRole('alert');

    expect(screen.getAllByRole('alert')).toEqual([alert]);
    expect(alert.textContent).toBe('Something went wrong. Please try again.');
    expect(
      alert.compareDocumentPosition(screen.getByRole('button', { name: 'Export' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await waitFor(() => expect(pageRule()).toContain('size: 612pt 792pt'));
  });

  it('lays out Export, the page’s actions and its status, then what goes between, then the text', async () => {
    await renderView({
      actions: <button type="button">Copy to draft</button>,
      status: 'Saved',
      between: <p>Compare with…</p>,
    });

    const exportIt = await exportButton();
    const action = screen.getByRole('button', { name: 'Copy to draft' });
    const status = screen.getByRole('status');
    const between = screen.getByText('Compare with…');
    const text = screen.getByRole('region', { name: 'Text' });

    const follows = (before: HTMLElement, after: HTMLElement) =>
      before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING;

    expect(status.textContent).toBe('Saved');
    expect(follows(exportIt, action)).toBeTruthy();
    expect(follows(action, status)).toBeTruthy();
    expect(follows(status, between)).toBeTruthy();
    expect(follows(between, text)).toBeTruthy();
  });

  it('has no status line unless the page gives one', async () => {
    await renderView();
    await exportButton();

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('DocumentView: Export', () => {
  it.each([
    ['an editor’s', { children: <textarea aria-label="Resume" /> }],
    ['a read-only', {}],
  ])('is off, with nothing to open, while %s text is empty', async (_, props) => {
    await renderView({ ...props, text: '' });

    const button = await exportButton();

    expect(button).toHaveProperty('disabled', true);
    await userEvent.click(button);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(downloads).toEqual([]);
  });

  it('prints only the text, at the Paper size', async () => {
    const atPrint: { copies: (string | null)[]; rule: string }[] = [];

    fake.seedPaperSize('a4');
    vi.spyOn(window, 'print').mockImplementation(() => {
      atPrint.push({ copies: printed(), rule: pageRule() });
    });
    await renderView({ text: '# Ada Lovelace\n\nAnalyst.' });
    await choose(/^PDF$/);

    expect(atPrint).toHaveLength(1);
    expect(atPrint[0]?.copies).toHaveLength(1);
    expect(atPrint[0]?.copies[0]).toContain('Ada Lovelace');
    expect(atPrint[0]?.copies[0]).toContain('Analyst.');
    expect(atPrint[0]?.rule).toContain('size: 595.28pt 841.89pt');
  });

  it('offers all three formats when the Paper size can’t be read', async () => {
    fake.on('me.getPreferences', serverError);
    await renderView();
    await userEvent.click(await exportButton());
    await enabled(/^PDF$/);
    await enabled(/^Word/);
    await enabled(/^Markdown/);
  });

  it('offers PDF, Word and Markdown', async () => {
    await renderView();
    await userEvent.click(await exportButton());
    await enabled(/^PDF$/);

    expect(screen.getAllByRole('menuitem').map((menuItem) => menuItem.textContent)).toEqual([
      'PDF',
      'Word (.docx)',
      'Markdown (.md)',
    ]);
  });

  it('turns PDF and Word off until the Paper size is known, never Markdown', async () => {
    // The preferences never answer: the Paper size isn't known.
    fake.on('me.getPreferences', () => new Promise(() => {}));
    await renderView();
    await userEvent.click(await exportButton());

    const pdf = await screen.findByRole('menuitem', { name: 'PDF' });

    expect(pdf.getAttribute('aria-disabled')).toBe('true');
    expect(item(/^Word/).getAttribute('aria-disabled')).toBe('true');
    expect(item(/^Markdown/).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('prints under the file’s name, put back after printing, then shows the hint', async () => {
    const titles: string[] = [];

    window.document.title = 'Roundtable';
    vi.spyOn(window, 'print').mockImplementation(() => {
      titles.push(window.document.title);
    });
    await renderView({ company: 'Acme' });
    await exportButton();

    expect(screen.queryByText(HINT)).toBeNull();

    await choose(/^PDF$/);

    expect(titles).toEqual(['Ada - Resume - Acme']);
    // Not back until the dialog has closed.
    expect(window.document.title).toBe('Ada - Resume - Acme');

    window.dispatchEvent(new Event('afterprint'));

    expect(window.document.title).toBe('Roundtable');
    expect(screen.getByText(HINT)).toBeDefined();
  });

  it('downloads the text as Markdown, named for the account, the kind and the company', async () => {
    await renderView({ text: '# Ada\n\nNot saved yet', company: 'Acme' });
    await choose(/^Markdown/);

    expect(downloads.map((file) => file.name)).toEqual(['Ada - Resume - Acme.md']);
    expect(downloads[0]?.blob.type).toBe('text/markdown;charset=utf-8');
    expect(await downloads[0]?.blob.text()).toBe('# Ada\n\nNot saved yet');
  });

  it('names the file without a company when there is none', async () => {
    await renderView();
    await choose(/^Markdown/);

    expect(downloads.map((file) => file.name)).toEqual(['Ada - Resume.md']);
  });

  it('downloads a Word file of the text at the Paper size', async () => {
    fake.seedPaperSize('a4');
    await renderView({ company: 'Acme' });
    await choose(/^Word/);

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]?.name).toBe('Ada - Resume - Acme.docx');

    const xml = unzipText(
      new Uint8Array(await (downloads[0]?.blob ?? new Blob()).arrayBuffer()),
      'word/document.xml',
    );

    expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
    expect(xml).toContain('<w:pgSz w:w="11906" w:h="16838"');
  });

  it('says to reload when the Word writer’s chunk won’t load', async () => {
    await renderView({ wordWriter: chunkGone });
    await choose(/^Word/);

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't load this. Reload the page.",
    );
    expect(downloads).toEqual([]);
  });

  it('shows the error when the Word file can’t be written', async () => {
    await renderView({
      wordWriter: async () => ({
        ...(await writer()),
        toWord: () => Promise.reject(new Error('docx failed')),
      }),
    });
    await choose(/^Word/);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    expect(downloads).toEqual([]);
  });
});
