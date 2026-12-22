import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Application, Fork } from '@roundtable/contract';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { ForkComparisonPage, ForkPage } from './index';
import { forkQueryKey } from './queries';

// The pages call the real typed client, answered by the in-memory API (ADR-0071), which keeps
// Forks' revisions like the API: a save from an old revision is `DraftChanged`.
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

/**
 * Renders `page` at `path`, where the shell routes it. Pass the `queryClient` of an earlier render to open the page in the
 * same app, as following a link would: with its cache, and the saves it's still sending.
 */
const renderPage = (
  page: ReactNode,
  options: { readonly path?: string; readonly queryClient?: QueryClient } = {},
) => {
  const appSnackbars = createSnackbars();
  const queryClient = options.queryClient ?? newQueryClient(appSnackbars);
  const router = createTestRouter(page, options.path ?? '/here');

  const rendered = render(
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { ...rendered, queryClient, router };
};

/**
 * A saved Application at Acme, made as a Persona with three Versions of its resume, and its resume
 * Fork, tailored from v3. `fields` change the Application, `forkFields` the Fork.
 */
const seed = (fields: Partial<Application> = {}, forkFields: Partial<Fork> = {}) => {
  const persona = fake.seedPersona({ name: 'Backend engineer' });

  fake.seedVersion(persona.id, 'resume', 'Ada Lovelace\nAnalyst at Babbage');
  fake.seedVersion(persona.id, 'resume', 'Ada Lovelace\nEngineer at Babbage');

  const v3 = fake.seedVersion(persona.id, 'resume', '# Ada Lovelace\n\nEngineer at Initech');

  const application = fake.seedApplication({
    company: 'Acme',
    status: 'saved',
    appliedAt: null,
    personaId: persona.id,
    ...fields,
  });

  const fork = fake.seedFork(
    application.id,
    'resume',
    v3.id,
    '# Ada Lovelace\n\nEngineer at Acme',
    forkFields,
  );

  return { persona, v3, application, fork };
};

const editor = () => screen.findByRole('textbox', { name: 'Tailored resume' });

const preview = () => screen.getByRole('region', { name: 'Preview' });

/**
 * The Document a region shows: the paged preview also holds a copy to measure and one to print,
 * which nobody meets, so the text is found in the one exposed (jsdom's column is too narrow for
 * sheets, so it's the reflowed article).
 */
const shown = (region: HTMLElement) => within(within(region).getByRole('article'));

const saveStatus = () => screen.getByRole('status');

const linkTo = (name: string) => screen.getByRole('link', { name }).getAttribute('href');

const marked = (selector: string) =>
  Array.from(document.querySelectorAll(selector), (element) => element.textContent);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ForkPage: the Fork', () => {
  it('is headed by the Fork’s name and the company, with its text beside its preview', async () => {
    const { application } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    const field = await editor();

    expect(screen.getByRole('heading', { name: 'Resume, tailored from v3 · Acme' })).toBeDefined();
    expect(linkTo('Back to Acme')).toBe(`/applications/${application.id}`);
    expect(field).toHaveProperty('value', '# Ada Lovelace\n\nEngineer at Acme');
    expect(within(preview()).getByRole('heading', { name: 'Ada Lovelace' })).toBeDefined();
    expect(shown(preview()).getByText('Engineer at Acme')).toBeDefined();
  });

  it('prints the page on Download PDF, and says to save it as a PDF', async () => {
    const { application } = seed();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    expect(print).toHaveBeenCalledOnce();
    expect(screen.getByText('In the print dialog, choose “Save as PDF”.')).toBeDefined();
  });
});

// The Draft's own tests (draft.test.ts) cover its races on a controlled clock; these check that the
// page hands it the user's edits and shows its state, on the real timer.
describe('ForkPage: autosave', () => {
  it('previews each keystroke, then saves it from the Fork’s revision and says so', async () => {
    const { application } = seed();
    const { queryClient } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    const field = await editor();

    await userEvent.type(field, ', in Go');
    expect(shown(preview()).getByText('Engineer at Acme, in Go')).toBeDefined();

    await waitFor(() => expect(saveStatus().textContent).toBe('Saved'), SAVED);
    expect(fake.received('applications.putFork')).toEqual([
      { text: '# Ada Lovelace\n\nEngineer at Acme, in Go', revision: 1 },
    ]);
    expect(queryClient.getQueryData(forkQueryKey(application.id, 'resume'))).toMatchObject({
      text: '# Ada Lovelace\n\nEngineer at Acme, in Go',
      revision: 2,
    });
  });

  it('shows a failed save in a snackbar and keeps the text', async () => {
    const { application } = seed();

    fake.on('applications.putFork', serverError);
    renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    const field = await editor();

    await userEvent.type(field, '!');

    expect((await screen.findByRole('alert', {}, SAVED)).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    expect(saveStatus().textContent).toBe('Not saved');
  });

  it('stops when the Fork changed elsewhere, and Reload shows the latest', async () => {
    const { application, fork } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    const field = await editor();

    // Another tab saves first, so this page's save is from an old revision.
    fake.seedFork(application.id, 'resume', fork.versionId, 'From the other tab');
    await userEvent.type(field, '!');

    const alert = await screen.findByRole('alert', {}, SAVED);

    expect(alert.textContent).toContain('This tailored resume changed in another tab or device');

    await userEvent.click(within(alert).getByRole('button', { name: 'Reload' }));

    await waitFor(() => expect(field).toHaveProperty('value', 'From the other tab'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    [
      'the Fork was sent',
      (application: Application, fork: Fork) =>
        fake.seedFork(application.id, 'resume', fork.versionId, fork.text, {
          revision: fork.revision,
          sentAt: new Date(),
        }),
      'This tailored document was sent with the application, so it can no longer change.',
    ],
    [
      'the Application was sent',
      (application: Application) => fake.changeApplication(application.id, { status: 'applied' }),
      'This application was sent, so its tailored documents can no longer change.',
    ],
  ])('stops saving and says why when %s', async (_, send, message) => {
    const { application, fork } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    const field = await editor();

    send(application, fork);
    await userEvent.type(field, '!');

    await waitFor(
      () => expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([message]),
      SAVED,
    );

    await userEvent.type(field, '?');
    await new Promise((resolve) => setTimeout(resolve, 1200));

    expect(fake.received('applications.putFork')).toHaveLength(1);
  });

  // Back to a Fork already loaded, the page shows it at once, with no Loading… to close the editor.
  it('opens another Fork in place on its own text, after saving the last one’s edit', async () => {
    const acme = seed().application;

    const initech = seed(
      { company: 'Initech' },
      { text: '# Ada Lovelace\n\nEngineer at Initech, tailored' },
    ).application;

    let showApplication = (_id: string) => {};

    const IdFromRoute = () => {
      const [id, setId] = useState(acme.id);

      showApplication = setId;

      return <ForkPage applicationId={id} kind="resume" />;
    };

    renderPage(<IdFromRoute />);
    await editor();
    act(() => showApplication(initech.id));
    await screen.findByRole('heading', { name: 'Resume, tailored from v3 · Initech' });
    await userEvent.type(await editor(), '!');
    act(() => showApplication(acme.id));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Tailored resume' })).toHaveProperty(
        'value',
        '# Ada Lovelace\n\nEngineer at Acme',
      ),
    );
    expect(screen.getByRole('heading', { name: 'Resume, tailored from v3 · Acme' })).toBeDefined();
    await waitFor(() =>
      expect(fake.fork(initech.id, 'resume')?.text).toBe(
        '# Ada Lovelace\n\nEngineer at Initech, tailored!',
      ),
    );
  });

  it('waits for a save the last editor sent as it closed, then opens on what it saved', async () => {
    const { application } = seed();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('applications.putFork', async () => {
      await held;

      return undefined;
    });

    const closing = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await userEvent.type(await editor(), '!');
    closing.unmount();
    renderPage(<ForkPage applicationId={application.id} kind="resume" />, {
      queryClient: closing.queryClient,
    });

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();

    release();

    expect(await editor()).toHaveProperty('value', '# Ada Lovelace\n\nEngineer at Acme!');
  });

  it('saves an unsaved change at once when the page closes', async () => {
    const { application } = seed();
    const { unmount } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await userEvent.type(await editor(), '!');
    unmount();

    await waitFor(() =>
      expect(fake.fork(application.id, 'resume')?.text).toBe('# Ada Lovelace\n\nEngineer at Acme!'),
    );
  });
});

describe('ForkPage: Compare', () => {
  it('saves the pending edit first, then opens the Comparison', async () => {
    const { application } = seed();
    const { router } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await userEvent.type(await editor(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Compare with v3' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/applications/${application.id}/documents/resume/compare`,
      ),
    );
    expect(fake.received('applications.putFork')).toEqual([
      { text: '# Ada Lovelace\n\nEngineer at Acme!', revision: 1 },
    ]);
  });

  it('stays when the pending edit couldn’t be saved', async () => {
    const { application } = seed();

    fake.on('applications.putFork', serverError);

    const { router } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await userEvent.type(await editor(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Compare with v3' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong. Please try again.',
    );
    expect(router.state.location.pathname).toBe('/here');
  });

  it('opens the Comparison once saving stopped because the Application was sent', async () => {
    const { application } = seed();
    const { router } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    const field = await editor();

    fake.changeApplication(application.id, { status: 'applied' });
    await userEvent.type(field, '!');
    await screen.findByRole('alert', {}, SAVED);

    await userEvent.click(screen.getByRole('button', { name: 'Compare with v3' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/applications/${application.id}/documents/resume/compare`,
      ),
    );
    expect(fake.received('applications.putFork')).toHaveLength(1);
  });
});

describe('ForkPage: Discard', () => {
  it('asks first, then discards the Fork and returns to the application', async () => {
    const { application } = seed();

    const { router, queryClient } = renderPage(
      <ForkPage applicationId={application.id} kind="resume" />,
    );

    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    const dialog = screen.getByRole('alertdialog', { name: 'Discard the tailored resume?' });

    expect(
      within(dialog).getByText(
        "This deletes this application's copy. Your Persona's resume is unchanged.",
      ),
    ).toBeDefined();
    expect(fake.received('applications.discardFork')).toEqual([]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/applications/${application.id}`),
    );
    expect(fake.fork(application.id, 'resume')).toBeUndefined();
    expect(queryClient.getQueryData(forkQueryKey(application.id, 'resume'))).toBeUndefined();
  });

  it('drops the pending edit rather than saving it to the discarded Fork', async () => {
    const { application } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    await userEvent.type(await editor(), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    );

    await waitFor(() => expect(fake.fork(application.id, 'resume')).toBeUndefined());
    await new Promise((resolve) => setTimeout(resolve, 1200));

    expect(fake.received('applications.putFork')).toEqual([]);
  });

  it('keeps the Fork on Cancel', async () => {
    const { application } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.discardFork')).toEqual([]);
  });

  it('waits for the answer, and shows a failure in the dialog', async () => {
    const { application } = seed();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('applications.discardFork', async () => {
      await held;

      return serverError();
    });

    const { router } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await editor();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    const dialog = screen.getByRole('alertdialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeDefined();

    release();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(router.state.location.pathname).toBe('/here');
    expect(fake.fork(application.id, 'resume')).toBeDefined();
  });
});

describe('ForkPage: read-only', () => {
  it('says once, above the toolbar, why the Paper size couldn’t be read, and previews at Letter', async () => {
    const { application } = seed({}, { sentAt: new Date() });

    fake.on('me.getPreferences', serverError);
    renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    await screen.findByRole('region', { name: 'Text' });

    const alert = await screen.findByRole('alert');

    expect(screen.getAllByRole('alert')).toEqual([alert]);
    expect(alert.textContent).toBe('Something went wrong. Please try again.');
    expect(
      alert.compareDocumentPosition(screen.getByRole('button', { name: 'Download PDF' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(document.querySelector('style')?.textContent).toContain('size: 612pt 792pt');
  });

  it.each([
    ['an Application that isn’t saved', () => seed({ status: 'applied', appliedAt: new Date() })],
    ['a Fork that was sent', () => seed({}, { sentAt: new Date() })],
  ])('shows %s rendered, with Download PDF and Compare, and no editor or Discard', async (_, s) => {
    const { application } = s();
    const { router } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);
    const text = await screen.findByRole('region', { name: 'Text' });

    expect(screen.getByRole('heading', { name: 'Resume, tailored from v3 · Acme' })).toBeDefined();
    expect(shown(text).getByText('Engineer at Acme')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Compare with v3' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/applications/${application.id}/documents/resume/compare`,
      ),
    );
  });
});

describe('ForkPage: not found', () => {
  const expectNotFound = async (back: string, href: string) => {
    expect(
      await screen.findByRole('heading', { name: 'Tailored document not found' }),
    ).toBeDefined();
    expect(screen.getByText('It may have been discarded, or the link may be wrong.')).toBeDefined();
    expect(linkTo(back)).toBe(href);
    expect(screen.queryByRole('textbox')).toBeNull();
  };

  it('links back to the application when it has no Fork of that kind', async () => {
    const { application } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="cover-letter" />);

    await expectNotFound('Back to the application', `/applications/${application.id}`);
  });

  it('links back to the application when the Fork’s Version is missing', async () => {
    const { application } = seed({}, { versionId: MISSING_ID });

    renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await expectNotFound('Back to the application', `/applications/${application.id}`);
  });

  // The page is below the link's, so a link matching more than its exact path would be current.
  it.each([
    ['the application', true, 'Back to the application'],
    ['the Applications', false, 'Back to my applications'],
  ])('doesn’t mark the link back to %s as the current page', async (_, exists, back) => {
    const id = exists ? seed().application.id : MISSING_ID;
    const kind = exists ? 'cover-letter' : 'resume';

    renderPage(<ForkPage applicationId={id} kind={kind} />, {
      path: `/applications/${id}/documents/${kind}`,
    });

    await screen.findByRole('heading', { name: 'Tailored document not found' });
    expect(screen.getByRole('link', { name: back }).getAttribute('aria-current')).toBeNull();
  });

  it('links back to the application for a kind that isn’t a Document’s', async () => {
    const { application } = seed();

    renderPage(<ForkPage applicationId={application.id} kind="portfolio" />);

    await expectNotFound('Back to the application', `/applications/${application.id}`);
    expect(fake.received('applications.getFork')).toEqual([]);
  });

  // The unknown kind's disabled query reads the resume key, where the earlier page left an error.
  it('links back to the application for a kind that isn’t a Document’s, after a resume Fork failed to load', async () => {
    const { application } = seed();
    let showKind = (_kind: string) => {};

    const KindFromRoute = () => {
      const [kind, setKind] = useState('resume');

      showKind = setKind;

      return <ForkPage applicationId={application.id} kind={kind} />;
    };

    fake.on('applications.getFork', serverError);
    renderPage(<KindFromRoute />);
    await screen.findByRole('alert');
    act(() => showKind('portfolio'));

    await expectNotFound('Back to the application', `/applications/${application.id}`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['a missing Application (or another user’s)', MISSING_ID],
    ['a malformed id', 'not-an-id'],
  ])('links back to the Applications for %s', async (_, id) => {
    renderPage(<ForkPage applicationId={id} kind="resume" />);

    await expectNotFound('Back to my applications', '/applications');
  });

  it('shows why the Fork couldn’t load', async () => {
    const { application } = seed();

    fake.on('applications.getFork', serverError);
    renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('region', { name: 'Tailored document' })).toBeDefined();
    expect(linkTo('Back to the application')).toBe(`/applications/${application.id}`);
  });

  it('names its not-found region by its heading', async () => {
    renderPage(<ForkPage applicationId={MISSING_ID} kind="resume" />);

    expect(
      await screen.findByRole('region', { name: 'Tailored document not found' }),
    ).toBeDefined();
  });
});

describe('ForkPage: loading', () => {
  it('shows Loading… until the Application has loaded, even after its Fork and Version', async () => {
    const { application } = seed();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('applications.get', async () => {
      await held;

      return undefined;
    });

    const { queryClient } = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    // Only the Application is still loading.
    await waitFor(() => expect(fake.received('versions.get')).toHaveLength(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(1));

    expect(screen.getByText('Loading…')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
    // The page is never unnamed, and the way back is there before it loads.
    expect(screen.getByRole('region', { name: 'Tailored document' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Tailored document' })).toBeDefined();
    expect(linkTo('Back to the application')).toBe(`/applications/${application.id}`);

    release();

    expect(await editor()).toHaveProperty('value', '# Ada Lovelace\n\nEngineer at Acme');
  });
});

describe('ForkComparisonPage', () => {
  it('waits for a save of the Fork still being sent, then compares what it saved', async () => {
    const { application } = seed();
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('applications.putFork', async () => {
      await held;

      return undefined;
    });

    // The editor closes with an edit unsaved, so it sends it at once, and the Comparison opens.
    const editing = renderPage(<ForkPage applicationId={application.id} kind="resume" />);

    await userEvent.type(await editor(), ' Corp');
    editing.unmount();
    renderPage(<ForkComparisonPage applicationId={application.id} kind="resume" />, {
      queryClient: editing.queryClient,
    });

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Tailored document' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Resume v3 → tailored' })).toBeNull();

    release();

    expect(await screen.findByRole('heading', { name: 'Resume v3 → tailored' })).toBeDefined();
    expect(marked('ins')).toEqual(['Acme Corp']);
  });

  it('compares the Version before with the Fork as last saved after', async () => {
    const { application, v3 } = seed();

    renderPage(<ForkComparisonPage applicationId={application.id} kind="resume" />);

    expect(await screen.findByRole('heading', { name: 'Resume v3 → tailored' })).toBeDefined();
    expect(screen.getByText('Tailored')).toBeDefined();
    expect(marked('del')).toEqual(['Initech']);
    expect(marked('ins')).toEqual(['Acme']);
    expect(linkTo('Back to Resume, tailored from v3')).toBe(
      `/applications/${application.id}/documents/resume`,
    );
    expect(linkTo('Resume v3')).toBe(`/versions/${v3.id}`);
  });

  it('announces what was removed and what was added, not only by color', async () => {
    const { application } = seed();

    renderPage(<ForkComparisonPage applicationId={application.id} kind="resume" />);
    await screen.findByRole('heading', { name: 'Resume v3 → tailored' });

    expect(screen.getByText('Removed:').nextElementSibling?.textContent).toBe('Initech');
    expect(screen.getByText('Added:').nextElementSibling?.textContent).toBe('Acme');
  });

  it('says there are no differences when the Fork is still its Version’s text', async () => {
    const { application } = seed({}, { text: '# Ada Lovelace\n\nEngineer at Initech' });

    renderPage(<ForkComparisonPage applicationId={application.id} kind="resume" />);

    expect(await screen.findByRole('heading', { name: 'Resume v3 → tailored' })).toBeDefined();
    expect(screen.getByText('No differences')).toBeDefined();
  });

  it('doesn’t mark the link back to the Fork as the current page', async () => {
    const { application } = seed();
    const path = `/applications/${application.id}/documents/resume`;

    renderPage(<ForkComparisonPage applicationId={application.id} kind="resume" />, {
      path: `${path}/compare`,
    });
    await screen.findByRole('heading', { name: 'Resume v3 → tailored' });

    const back = screen.getByRole('link', { name: 'Back to Resume, tailored from v3' });

    expect(back.getAttribute('href')).toBe(path);
    expect(back.getAttribute('aria-current')).toBeNull();
  });

  it('says the Fork is not found when there’s none to compare', async () => {
    const { application } = seed();

    renderPage(<ForkComparisonPage applicationId={application.id} kind="cover-letter" />);

    expect(
      await screen.findByRole('heading', { name: 'Tailored document not found' }),
    ).toBeDefined();
    expect(linkTo('Back to the application')).toBe(`/applications/${application.id}`);
  });
});
