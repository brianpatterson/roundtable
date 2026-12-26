import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Application } from '@roundtable/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { freshModules } from '../../shared/testing/fresh-modules';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { unzipText } from '../../shared/testing/unzip';
import type { WordWriter } from '../personas';

// Preview resume on the application's page: the resume as it will be sent, read again as the
// dialog opens, through the real typed client and the in-memory API. Inside AuthGate, as in the
// app (its Download names the file with the account's name), signed in as Ada.
const fake = setUpFakeApi();

const modules = freshModules(async () => ({
  ...(await import('./index')),
  ...(await import('../identity')),
  ...(await import('../personas')),
  ...(await import('../../design-system')),
}));

const FORK_TEXT = '# Ada Lovelace\n\nAnalyst of computing engines.';

const DRAFT_TEXT = '# Ada Lovelace\n\nAnalyst of engines.';

/** The real Word writer, given the print tokens' sizes: jsdom has no stylesheets. */
const realWriter = async (): Promise<WordWriter> => ({
  ...(await modules().loadWordWriter()),
  readPrintSizes: () => ({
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
  }),
});

/** The application page, or its resume's Fork's page in its place, as following a link would. */
function EitherPage({
  applicationId,
  wordWriter,
}: {
  readonly applicationId: string;
  readonly wordWriter: () => Promise<WordWriter>;
}) {
  const [onFork, setOnFork] = useState(false);
  const { ApplicationPage, Button, ForkPage } = modules();

  return (
    <>
      <Button variant="text" onClick={() => setOnFork((was) => !was)}>
        Switch page
      </Button>
      {onFork ? (
        <ForkPage applicationId={applicationId} kind="resume" />
      ) : (
        <ApplicationPage applicationId={applicationId} wordWriter={wordWriter} />
      )}
    </>
  );
}

const renderPage = (applicationId: string, wordWriter = realWriter) => {
  const { AuthGate, SnackbarProvider, createSnackbars } = modules();

  const queryClient = new QueryClient({
    mutationCache: new MutationCache(),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(
    <EitherPage applicationId={applicationId} wordWriter={wordWriter} />,
    '/here',
  );

  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );
};

/** A saved Application at Acme whose Persona's resume draft is `DRAFT_TEXT`, with a Fork unless not. */
const seed = ({
  fork = true,
  forkText = FORK_TEXT,
  ...fields
}: Partial<Application> & { fork?: boolean; forkText?: string } = {}) => {
  const persona = fake.seedPersona();
  const version = fake.seedVersion(persona.id, 'resume', DRAFT_TEXT);

  fake.seedDocument(persona.id, 'resume', DRAFT_TEXT);

  const application = fake.seedApplication({
    company: 'Acme',
    status: 'saved',
    appliedAt: null,
    personaId: persona.id,
    jobUrl: 'https://acme.example/jobs/1',
    ...fields,
  });

  if (fork) fake.seedFork(application.id, 'resume', version.id, forkText);

  return { application, persona };
};

const previewButton = () => screen.findByRole('button', { name: 'Preview resume' });

const openPreview = async () => {
  await userEvent.click(await previewButton());

  return screen.findByRole('dialog', { name: 'Resume, as it will be sent' });
};

const count = (endpoint: Parameters<typeof fake.received>[0]) => fake.received(endpoint).length;

// The pages lay the text out once more off screen to measure it, hidden from everyone.
const VISIBLE = { ignore: '[aria-hidden="true"] *, script, style' };

/** The dialog's text `text`, as a reader meets it, once it shows. */
const findShown = (dialog: HTMLElement, text: string) => within(dialog).findByText(text, VISIBLE);

const queryShown = (dialog: HTMLElement, text: string) => within(dialog).queryByText(text, VISIBLE);

describe('Preview resume', () => {
  it('opens the Fork’s text, read again as it opens, saying pending suggestions aren’t in it', async () => {
    const { application } = seed();

    renderPage(application.id);
    // The Submit step has read the resume, to download it.
    await screen.findByRole('link', { name: 'Download resume and open posting' });

    const before = count('applications.getFork');
    const dialog = await openPreview();

    expect(dialog.getAttribute('aria-describedby')).toBe(
      within(dialog).getByText('Suggestions you haven’t accepted aren’t in it.').id,
    );
    expect(await findShown(dialog, 'Analyst of computing engines.')).toBeDefined();
    expect(count('applications.getFork')).toBe(before + 1);
  });

  it('opens the Persona’s draft without a Fork', async () => {
    const { application } = seed({ fork: false });

    renderPage(application.id);

    const dialog = await openPreview();

    expect(await findShown(dialog, 'Analyst of engines.')).toBeDefined();
    expect(count('documents.get')).toBeGreaterThan(0);
  });

  it('says an empty Fork is empty', async () => {
    const { application } = seed({ forkText: '' });

    renderPage(application.id);

    const dialog = await openPreview();

    expect(await within(dialog).findByText('This resume is empty.')).toBeDefined();
  });

  it('says Loading… until the text is read, and shows why it failed in place of the pages', async () => {
    const { application } = seed();

    renderPage(application.id);
    await previewButton();

    const release = fake.hold('applications.getFork', serverError);
    const dialog = await openPreview();

    expect(within(dialog).getByText('Loading…')).toBeDefined();

    release();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(queryShown(dialog, 'Analyst of computing engines.')).toBeNull();
  });

  it('shows the error of a Paper size that failed to load, and the pages at Letter', async () => {
    const { application } = seed();

    fake.on('me.getPreferences', serverError);
    renderPage(application.id);

    const dialog = await openPreview();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(await findShown(dialog, 'Analyst of computing engines.')).toBeDefined();
  });

  it('waits for a save on its way as it opens, then reads the text again', async () => {
    const { application } = seed();

    renderPage(application.id);
    await previewButton();

    // An edit on the Fork's page, sent as it closes, and still on its way.
    await userEvent.click(screen.getByRole('button', { name: 'Switch page' }));

    const editor = await screen.findByRole('textbox', { name: 'Tailored resume' });
    const release = fake.hold('applications.putFork');

    await userEvent.type(editor, ' Edited.');
    await userEvent.click(screen.getByRole('button', { name: 'Switch page' }));

    const before = count('applications.getFork');
    const dialog = await openPreview();

    expect(within(dialog).getByText('Loading…')).toBeDefined();
    expect(count('applications.getFork')).toBe(before);

    release();

    expect(await findShown(dialog, 'Analyst of computing engines. Edited.')).toBeDefined();
    // The dialog's read, and the Submit step's, which waited for the save too.
    await waitFor(() => expect(count('applications.getFork')).toBe(before + 2));
  });

  it('reads again when the window gets focus, keeping the text shown meanwhile', async () => {
    const { application } = seed();

    renderPage(application.id);

    const dialog = await openPreview();

    await findShown(dialog, 'Analyst of computing engines.');

    const release = fake.hold('applications.getFork');
    const before = count('applications.getFork');

    act(() => {
      fireEvent.focus(window);
    });

    // The dialog's read, and the Submit step's.
    await waitFor(() => expect(count('applications.getFork')).toBe(before + 2));
    expect(queryShown(dialog, 'Analyst of computing engines.')).not.toBeNull();

    release();
  });

  it.each([
    ['Close', async () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', async () => userEvent.keyboard('{Escape}')],
  ])('closes on %s and returns focus to the button', async (_how, close) => {
    const { application } = seed();

    renderPage(application.id);
    await openPreview();
    await close();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Preview resume' })),
    );
  });

  // Where a click outside leaves focus is the browser's to say: the browser test checks it, at
  // desktop size (on a phone the preview covers the whole screen).
  it('closes on a click outside', async () => {
    const { application } = seed();

    renderPage(application.id);
    await openPreview();
    // The modal backdrop takes pointer events from the page; the click lands outside the popup.
    await userEvent.setup({ pointerEventsCheck: 0 }).click(document.body);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('isn’t offered once the Application is sent', async () => {
    const { application } = seed({ status: 'applied', appliedAt: new Date() });

    renderPage(application.id);

    expect(await screen.findByRole('heading', { name: 'Resume' })).toBeDefined();
    await waitFor(() => expect(count('applications.listDocuments')).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: 'Preview resume' })).toBeNull();
  });
});

describe('Preview resume: Download', () => {
  /** Every file downloaded, by its name and contents, as the link clicked would save it. */
  let downloads: { name: string; blob: Blob }[] = [];

  beforeEach(() => {
    downloads = [];

    const blobs = new Map<string, Blob>();

    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      const url = `blob:test/${blobs.size}`;

      if (blob instanceof Blob) blobs.set(url, blob);

      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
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

  const download = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: 'Download' });

  it('downloads the text it shows as a Word file, beside Close, and opens no posting', async () => {
    const { application } = seed();

    renderPage(application.id);

    const dialog = await openPreview();

    await findShown(dialog, 'Analyst of computing engines.');

    const close = within(dialog).getByRole('button', { name: 'Close' });

    expect(
      download(dialog).compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(dialog).queryByRole('link')).toBeNull();

    await userEvent.click(download(dialog));

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]?.name).toBe('Ada - Resume - Acme.docx');
    expect(
      unzipText(
        new Uint8Array(await (downloads[0]?.blob ?? new Blob()).arrayBuffer()),
        'word/document.xml',
      ),
    ).toContain('Analyst of computing engines.');
    // The step's main action is still the download: the dialog's doesn't count as its press.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(
      await screen.findByRole('link', { name: 'Download resume and open posting' }),
    ).toBeDefined();
  });

  it('is off while the text is read, and while it’s empty', async () => {
    const { application } = seed({ forkText: '' });

    renderPage(application.id);
    await previewButton();

    const release = fake.hold('applications.getFork');
    const dialog = await openPreview();

    expect(download(dialog)).toHaveProperty('disabled', true);

    release();

    expect(await within(dialog).findByText('This resume is empty.')).toBeDefined();
    expect(download(dialog)).toHaveProperty('disabled', true);
  });

  it('shows why the Word file failed in the dialog', async () => {
    const { application } = seed();

    renderPage(application.id, async () => ({
      ...(await realWriter()),
      toWord: () => Promise.reject(new Error('docx failed')),
    }));

    const dialog = await openPreview();

    await findShown(dialog, 'Analyst of computing engines.');
    await userEvent.click(download(dialog));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(downloads).toEqual([]);
  });
});
