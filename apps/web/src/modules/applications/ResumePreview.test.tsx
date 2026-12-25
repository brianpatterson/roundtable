import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Application } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { Button, SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { ApplicationPage, ForkPage } from './index';

// Preview resume on the application's page: the resume as it will be sent, read again as the
// dialog opens, through the real typed client and the in-memory API.
const fake = setUpFakeApi();

const FORK_TEXT = '# Ada Lovelace\n\nAnalyst of computing engines.';

const DRAFT_TEXT = '# Ada Lovelace\n\nAnalyst of engines.';

/** The application page, or its resume's Fork's page in its place, as following a link would. */
function EitherPage({ applicationId }: { readonly applicationId: string }) {
  const [onFork, setOnFork] = useState(false);

  return (
    <>
      <Button variant="text" onClick={() => setOnFork((was) => !was)}>
        Switch page
      </Button>
      {onFork ? (
        <ForkPage applicationId={applicationId} kind="resume" />
      ) : (
        <ApplicationPage applicationId={applicationId} />
      )}
    </>
  );
}

const renderPage = (applicationId: string) => {
  const queryClient = new QueryClient({
    mutationCache: new MutationCache(),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(<EitherPage applicationId={applicationId} />, '/here');

  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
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
    expect(count('applications.getFork')).toBe(before + 1);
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

    await waitFor(() => expect(count('applications.getFork')).toBe(before + 1));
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
