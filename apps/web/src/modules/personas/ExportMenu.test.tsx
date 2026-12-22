import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setUpFakeApi } from '../../shared/testing/fake-api';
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

const renderMenu = async (
  props: { text?: string; company?: string; wordWriter?: () => Promise<WordWriter> } = {},
) => {
  // Better Auth's session store is created with the client, and read once as it loads: fresh
  // modules give each test its own, reading the in-memory API.
  vi.resetModules();
  const { AuthGate } = await import('../identity');
  const { ExportMenu } = await import('./ExportMenu');
  const { SnackbarProvider, createSnackbars } = await import('../../design-system');
  const snackbars = createSnackbars();

  render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AuthGate>
          {() => (
            <ExportMenu
              text={props.text ?? '# Ada Lovelace'}
              kind="resume"
              company={props.company}
              wordWriter={props.wordWriter ?? writer}
            />
          )}
        </AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );
};

const exportButton = () => screen.findByRole('button', { name: 'Export' });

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

describe('ExportMenu', () => {
  it('offers PDF, Word and Markdown', async () => {
    await renderMenu();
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
    await renderMenu();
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
    await renderMenu({ company: 'Acme' });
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
    await renderMenu({ text: '# Ada\n\nNot saved yet', company: 'Acme' });
    await choose(/^Markdown/);

    expect(downloads.map((file) => file.name)).toEqual(['Ada - Resume - Acme.md']);
    expect(downloads[0]?.blob.type).toBe('text/markdown;charset=utf-8');
    expect(await downloads[0]?.blob.text()).toBe('# Ada\n\nNot saved yet');
  });

  it('names the file without a company when there is none', async () => {
    await renderMenu();
    await choose(/^Markdown/);

    expect(downloads.map((file) => file.name)).toEqual(['Ada - Resume.md']);
  });

  it('downloads a Word file of the text at the Paper size', async () => {
    fake.seedPaperSize('a4');
    await renderMenu({ company: 'Acme' });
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
    await renderMenu({ wordWriter: chunkGone });
    await choose(/^Word/);

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't load this. Reload the page.",
    );
    expect(downloads).toEqual([]);
  });

  it('shows the error when the Word file can’t be written', async () => {
    await renderMenu({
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
