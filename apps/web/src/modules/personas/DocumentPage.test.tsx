import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { MAX_DOCUMENT_TEXT } from '@roundtable/contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { DocumentPage } from './index';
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

// Pass the last render's client to open the page again in the same app, with the same cache, and
// `ui` to show something of the test's own in the page's place. `leave` goes to another page of
// the same app: the snackbars and the cache stay.
const renderPage = (
  personaId: string,
  kind: string,
  { queryClient: reused, ui }: { queryClient?: QueryClient; ui?: ReactNode } = {},
) => {
  const appSnackbars = createSnackbars();
  const queryClient = reused ?? newQueryClient(appSnackbars);

  const router = createTestRouter(
    ui ?? <DocumentPage personaId={personaId} kind={kind} />,
    `/personas/${personaId}/documents/${kind}`,
  );

  const app = (page: ReactNode) => (
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
    </SnackbarProvider>
  );

  const rendered = render(app(<TestRouterProvider router={router} />));

  return {
    ...rendered,
    queryClient,
    router,
    leave: () => rendered.rerender(app(<p>Another page</p>)),
  };
};

// Holds an endpoint's answers until `release` is called.
const hold = () => {
  let release = () => {};

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    release,
    override: async () => {
      await held;

      return undefined;
    },
  };
};

// The same page following the user from one Document to another, as the router keeps it mounted.
function SwitchingDocuments({ personaId }: { readonly personaId: string }) {
  const [kind, setKind] = useState('resume');

  return (
    <>
      <DocumentPage personaId={personaId} kind={kind} />
      <Button onClick={() => setKind(kind === 'resume' ? 'cover-letter' : 'resume')}>
        Open the other Document
      </Button>
    </>
  );
}

const editor = (name = 'Resume') => screen.findByRole('textbox', { name });

const preview = () => screen.getByRole('region', { name: 'Preview' });

/**
 * The Document the preview shows: the paged preview also holds a copy to measure and one to print,
 * which nobody meets, so the text is found in the one exposed (jsdom's column is too narrow for
 * sheets, so it's the reflowed article).
 */
const previewed = () => within(within(preview()).getByRole('article'));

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
    const back = screen.getByRole('link', { name: 'Back to my personas' });

    expect(back.getAttribute('href')).toBe('/personas');
    // The page is under /personas, but isn't the Personas page itself.
    expect(back.getAttribute('aria-current')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it.each([
    ['an unknown kind', () => fake.seedPersona().id, 'portfolio'],
    ['a malformed id', () => 'not-an-id', 'resume'],
  ])('asks the API for no draft for %s', async (_, id, kind) => {
    renderPage(id(), kind);

    await screen.findByRole('heading', { name: 'Document not found' });
    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    expect(fake.received('documents.get')).toEqual([]);
  });

  it('says the Document is not found once the Personas lack it, without waiting for the draft', async () => {
    fake.seedPersona();

    const draft = hold();

    fake.on('documents.get', draft.override);
    renderPage(MISSING_ID, 'resume');

    expect(await screen.findByRole('heading', { name: 'Document not found' })).toBeDefined();
    draft.release();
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
    expect(screen.getByRole('region', { name: 'Document' })).toBeDefined();
  });

  it('names its not-found region by its heading', async () => {
    renderPage(MISSING_ID, 'resume');

    expect(await screen.findByRole('region', { name: 'Document not found' })).toBeDefined();
  });

  it('reads Loading… under a Document heading and the way back while the Personas load', async () => {
    fake.seedPersona();

    const personas = hold();

    fake.on('personas.list', personas.override);
    renderPage(MISSING_ID, 'resume');

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Document' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Document' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my personas' })).toBeDefined();
    personas.release();
  });

  it('leads back to the Persona while the draft loads, once the Persona is known', async () => {
    const persona = fake.seedPersona({ name: 'Backend engineer' });
    const draft = hold();

    fake.on('documents.get', draft.override);
    renderPage(persona.id, 'resume');

    const back = await screen.findByRole('link', { name: 'Back to Backend engineer' });

    expect(back.getAttribute('href')).toBe(`/personas/${persona.id}`);
    // The page is under the Persona's path, but isn't the Persona's page itself.
    expect(back.getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Document' })).toBeDefined();
    expect(screen.getByText('Loading…')).toBeDefined();

    draft.release();
    expect(await screen.findByRole('heading', { name: 'Resume · Backend engineer' })).toBeDefined();
  });
});

describe('DocumentPage: the Document', () => {
  it('names the Document and the Persona, links back, and shows the draft beside its preview', async () => {
    const persona = fake.seedPersona({ name: 'Backend engineer' });

    fake.seedDocument(persona.id, 'resume', '# Ada Lovelace\n\nAnalyst.');
    renderPage(persona.id, 'resume');

    const field = await editor();

    expect(screen.getByRole('heading', { name: 'Resume · Backend engineer' })).toBeDefined();
    const back = screen.getByRole('link', { name: 'Back to Backend engineer' });

    expect(back.getAttribute('href')).toBe(`/personas/${persona.id}`);
    // The Document is under the Persona's path, but isn't the Persona's page itself.
    expect(back.getAttribute('aria-current')).toBeNull();
    expect(field).toHaveProperty('value', '# Ada Lovelace\n\nAnalyst.');
    expect(field.getAttribute('maxLength')).toBe(String(MAX_DOCUMENT_TEXT));
    expect(within(preview()).getByRole('heading', { name: 'Ada Lovelace' })).toBeDefined();
    expect(previewed().getByText('Analyst.')).toBeDefined();
  });

  it('previews the draft at the account’s Paper size, counting its pages', async () => {
    const persona = fake.seedPersona();

    fake.seedPaperSize('a4');
    fake.seedDocument(persona.id, 'resume', 'Analyst.');
    renderPage(persona.id, 'resume');
    await editor();

    // jsdom's column is narrow: the reflowed text, with the count of pages under it.
    expect(await within(preview()).findByText('1 page')).toBeDefined();
    expect(document.querySelector('style')?.textContent).toContain('size: 595.28pt 841.89pt');
  });

  it('says once, above the toolbar, why the Paper size couldn’t be read, and previews at Letter', async () => {
    const persona = fake.seedPersona();

    fake.on('me.getPreferences', serverError);
    fake.seedDocument(persona.id, 'resume', 'Analyst.');
    renderPage(persona.id, 'resume');
    await editor();

    const alert = await screen.findByRole('alert');

    expect(screen.getAllByRole('alert')).toEqual([alert]);
    expect(alert.textContent).toBe('Something went wrong. Please try again.');
    // Above the toolbar's Download PDF.
    expect(
      alert.compareDocumentPosition(screen.getByRole('button', { name: 'Download PDF' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(document.querySelector('style')?.textContent).toContain('size: 612pt 792pt');
  });

  it('opens the Document of the Persona in the URL, not another of the user’s', async () => {
    fake.seedPersona({ name: 'Analyst' });

    const persona = fake.seedPersona({ name: 'Backend engineer' });

    renderPage(persona.id, 'resume');
    await editor();

    expect(screen.getByRole('heading', { name: 'Resume · Backend engineer' })).toBeDefined();
  });

  it('shows each Document’s own draft as the user goes from one to another and back', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'My resume');
    fake.seedDocument(persona.id, 'cover-letter', 'My cover letter');
    renderPage(persona.id, 'resume', { ui: <SwitchingDocuments personaId={persona.id} /> });

    const other = async () =>
      userEvent.click(screen.getByRole('button', { name: 'Open the other Document' }));

    expect(await editor()).toHaveProperty('value', 'My resume');
    await other();
    expect(await editor('Cover letter')).toHaveProperty('value', 'My cover letter');
    // Back to a Document already loaded, so its editor opens at once.
    await other();
    expect(await editor()).toHaveProperty('value', 'My resume');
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

    expect(previewed().getByText('<b>bold</b>')).toBeDefined();
  });

  it('opens and saves an archived Persona’s Document', async () => {
    const persona = fake.seedPersona({ name: 'Old role', archivedAt: new Date() });

    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Still mine');

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Still mine');
  });
});

// The Draft's own tests (draft.test.ts) cover its races on a controlled clock; these check that the
// page shows its state and hands it the user's edits, on the real timer.
describe('DocumentPage: autosave', () => {
  it('previews each keystroke, then saves it and says so', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Hi');

    const { queryClient } = renderPage(persona.id, 'resume');
    const field = await editor();

    await userEvent.type(field, ' A');
    expect(previewed().getByText('Hi A')).toBeDefined();
    await userEvent.type(field, 'da');
    expect(previewed().getByText('Hi Ada')).toBeDefined();
    expect(saveStatus().textContent).toBe('');

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.received('documents.put')).toEqual([{ text: 'Hi Ada', revision: 1 }]);
    expect(queryClient.getQueryData(documentQueryKey(persona.id, 'resume'))).toMatchObject({
      text: 'Hi Ada',
      revision: 2,
    });
  });

  it('says “Saving…” while the save is sent', async () => {
    const persona = fake.seedPersona();
    const put = hold();

    fake.on('documents.put', put.override);
    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Ada');

    await waitFor(() => expect(saveStatus().textContent).toBe('Saving…'), SAVED);
    put.release();
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'));
  });

  it('shows a failed save in a snackbar and keeps the text', async () => {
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
  });
});

describe('DocumentPage: changed elsewhere', () => {
  it('says autosave stopped, and Reload shows the latest draft and focuses the editor', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    // Another tab saves first, so this page's save is from an old revision.
    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await userEvent.type(field, 'Mine');

    const alert = await screen.findByRole('alert', {}, SAVED);

    expect(alert.textContent).toBe(
      "This resume changed in another tab or device, so it isn't saved here. Reload to see the latest: your edit here will be discarded. Reload",
    );
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull();

    await userEvent.click(within(alert).getByRole('button', { name: 'Reload' }));

    await waitFor(() => expect(field).toHaveProperty('value', 'From the other tab'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('shows a failed Reload in a snackbar and keeps the alert', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await userEvent.type(field, 'Mine');

    const alert = await screen.findByRole('alert', {}, SAVED);

    fake.on('documents.get', serverError);
    await userEvent.click(within(alert).getByRole('button', { name: 'Reload' }));

    // The snackbar announces itself as a second alert, beside the page's.
    await waitFor(() =>
      expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain(
        'Something went wrong. Please try again.',
      ),
    );
    expect(alert.textContent).toContain('changed in another tab or device');
    expect(field).toHaveProperty('value', 'Mine');
  });

  it('reads the latest draft once however often Reload is pressed while it waits', async () => {
    const persona = fake.seedPersona();
    const { queryClient } = renderPage(persona.id, 'resume');
    const field = await editor();

    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await userEvent.type(field, 'Mine');

    const alert = await screen.findByRole('alert', {}, SAVED);
    const reload = within(alert).getByRole('button', { name: 'Reload' });
    const latest = hold();

    fake.on('documents.get', latest.override);
    await userEvent.click(reload);
    await userEvent.click(reload);
    latest.release();

    await waitFor(() => expect(field).toHaveProperty('value', 'From the other tab'));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    // Once as the page opened, once for Reload.
    expect(fake.received('documents.get')).toHaveLength(2);
  });

  it('keeps the latest draft, and says nothing, when the user leaves before Reload lands', async () => {
    const persona = fake.seedPersona();
    const { queryClient, leave } = renderPage(persona.id, 'resume');
    const field = await editor();

    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await userEvent.type(field, 'Mine');

    const alert = await screen.findByRole('alert', {}, SAVED);
    const latest = hold();

    fake.on('documents.get', latest.override);
    await userEvent.click(within(alert).getByRole('button', { name: 'Reload' }));
    leave();
    latest.release();

    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(documentQueryKey(persona.id, 'resume'))).toMatchObject({
      text: 'From the other tab',
    });
    expect(screen.queryByRole('alert')).toBeNull();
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
    const put = hold();
    const { unmount, queryClient } = renderPage(persona.id, 'resume');

    await userEvent.type(await editor(), 'Ada');
    fake.on('documents.put', put.override);
    unmount();
    await waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));

    renderPage(persona.id, 'resume', { queryClient });
    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();

    put.release();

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

    // Well before autosave's pause of a second would have sent it.
    await waitFor(() => expect(fake.received('documents.put')).toHaveLength(1), {
      timeout: 500,
    });
  });

  it('waits for the pause as usual when the tab is shown again', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');
    await userEvent.type(await editor(), 'Ada');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fake.received('documents.put')).toEqual([]);
    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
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

  it('asks again for the Versions only, not the Personas or the draft', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'First');
    renderPage(persona.id, 'resume');
    await screen.findByText('No versions yet.');

    const asked = () => ({
      personas: fake.received('personas.list').length,
      draft: fake.received('documents.get').length,
    });

    const before = asked();

    await userEvent.click(saveVersion());

    expect(await screen.findByText('Saved as v1')).toBeDefined();
    expect(await historyLinks()).toHaveLength(1);
    expect(asked()).toEqual(before);
  });

  it('saves without the browser sending the form itself, which would reload the page', async () => {
    const submits: boolean[] = [];
    const onSubmit = (e: Event) => submits.push(e.defaultPrevented);
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'First');
    document.addEventListener('submit', onSubmit);

    try {
      renderPage(persona.id, 'resume');
      await screen.findByText('No versions yet.');
      await userEvent.click(saveVersion());
      expect(await screen.findByText('Saved as v1')).toBeDefined();
    } finally {
      document.removeEventListener('submit', onSubmit);
    }

    expect(submits).toEqual([true]);
  });

  it('saves one Version however often Save version is pressed while it waits', async () => {
    const persona = fake.seedPersona();
    const created = hold();

    fake.seedDocument(persona.id, 'resume', 'First');
    fake.on('documents.createVersion', created.override);

    const { queryClient } = renderPage(persona.id, 'resume');

    await screen.findByText('No versions yet.');
    await userEvent.click(saveVersion());
    await userEvent.click(saveVersion());
    created.release();

    expect(await screen.findByText('Saved as v1')).toBeDefined();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(fake.received('documents.createVersion')).toHaveLength(1);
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

describe('DocumentPage: Import', () => {
  // A user can pick any file in the picker ("All files"), not only those `accept` offers.
  const user = userEvent.setup({ applyAccept: false });

  const importButton = () => screen.getByRole('button', { name: 'Import' });

  // The file input Import opens: hidden from everyone but the picker, so found beside its button.
  const choose = async (file: File) => {
    const input = importButton().parentElement?.querySelector('input[type="file"]');

    if (!(input instanceof HTMLInputElement)) throw new Error('No file input beside Import');

    await user.upload(input, file);
  };

  const markdownFile = (text: string, name = 'resume.md') => new File([text], name);

  const docxFile = async () => {
    const { Document, Packer, Paragraph } = await import('docx');

    return new File(
      [
        await Packer.toArrayBuffer(
          new Document({ sections: [{ children: [new Paragraph('Ada')] }] }),
        ),
      ],
      'resume.docx',
    );
  };

  const historyLinks = async () =>
    within(await screen.findByRole('list', { name: 'Versions' }))
      .getAllByRole('link')
      .map((link) => link.textContent);

  const idle = (queryClient: QueryClient) =>
    waitFor(() => expect(queryClient.isMutating()).toBe(0));

  it.each([
    ['of another type', 'resume.pdf', 'Ada', 'Choose a .docx, .md or .txt file.'],
    ['with no text', 'resume.md', '  \n', 'This file has no text.'],
    [
      'longer than a Document',
      'resume.md',
      'a'.repeat(MAX_DOCUMENT_TEXT + 1),
      'This file has more than 50,000 characters.',
    ],
    ['holding a NUL', 'resume.txt', 'Ada\0', "This file isn't a text document."],
  ])('refuses a file %s, saying why, and sends nothing', async (_, name, text, message) => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Mine');

    const { queryClient } = renderPage(persona.id, 'resume');
    const field = await editor();

    await choose(markdownFile(text, name));

    expect((await screen.findByRole('alert')).textContent).toContain(message);
    await idle(queryClient);
    expect(fake.received('documents.importDraft')).toEqual([]);
    expect(fake.received('documents.put')).toEqual([]);
    expect(field).toHaveProperty('value', 'Mine');
    expect(field).toHaveProperty('readOnly', false);
  });

  it('saves the pending edit, then replaces the draft, lists the Version and names it', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Old');
    renderPage(persona.id, 'resume');

    const field = await editor();

    await screen.findByText('No versions yet.');
    await user.type(field, ' text');
    await choose(markdownFile('# Imported\r\n\r\nNew.'));

    await waitFor(() => expect(field).toHaveProperty('value', '# Imported\n\nNew.'));
    expect(
      await screen.findByText(
        'Imported. Your previous draft is saved as Resume v1 – Before import.',
      ),
    ).toBeDefined();
    expect(await historyLinks()).toEqual([expect.stringMatching(/^v1 · Before import · /)]);
    expect(fake.received('documents.put')).toEqual([{ text: 'Old text', revision: 1 }]);
    expect(fake.received('documents.importDraft')).toEqual([
      { text: '# Imported\n\nNew.', revision: 2, label: 'Before import' },
    ]);
    expect(within(preview()).getByRole('heading', { name: 'Imported' })).toBeDefined();
    expect(field).toHaveProperty('readOnly', false);
  });

  it('says only “Imported.” when there was no previous draft to keep', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    await choose(markdownFile('Ada'));

    expect(await screen.findByText('Imported.')).toBeDefined();
    expect(field).toHaveProperty('value', 'Ada');
  });

  it('makes the editor read-only and Import disabled while it runs, then focuses Import', async () => {
    const persona = fake.seedPersona();
    const imported = hold();

    fake.seedDocument(persona.id, 'resume', 'Old');
    fake.on('documents.importDraft', imported.override);
    renderPage(persona.id, 'resume');

    const field = await editor();

    await choose(markdownFile('New'));

    await waitFor(() => expect(field).toHaveProperty('readOnly', true));
    expect(importButton()).toHaveProperty('disabled', true);

    imported.release();

    await waitFor(() => expect(document.activeElement).toBe(importButton()));
    expect(importButton()).toHaveProperty('disabled', false);
    expect(field).toHaveProperty('readOnly', false);
    expect(field).toHaveProperty('value', 'New');
  });

  it('focuses Import again after a refusal too', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');
    await editor();
    await choose(markdownFile('Ada', 'resume.pdf'));

    await waitFor(() => expect(document.activeElement).toBe(importButton()));
  });

  it('imports nothing, silently, when the pending edit couldn’t be saved', async () => {
    const persona = fake.seedPersona();

    fake.on('documents.put', serverError);

    const { queryClient } = renderPage(persona.id, 'resume');
    const field = await editor();

    await user.type(field, 'Mine');
    await choose(markdownFile('New'));

    // The save's own failure, said once by the Draft.
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    await idle(queryClient);
    expect(fake.received('documents.importDraft')).toEqual([]);
    expect(field).toHaveProperty('value', 'Mine');
    expect(field).toHaveProperty('readOnly', false);
  });

  it('reloads and says so when the draft changed elsewhere, without trying again', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Mine');

    const { queryClient } = renderPage(persona.id, 'resume');
    const field = await editor();

    // Another tab saves after this page read the draft.
    fake.seedDocument(persona.id, 'resume', 'From the other tab');
    await choose(markdownFile('New'));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Nothing was imported: this resume changed elsewhere.',
    );
    await waitFor(() => expect(field).toHaveProperty('value', 'From the other tab'));
    await idle(queryClient);
    expect(field).toHaveProperty('readOnly', false);
    expect(fake.received('documents.importDraft')).toHaveLength(1);
    expect(fake.document(persona.id, 'resume')?.text).toBe('From the other tab');
  });

  it.each([
    [
      'too many Versions',
      () => Response.json({ _tag: 'TooManyVersions' }, { status: 400 }),
      'You can have at most 500 versions across all your documents. Undo the changes since the latest version to save or send it.',
    ],
    ['a server error', serverError, 'Something went wrong. Please try again.'],
  ])('leaves the draft as it was, editable, on %s', async (_, answer, message) => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Mine');
    fake.on('documents.importDraft', answer);

    const { queryClient } = renderPage(persona.id, 'resume');
    const field = await editor();

    await choose(markdownFile('New'));

    expect((await screen.findByRole('alert')).textContent).toContain(message);
    await idle(queryClient);
    expect(field).toHaveProperty('value', 'Mine');
    expect(field).toHaveProperty('readOnly', false);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Mine');
  });

  it('says what a .docx leaves behind until dismissed, and not for a text file', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');

    const field = await editor();

    const notice = () =>
      screen.queryByText(/^Headers, footers and text boxes in the file weren't imported\./);

    await choose(await docxFile());
    await waitFor(() => expect(field).toHaveProperty('value', 'Ada'));

    const shown = notice();

    expect(shown?.textContent).toBe(
      "Headers, footers and text boxes in the file weren't imported. Check that your name and contact details came through. Dismiss",
    );
    // Above the editor's toolbar.
    expect(
      shown && shown.compareDocumentPosition(screen.getByRole('button', { name: 'Download PDF' })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(within(shown ?? document.body).getByRole('button', { name: 'Dismiss' }));
    expect(notice()).toBeNull();

    // Another .docx says it again, and a text file's import takes it away.
    await choose(await docxFile());
    await waitFor(() => expect(notice()).not.toBeNull());
    await choose(markdownFile('Plain'));
    await waitFor(() => expect(field).toHaveProperty('value', 'Plain'));
    expect(notice()).toBeNull();
  });
});

describe('DocumentPage: Compare with the latest Version', () => {
  it('has no Compare button without a Version', async () => {
    const persona = fake.seedPersona();

    renderPage(persona.id, 'resume');
    await screen.findByText('No versions yet.');

    expect(screen.queryByRole('button', { name: /^Compare/ })).toBeNull();
  });

  it('saves the pending edit first, then opens the latest Version compared with the draft', async () => {
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'First');
    fake.seedVersion(persona.id, 'resume', 'First');

    const latest = fake.seedVersion(persona.id, 'resume', 'Second');
    const { router } = renderPage(persona.id, 'resume');

    await userEvent.type(await editor(), ' and more');
    await userEvent.click(await screen.findByRole('button', { name: 'Compare with v2' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/personas/${persona.id}/documents/resume/compare/${latest.id}`,
      ),
    );
    expect(fake.received('documents.put')).toEqual([{ text: 'First and more', revision: 1 }]);
  });

  it('stays when the pending edit couldn’t be saved', async () => {
    const persona = fake.seedPersona();

    fake.seedVersion(persona.id, 'resume', 'First');
    fake.on('documents.put', serverError);

    const { router } = renderPage(persona.id, 'resume');

    await userEvent.type(await editor(), 'Ada');
    await userEvent.click(await screen.findByRole('button', { name: 'Compare with v1' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    expect(router.state.location.pathname).toBe(`/personas/${persona.id}/documents/resume`);
  });
});
