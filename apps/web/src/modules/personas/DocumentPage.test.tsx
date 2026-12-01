import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_DOCUMENT_TEXT } from '@roundtable/contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { DocumentPage, documentKindName } from './index';
import { documentQueryKey } from './queries';

// The page calls the real typed client, answered by the in-memory API (ADR-0071), which keeps
// Documents' revisions like the API: a save from an old revision is `DraftChanged`.
const fake = setUpFakeApi();

const MISSING_ID = '00000000-0000-4000-8000-000000000009';

// Autosave waits a real second after the last keystroke, so a save is waited for a little longer.
const SAVED = { timeout: 3000 };

// The shell's cache shows an opted-in mutation's errors in a snackbar; this does the same.
const newQueryClient = (appSnackbars: ReturnType<typeof createSnackbars>) =>
  new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) appSnackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

// Pass the last render's client to open the page again in the same app, with the same cache.
const renderPage = (personaId: string, kind: string, reused?: QueryClient) => {
  const appSnackbars = createSnackbars();
  const queryClient = reused ?? newQueryClient(appSnackbars);

  const router = createTestRouter(<DocumentPage personaId={personaId} kind={kind} />, '/here');

  const rendered = render(
    <SnackbarProvider snackbars={appSnackbars}>
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { ...rendered, queryClient };
};

const editor = (name = 'Resume') => screen.findByRole('textbox', { name });

const preview = () => screen.getByRole('region', { name: 'Preview' });

const saveStatus = () => screen.getByRole('status');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DocumentPage: not found', () => {
  it.each([
    ['an unknown kind', () => fake.seedPersona().id, 'portfolio'],
    ['a Persona that doesn’t exist', () => MISSING_ID, 'resume'],
    ['a malformed id', () => 'not-an-id', 'resume'],
  ])('says the Document is not found for %s, with a link back', async (_, id, kind) => {
    renderPage(id(), kind);

    expect(await screen.findByRole('heading', { name: 'Document not found' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my personas' }).getAttribute('href')).toBe(
      '/personas',
    );
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says the Document is not found when the API doesn’t find the Persona', async () => {
    const persona = fake.seedPersona();

    fake.on('documents.get', () => Response.json({ _tag: 'PersonaNotFound' }, { status: 404 }));
    renderPage(persona.id, 'resume');

    expect(await screen.findByRole('heading', { name: 'Document not found' })).toBeDefined();
  });

  it('shows why the draft couldn’t load', async () => {
    const persona = fake.seedPersona();

    fake.on('documents.get', serverError);
    renderPage(persona.id, 'resume');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('DocumentPage: the Document', () => {
  it('names the Document and the Persona, links back, and shows the draft beside its preview', async () => {
    const persona = fake.seedPersona({ name: 'Backend engineer' });

    fake.seedDocument(persona.id, 'resume', '# Ada Lovelace\n\nAnalyst.');
    renderPage(persona.id, 'resume');

    const field = await editor();

    expect(screen.getByRole('heading', { name: 'Resume · Backend engineer' })).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'Back to Backend engineer' }).getAttribute('href'),
    ).toBe(`/personas/${persona.id}`);
    expect(field).toHaveProperty('value', '# Ada Lovelace\n\nAnalyst.');
    expect(field.getAttribute('maxLength')).toBe(String(MAX_DOCUMENT_TEXT));
    expect(within(preview()).getByRole('heading', { name: 'Ada Lovelace' })).toBeDefined();
    expect(within(preview()).getByText('Analyst.')).toBeDefined();
  });

  it('opens a cover letter by its name', async () => {
    const persona = fake.seedPersona({ name: 'Backend engineer' });

    renderPage(persona.id, 'cover-letter');

    expect(await editor('Cover letter')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Cover letter · Backend engineer' })).toBeDefined();
  });

  it('shows a placeholder in place of an empty draft', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');
    await editor();

    expect(within(preview()).getByText(/^Nothing here yet\. Write in Markdown/)).toBeDefined();
    expect(within(preview()).queryByRole('article')).toBeNull();
  });

  it('shows raw HTML in the draft as text', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', '<b>bold</b>');
    renderPage(persona.id, 'resume');
    await editor();

    expect(within(preview()).getByText('<b>bold</b>')).toBeDefined();
  });

  it('opens and saves an archived Persona’s Document', async () => {
    const persona = fake.seedPersona({ name: 'Old role', archivedAt: new Date() });

    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Still mine');

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Still mine');
  });
});

describe('DocumentPage: autosave', () => {
  it('previews each keystroke and saves once, a second after typing stops, from the revision read', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Hi');
    renderPage(persona.id, 'resume');

    const field = await editor();

    await userEvent.type(field, ' A');
    expect(within(preview()).getByText('Hi A')).toBeDefined();
    await userEvent.type(field, 'da');
    expect(within(preview()).getByText('Hi Ada')).toBeDefined();
    expect(fake.received('documents.put')).toEqual([]);

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.received('documents.put')).toEqual([{ text: 'Hi Ada', revision: 1 }]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'Hi Ada', revision: 2 });
  });

  it('says “Saving…” while the save is sent', async () => {
    const persona = fake.seedPersona();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('documents.put', async () => {
      await held;
    });
    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Ada');

    await waitFor(() => expect(saveStatus().textContent).toBe('Saving…'), SAVED);
    release();
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'));
  });

  it('saves the next edit from the revision the last save returned', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    await userEvent.type(field, 'A');
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    await userEvent.type(field, 'B');
    expect(saveStatus().textContent).toBe('');
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);

    expect(fake.received('documents.put')).toEqual([
      { text: 'A', revision: 0 },
      { text: 'AB', revision: 1 },
    ]);
  });

  it('keeps the cached draft up to date with each save', async () => {
    const persona = fake.seedPersona();
    const { queryClient } = renderPage(persona.id, 'resume');

    await userEvent.type(await editor(), 'Ada');
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);

    expect(queryClient.getQueryData(documentQueryKey(persona.id, 'resume'))).toMatchObject({
      text: 'Ada',
      revision: 1,
    });
  });

  it('shows a failed save in a snackbar, keeps the text, and tries again on the next pause', async () => {
    const persona = fake.seedPersona();

    fake.on('documents.put', serverError);
    renderPage(persona.id, 'resume');

    const field = await editor();

    await userEvent.type(field, 'Ada');

    expect((await screen.findByRole('alert', {}, SAVED)).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    expect(field).toHaveProperty('value', 'Ada');
    expect(saveStatus().textContent).toBe('Not saved');

    fake.off('documents.put');
    await userEvent.type(field, '!');

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: 'Ada!', revision: 1 });
  });
});

describe('DocumentPage: changed elsewhere', () => {
  it('stops autosave and says so, and Reload loads the latest draft and saves again', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    // Another tab saves first, so this page's save is from an old revision.
    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await userEvent.type(field, 'Mine');

    const alert = await screen.findByRole('alert', {}, SAVED);

    expect(alert.textContent).toContain('changed in another tab or device');
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull();
    expect(fake.received('documents.put')).toHaveLength(1);

    // No more saves while it's stopped.
    await userEvent.type(field, ' more');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(fake.received('documents.put')).toHaveLength(1);

    await userEvent.click(within(alert).getByRole('button', { name: 'Reload' }));

    await waitFor(() => expect(field).toHaveProperty('value', 'From the other tab'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(field);

    await userEvent.type(field, '!');
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.document(persona.id, 'resume')).toMatchObject({
      text: 'From the other tab!',
      revision: 2,
    });
  });
});

describe('DocumentPage: leaving', () => {
  it('saves an unsaved change at once when the page closes', async () => {
    const persona = fake.seedPersona();
    const { unmount } = renderPage(persona.id, 'resume');

    await userEvent.type(await editor(), 'Ada');
    unmount();

    await waitFor(() => expect(fake.document(persona.id, 'resume')?.text).toBe('Ada'));
  });

  it('opens the Document again from the save sent as it closed, once that save lands', async () => {
    const persona = fake.seedPersona();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const { unmount, queryClient } = renderPage(persona.id, 'resume');

    await userEvent.type(await editor(), 'Ada');
    fake.on('documents.put', async () => {
      await held;
    });
    unmount();
    await waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));

    renderPage(persona.id, 'resume', queryClient);
    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();

    release();

    const field = await editor();

    expect(field).toHaveProperty('value', 'Ada');
    await userEvent.type(field, '!');
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fake.received('documents.put')).toEqual([
      { text: 'Ada', revision: 0 },
      { text: 'Ada!', revision: 1 },
    ]);
  });

  it('saves an unsaved change at once when the tab is hidden', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Ada');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    await waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));
  });

  it('asks before the tab closes with an unsaved change, and not once it’s saved', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Ada');

    const unsaved = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(unsaved);
    expect(unsaved.defaultPrevented).toBe(true);

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);

    const saved = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(saved);
    expect(saved.defaultPrevented).toBe(false);
  });
});

describe('DocumentPage: PDF', () => {
  it('prints the page on Download PDF, and says to save it as a PDF', async () => {
    const persona = fake.seedPersona();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});

    renderPage(persona.id, 'resume');
    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    expect(print).toHaveBeenCalledOnce();
    expect(screen.getByText('In the print dialog, choose “Save as PDF”.')).toBeDefined();
  });
});

describe('DocumentPage: Versions', () => {
  const history = () => screen.findByRole('list', { name: 'Versions' });

  const historyLinks = async () =>
    within(await history())
      .getAllByRole('link')
      .map((link) => link.textContent);

  const saveVersion = () => screen.getByRole('button', { name: 'Save version' });

  it('lists the Versions newest first, each as “v3 · label · date”, linking to its page', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Third');
    fake.seedVersion(persona.id, 'resume', 'First', { label: 'Sent to Acme' });

    const second = fake.seedVersion(persona.id, 'resume', 'Second');
    const date = second.createdAt.toLocaleDateString();

    renderPage(persona.id, 'resume');

    expect(await historyLinks()).toEqual([`v2 · ${date}`, `v1 · Sent to Acme · ${date}`]);
    expect(
      within(await history())
        .getByRole('link', { name: `v2 · ${date}` })
        .getAttribute('href'),
    ).toBe(`/versions/${second.id}`);
  });

  it('says there are none yet', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    expect(await screen.findByText('No versions yet.')).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Versions' })).toBeNull();
  });

  it('disables Save version while the draft is empty', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    expect(saveVersion()).toHaveProperty('disabled', true);
    await userEvent.type(field, 'A');
    expect(saveVersion()).toHaveProperty('disabled', false);
    await userEvent.clear(field);
    expect(saveVersion()).toHaveProperty('disabled', true);
  });

  it('saves the pending change first, then the labeled Version, shown at the top', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'First');
    fake.seedVersion(persona.id, 'resume', 'First');
    renderPage(persona.id, 'resume');
    await screen.findByRole('list', { name: 'Versions' });

    await userEvent.type(await editor(), ' and more');
    await userEvent.type(screen.getByRole('textbox', { name: 'Label (optional)' }), '  Final  ');
    await userEvent.click(saveVersion());

    expect(await screen.findByText('Saved as v2')).toBeDefined();
    await waitFor(async () => expect((await historyLinks())[0]).toMatch(/^v2 · Final · /));
    expect(fake.received('documents.put')).toEqual([{ text: 'First and more', revision: 1 }]);
    expect(fake.received('documents.createVersion')).toEqual([{ label: 'Final' }]);
    // The save was sent before the Version, without waiting for the pause, so it froze what the
    // editor held.
    expect(
      fake
        .calls()
        .map((c) => c.endpoint)
        .filter((e) => e === 'documents.put' || e === 'documents.createVersion'),
    ).toEqual(['documents.put', 'documents.createVersion']);
    expect(screen.getByRole('textbox', { name: 'Label (optional)' })).toHaveProperty('value', '');
  });

  it('sends no label when it’s left blank', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'First');
    renderPage(persona.id, 'resume');
    await screen.findByText('No versions yet.');
    await userEvent.type(screen.getByRole('textbox', { name: 'Label (optional)' }), '   ');
    await userEvent.click(saveVersion());

    expect(await screen.findByText('Saved as v1')).toBeDefined();
    expect(fake.received('documents.createVersion')).toEqual([{ label: null }]);
    expect(await historyLinks()).toEqual([expect.stringMatching(/^v1 · [^·]+$/)]);
  });

  it('says when the latest Version already has this text', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Same');
    fake.seedVersion(persona.id, 'resume', 'Old');
    fake.seedVersion(persona.id, 'resume', 'Same');
    renderPage(persona.id, 'resume');
    await history();
    await userEvent.click(saveVersion());

    expect(await screen.findByText('v2 is already this text')).toBeDefined();
    expect(await historyLinks()).toHaveLength(2);
  });

  it('says so when another tab saved this text as a Version since the history loaded', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Same');
    renderPage(persona.id, 'resume');
    await screen.findByText('No versions yet.');
    fake.seedVersion(persona.id, 'resume', 'Same');
    await userEvent.type(screen.getByRole('textbox', { name: 'Label (optional)' }), 'Final');
    await userEvent.click(saveVersion());

    expect(await screen.findByText('v1 is already this text')).toBeDefined();
    expect(screen.getByRole('textbox', { name: 'Label (optional)' })).toHaveProperty(
      'value',
      'Final',
    );
  });

  it('saves what was typed while Save version waited on the pending save', async () => {
    const persona = fake.seedPersona();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('documents.put', async () => {
      await held;
    });
    renderPage(persona.id, 'resume');
    await screen.findByText('No versions yet.');

    const field = await editor();

    await userEvent.type(field, 'Ada');
    await userEvent.click(saveVersion());
    await waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));
    await userEvent.type(field, '!');
    release();

    expect(await screen.findByText('Saved as v1')).toBeDefined();
    expect(fake.received('documents.put')).toEqual([
      { text: 'Ada', revision: 0 },
      { text: 'Ada!', revision: 1 },
    ]);
    expect(fake.received('documents.createVersion')).toHaveLength(1);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Ada!');
  });

  it('saves no Version when the pending change couldn’t be saved', async () => {
    const persona = fake.seedPersona();

    fake.on('documents.put', serverError);
    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Ada');
    await userEvent.click(saveVersion());

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    expect(fake.received('documents.createVersion')).toEqual([]);
  });

  it('saves no Version when the draft changed elsewhere', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await userEvent.type(field, 'Mine');
    await userEvent.click(saveVersion());

    expect((await screen.findByRole('alert')).textContent).toContain(
      'changed in another tab or device',
    );
    expect(fake.received('documents.createVersion')).toEqual([]);
  });

  it('shows a failed save of the Version in a snackbar', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'First');
    fake.on('documents.createVersion', serverError);
    renderPage(persona.id, 'resume');
    await screen.findByText('No versions yet.');
    await userEvent.click(saveVersion());

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong. Please try again.',
    );
  });
});

describe('documentKindName', () => {
  it('names each kind of Document', () => {
    expect(documentKindName).toEqual({ resume: 'Resume', 'cover-letter': 'Cover letter' });
  });
});
