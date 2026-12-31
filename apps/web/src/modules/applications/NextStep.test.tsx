import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import type { Application, ApplicationStatus, Suggestion } from '@roundtable/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverError, setUpFakeApi, treeNode } from '../../shared/testing/fake-api';
import { freshModules } from '../../shared/testing/fresh-modules';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { unzipText } from '../../shared/testing/unzip';
import type { WordWriter } from '../personas';
import { applicationsQueryKey } from './queries';
import { statusShown } from './testing';

// The Next step on the application's page, through the real typed client and the in-memory API:
// what each step's actions do, and where focus goes. Which step it is has its own tests
// (next-step.test.ts). Tests run in Los Angeles (vite.config.ts), where it's 10:00 on Thursday,
// Dec 10, 2026. Inside AuthGate, as in the app (Submit names the file with the account's name):
// the session is the in-memory API's, signed in as Ada.
const fake = setUpFakeApi();

const modules = freshModules(async () => ({
  ...(await import('./ApplicationPage')),
  ...(await import('../identity')),
  ...(await import('../personas')),
  ...(await import('../../design-system')),
}));

const ACME_ID = '00000000-0000-4000-8000-000000000001';
const HOOLI_ID = '00000000-0000-4000-8000-000000000002';
const NOW = new Date('2026-12-10T10:00:00-08:00');
const JOB_URL = 'https://jobs.example.com/acme/1';
const HOUR = 3_600_000;

beforeEach(() => {
  // The clock runs on from NOW: which Documents list is the newer one is told by when it was read.
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval'],
    now: NOW,
    shouldAdvanceTime: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A saved Acme made as Backend, whose resume is written: ready to tailor once Claude connects. */
const seedSaved = (fields: Partial<Application> = {}) => {
  const persona = fake.seedPersona({ name: 'Backend' });

  fake.seedDocument(persona.id, 'resume', '# Ada');
  fake.seedApplication({
    id: ACME_ID,
    status: 'saved',
    appliedAt: null,
    jobUrl: JOB_URL,
    personaId: persona.id,
    ...fields,
  });

  return persona;
};

/** The same Acme with a tailored resume, so its step is Submit. */
const seedReady = () => {
  const persona = seedSaved();
  const version = fake.seedVersion(persona.id, 'resume', '# Ada');

  fake.seedFork(ACME_ID, 'resume', version.id, '# Ada, for Acme');

  return persona;
};

/** A tailored cover letter with `count` Suggestions waiting, which never change the step. */
const seedWaiting = (personaId: string, count: number) => {
  const version = fake.seedVersion(personaId, 'cover-letter', 'Dear Acme,');

  fake.seedFork(ACME_ID, 'cover-letter', version.id, 'Dear Acme,');

  for (let i = 0; i < count; i += 1) {
    fake.seedSuggestion(ACME_ID, 'cover-letter', { passage: 'Dear' });
  }
};

const seedSent = (status: ApplicationStatus = 'interviewing') =>
  fake.seedApplication({ id: ACME_ID, status, appliedAt: new Date('2026-12-01T12:00:00Z') });

/** The real Word writer, given the print tokens' sizes: jsdom has no stylesheets. */
const wordWriter = async (): Promise<WordWriter> => ({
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

/** Acme's page, or `ui` in its place, in the app's providers. */
const renderPage = (ui?: ReactNode) => {
  const { ApplicationPage, AuthGate, SnackbarProvider, createSnackbars } = modules();
  // The shell's cache shows an opted-in mutation's errors in a snackbar; this does the same.
  const snackbars = createSnackbars();

  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) snackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(
    ui ?? <ApplicationPage applicationId={ACME_ID} wordWriter={wordWriter} />,
    '/page',
  );

  render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { router, queryClient };
};

/** Acme's page, downloading through `wordWriter`. */
function ApplicationPageWith({
  wordWriter: writer,
}: {
  readonly wordWriter: () => Promise<WordWriter>;
}) {
  const { ApplicationPage } = modules();

  return <ApplicationPage applicationId={ACME_ID} wordWriter={writer} />;
}

/** Acme's page, and a button that shows Hooli's in its place, as following a link would. */
function EitherPage() {
  const [id, setId] = useState(ACME_ID);
  const { ApplicationPage } = modules();

  return (
    <>
      <button type="button" onClick={() => setId(HOOLI_ID)}>
        Show Hooli
      </button>
      <ApplicationPage applicationId={id} wordWriter={wordWriter} />
    </>
  );
}

const step = () => screen.findByRole('region', { name: 'Next step' });

/** The step's button `name`, once the step offers it. */
const action = async (name: string) => within(await step()).findByRole('button', { name });

/** Presses the step's button `name`, once what it has to load is in: until then it's another step. */
const press = async (name: string) => {
  await waitFor(async () => expect((await step()).textContent).not.toContain('Loading…'));
  await userEvent.click(await action(name));
};

/** The step's buttons and links, in order. */
const offered = async () => {
  const region = await step();

  return [...region.querySelectorAll('a, button')].map((element) => element.textContent);
};

const heading = () => screen.getByRole('heading', { name: 'Acme' });

const expectHeadingFocused = () => waitFor(() => expect(document.activeElement).toBe(heading()));

/** Waits for the page to have focused its heading as it opened, so later moves are the step's. */
const opened = async () => {
  await screen.findByRole('heading', { name: 'Acme' });
  await expectHeadingFocused();
};

const closed = (role: 'dialog' | 'alertdialog', name: string | RegExp) =>
  waitFor(() => expect(screen.queryByRole(role, { name })).toBeNull());

/** The status changes the page sent, without the time zone each carries. */
const sent = () =>
  fake.received('applications.update').map((payload) => {
    const { timeZone: _, ...changes } = payload;

    return changes;
  });

const stored = () => fake.application(ACME_ID);

/** Tailor with Claude's prompt for Acme. */
const PROMPT = `Use Roundtable to suggest edits to my resume for Engineer at Acme. (Application ${ACME_ID})`;

const TEN_MINUTES = 10 * 60_000;

/** The Tailor step's main action, a link to Claude. */
const claudeLink = async () =>
  within(await step()).findByRole('link', { name: 'Tailor with Claude' });

/**
 * Fakes `setTimeout` too, for a test that lets the 10-minute wait pass: the page ends it with a
 * timer. Time still runs on by itself, so Testing Library's waits keep working.
 */
const fakeTimeouts = () => {
  vi.useRealTimers();
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    now: NOW,
    shouldAdvanceTime: true,
  });
};

describe('NextStep: getting ready', () => {
  it('picks one of the active Personas, and moves on with focus on the heading', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    const backend = fake.seedPersona({ name: 'Backend' });

    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderPage();
    await opened();

    expect(await offered()).toContain('I already applied');
    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));

    const options = (await screen.findAllByRole('option')).map((option) => option.textContent);

    expect(options).toEqual(['None', 'Backend']);
    await userEvent.click(screen.getByRole('option', { name: 'Backend' }));

    expect(await within(await step()).findByText('Your persona has no resume yet.')).toBeDefined();
    expect(sent()).toEqual([{ personaId: backend.id }]);
    expect(await screen.findByText('Persona set to Backend.')).toBeDefined();
    await expectHeadingFocused();
    expect(
      within(await step())
        .getByRole('link', { name: 'Write your resume' })
        .getAttribute('href'),
    ).toBe(`/personas/${backend.id}/documents/resume`);
  });

  it('sends nothing when None, what the Application already has, is picked', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.seedPersona({ name: 'Backend' });
    renderPage();

    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'None' }));

    expect(within(await step()).getByRole('combobox', { name: 'Persona' }).textContent).toContain(
      'None',
    );
    expect(sent()).toEqual([]);
    expect(screen.queryByText('Persona cleared.')).toBeNull();
  });

  it('never says a picked Persona has no resume while its Documents are read', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    const backend = fake.seedPersona({ name: 'Backend' });

    fake.seedDocument(backend.id, 'resume', '# Ada');

    let release = () => {};

    fake.on('applications.update', () => {
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage();

    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Backend' }));

    expect(await within(await step()).findByText('Loading…')).toBeDefined();
    expect(await offered()).toEqual(['I already applied']);

    release();
    expect(await within(await step()).findByRole('link', { name: 'Connect Claude' })).toBeDefined();
  });

  it('says why a Persona couldn’t be saved, and keeps the picker', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.seedPersona({ name: 'Backend' });
    fake.on('applications.update', serverError);
    renderPage();

    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Backend' }));

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(within(await step()).getByRole('combobox', { name: 'Persona' }).textContent).toContain(
      'None',
    );
  });

  it('links to the Personas when none is active', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderPage();

    const link = await within(await step()).findByRole('link', { name: 'Add a persona' });

    expect(link.getAttribute('href')).toBe('/personas');
    expect(within(await step()).queryByRole('combobox')).toBeNull();
  });

  it('says why the Personas couldn’t be loaded, still offering I already applied', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.on('personas.list', serverError);
    renderPage();

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(await offered()).toEqual(['I already applied']);
  });

  it('says why the Documents couldn’t be loaded, still offering I already applied', async () => {
    seedSaved();
    fake.on('applications.listDocuments', serverError);
    renderPage();

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(await offered()).toEqual(['I already applied']);
  });

  it('shows the resume’s Suggestions in place, counting only the resume’s', async () => {
    const persona = seedReady();

    fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Ada' });
    fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Acme' });
    seedWaiting(persona.id, 1);
    renderPage();

    const cards = await within(await step()).findByRole('region', { name: 'Suggestions (2)' });

    expect(await within(cards).findAllByRole('listitem')).toHaveLength(2);
    expect(within(await step()).queryByRole('link', { name: /review/i })).toBeNull();
  });

  it('links to the account page’s Connect Claude section', async () => {
    seedSaved();
    renderPage();

    const link = await within(await step()).findByRole('link', { name: 'Connect Claude' });

    expect(link.getAttribute('href')).toBe('/account#connect-claude');
    expect(await offered()).toEqual([
      'Connect Claude',
      'Tailor it yourself',
      'Submit without tailoring',
      'I already applied',
    ]);
  });

  it('adds the job link, and moves on with focus on the heading', async () => {
    fake.seedConnectedApp();
    seedSaved({ jobUrl: null });
    renderPage();
    await opened();
    await press('Add the job link');

    const dialog = await screen.findByRole('dialog', { name: 'Job link' });
    const field = within(dialog).getByRole('textbox', { name: 'Job link' });

    await userEvent.type(field, 'ftp://jobs.example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      within(dialog).getByText('Enter a web address that starts with http:// or https://.'),
    ).toBeDefined();
    expect(sent()).toEqual([]);

    await userEvent.clear(field);
    await userEvent.type(field, ` ${JOB_URL} `);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await closed('dialog', 'Job link');
    expect(sent()).toEqual([{ jobUrl: JOB_URL }]);
    expect(await claudeLink()).toBeDefined();
    await expectHeadingFocused();
  });

  it('returns focus to what opened a dialog when the step is still the same', async () => {
    fake.seedConnectedApp();
    seedSaved({ jobUrl: null });
    renderPage();
    await opened();

    for (const [name, title] of [
      ['Add the job link', 'Job link'],
      ['Paste the description', 'Job description'],
      ['I already applied', 'When did you apply?'],
    ] as const) {
      await press(name);

      const dialog = await screen.findByRole('dialog', { name: title });

      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await closed('dialog', title);

      const opener = await action(name);

      await waitFor(() => expect(document.activeElement).toBe(opener));
    }
  });

  it('pastes the Job description in place of a link', async () => {
    fake.seedConnectedApp();
    seedSaved({ jobUrl: null });
    renderPage();
    await opened();
    await press('Paste the description');

    const dialog = await screen.findByRole('dialog', { name: 'Job description' });

    await userEvent.type(within(dialog).getByRole('textbox'), 'We want engines.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await closed('dialog', 'Job description');
    expect(fake.received('applications.putJobDescription')).toEqual([{ text: 'We want engines.' }]);
    expect(await claudeLink()).toBeDefined();
    await expectHeadingFocused();
  });

  it.each([true, false])(
    'Tailor it yourself copies the resume into a Fork and opens its page (connected: %s)',
    async (connected) => {
      if (connected) fake.seedConnectedApp();

      seedSaved();
      const { router } = renderPage();

      await press('Tailor it yourself');
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(`/applications/${ACME_ID}/documents/resume`),
      );
      expect(fake.received('applications.tailorFork')).toEqual([{ id: ACME_ID, kind: 'resume' }]);
    },
  );

  it('says why tailoring failed', async () => {
    fake.seedConnectedApp();
    seedSaved();
    fake.on('applications.tailorFork', () =>
      Response.json({ _tag: 'DocumentEmpty' }, { status: 409 }),
    );
    renderPage();
    await press('Tailor it yourself');

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      "There's nothing to save yet: this document is empty.",
    );
  });
});

describe('NextStep: Tailor with Claude', () => {
  it('links to Claude Desktop with the prompt, with Tailor it yourself among the quieter actions', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();

    const link = await claudeLink();

    expect(link.getAttribute('href')).toBe(
      `claude://claude.ai/new?q=${encodeURIComponent(PROMPT)}`,
    );
    expect(link.getAttribute('target')).toBeNull();
    expect(await offered()).toEqual([
      'Tailor with Claude',
      'Tailor it yourself',
      'Submit without tailoring',
      'I already applied',
    ]);
  });

  it('links to claude.ai in a new tab where the main pointer is coarse', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    fake.seedConnectedApp();
    seedSaved();
    renderPage();

    const link = await claudeLink();

    expect(link.getAttribute('href')).toBe(`https://claude.ai/new?q=${encodeURIComponent(PROMPT)}`);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');

    await userEvent.click(link);

    // The browser's link was the main action: only Copy prompt is added.
    expect(await offered()).toEqual([
      'Tailor with Claude',
      'Copy prompt',
      'Tailor it yourself',
      'Submit without tailoring',
      'I already applied',
    ]);
    vi.unstubAllGlobals();
  });

  it('once clicked, adds the browser’s link and Copy prompt, and says it’s waiting, once', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();

    expect(within(await step()).getByRole('status').textContent).toBe('');

    await userEvent.click(await claudeLink());

    const browser = await within(await step()).findByRole('link', {
      name: 'Use Claude in the browser',
    });

    expect(browser.getAttribute('href')).toBe(
      `https://claude.ai/new?q=${encodeURIComponent(PROMPT)}`,
    );
    expect(browser.getAttribute('target')).toBe('_blank');
    expect(browser.getAttribute('rel')).toBe('noopener noreferrer');
    expect(await offered()).toEqual([
      'Tailor with Claude',
      'Use Claude in the browser',
      'Copy prompt',
      'Tailor it yourself',
      'Submit without tailoring',
      'I already applied',
    ]);
    expect(
      within(await step())
        .getAllByRole('status')
        .map((s) => s.textContent),
    ).toEqual(['Waiting for suggestions from Claude']);
  });

  it('Copy prompt copies the prompt and says so, and starts no wait', async () => {
    fakeTimeouts();

    // Its own clipboard, which the copy writes to.
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await user.click(await claudeLink());
    // The wait the click started has passed.
    await act(() => vi.advanceTimersByTimeAsync(TEN_MINUTES));
    expect(within(await step()).getByRole('status').textContent).toBe('');

    await user.click(await action('Copy prompt'));

    expect(await navigator.clipboard.readText()).toBe(PROMPT);
    expect(await screen.findByText('Prompt copied.')).toBeDefined();
    expect(within(await step()).getByRole('status').textContent).toBe('');
  });

  it('says so when the clipboard refuses', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();

    const user = userEvent.setup();

    await user.click(await claudeLink());
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await user.click(await action('Copy prompt'));

    // The snackbar shows it, and its alert says it.
    expect(
      await screen.findAllByText('Couldn’t copy the prompt. Use Claude in the browser instead.'),
    ).not.toHaveLength(0);
  });

  it.each([
    ['Ask Claude again', seedReady],
    [
      'Tailor with Claude',
      () => {
        seedSaved();
      },
    ],
  ])('offers %s from Submit with a Connected app, doing the same', async (name, seed) => {
    fake.seedConnectedApp();
    seed();
    renderPage();

    if (name === 'Tailor with Claude') await press('Submit without tailoring');

    const link = await within(await step()).findByRole('link', { name });

    expect(link.getAttribute('href')).toBe(
      `claude://claude.ai/new?q=${encodeURIComponent(PROMPT)}`,
    );

    await userEvent.click(link);

    expect(await offered()).toEqual([
      'Download resume and open posting',
      'I applied',
      name,
      'Use Claude in the browser',
      'Copy prompt',
      ...(name === 'Tailor with Claude' ? ['Tailor it yourself'] : []),
      'I already applied',
    ]);
    expect(within(await step()).getByRole('status').textContent).toBe(
      'Waiting for suggestions from Claude',
    );
  });

  it('offers no Claude from Submit without a Connected app', async () => {
    seedReady();
    renderPage();

    expect(await action('I applied')).toBeDefined();
    expect(await offered()).toEqual([
      'Download resume and open posting',
      'I applied',
      'I already applied',
    ]);
  });
});

describe('NextStep: waiting for Claude’s Suggestions', () => {
  /** A Suggestion of Claude's, made as `suggest` makes it: tailoring the Fork first, if there's none. */
  const claudeSuggests = (fields: Partial<Suggestion> & Pick<Suggestion, 'passage'>) => {
    if (!fake.fork(ACME_ID, 'resume')) {
      const personaId = fake.application(ACME_ID)?.personaId ?? '';
      const version = fake.seedVersion(personaId, 'resume', '# Ada');

      fake.seedFork(ACME_ID, 'resume', version.id, '# Ada');
    }

    return fake.seedSuggestion(ACME_ID, 'resume', fields);
  };

  /** Claude replaces Suggestion `old` with one on the same passage. */
  const claudeReplaces = (old: Suggestion, replacement: string) => {
    fake.removeSuggestions(ACME_ID, 'resume', [old.id]);

    return claudeSuggests({
      passage: old.passage,
      replacement,
      replaced: { id: old.id, passage: old.passage, replacement: old.replacement },
    });
  };

  it('asks every 5 seconds, shows the Suggestions with no reload, and stops saying it waits', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());

    const before = fake.received('applications.listDocuments').length;

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(fake.received('applications.listDocuments').length).toBe(before + 1);

    claudeSuggests({ passage: 'Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(
      await within(await step()).findByRole('region', { name: 'Suggestions (1)' }),
    ).toBeDefined();
    await waitFor(async () =>
      expect(within(await step()).getByRole('status').textContent).toBe(''),
    );
  });

  it('keeps asking for the rest of the 10 minutes, so a replacement shows too', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());

    const first = claudeSuggests({ passage: 'Ada' });

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await within(await step()).findByRole('region', { name: 'Suggestions (1)' });

    claudeReplaces(first, 'Ada L.');
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(await within(await step()).findByText('Updated')).toBeDefined();
    // The message doesn't come back.
    expect(within(await step()).getByRole('status').textContent).toBe('');
  });

  it('stops after 10 minutes, and asks only on another click', async () => {
    fakeTimeouts();
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());
    await act(() => vi.advanceTimersByTimeAsync(TEN_MINUTES));

    expect(within(await step()).getByRole('status').textContent).toBe('');

    const after = fake.received('applications.listDocuments').length;

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(fake.received('applications.listDocuments').length).toBe(after);

    // A second click waits 10 minutes again, from now.
    await userEvent.click(await claudeLink());
    expect(within(await step()).getByRole('status').textContent).toBe(
      'Waiting for suggestions from Claude',
    );
    await act(() => vi.advanceTimersByTimeAsync(TEN_MINUTES - 10_000));
    expect(within(await step()).getByRole('status').textContent).toBe(
      'Waiting for suggestions from Claude',
    );
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(within(await step()).getByRole('status').textContent).toBe('');
  });

  it('asks on window focus, for the Suggestions only once the Documents name a Fork', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());

    const documents = fake.received('applications.listDocuments').length;

    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() =>
      expect(fake.received('applications.listDocuments').length).toBe(documents + 1),
    );
    expect(fake.received('applications.listSuggestions')).toEqual([]);

    claudeSuggests({ passage: 'Ada' });
    act(() => window.dispatchEvent(new Event('focus')));
    await within(await step()).findByRole('region', { name: 'Suggestions (1)' });

    const suggestions = fake.received('applications.listSuggestions').length;

    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() =>
      expect(fake.received('applications.listSuggestions').length).toBe(suggestions + 1),
    );
  });

  it('keeps what it showed when a read fails, and the next one tries again', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());
    claudeSuggests({ passage: 'Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await within(await step()).findByRole('region', { name: 'Suggestions (1)' });

    fake.on('applications.listDocuments', serverError);
    fake.on('applications.listSuggestions', serverError);
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(within(await step()).getByRole('region', { name: 'Suggestions (1)' })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();

    fake.off('applications.listDocuments');
    fake.off('applications.listSuggestions');
    claudeSuggests({ passage: '# Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(
      await within(await step()).findByRole('region', { name: 'Suggestions (2)' }),
    ).toBeDefined();
  });

  it('asks nothing while a decision is being sent, and goes on after it', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());
    claudeSuggests({ passage: 'Ada' });
    claudeSuggests({ passage: '# Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    const panel = await within(await step()).findByRole('region', { name: 'Suggestions (2)' });
    const release = fake.hold('applications.dismissSuggestion');

    const reads = () => [
      ...fake.received('applications.listDocuments'),
      ...fake.received('applications.listSuggestions'),
    ];

    const [dismiss] = within(panel).getAllByRole('button', { name: 'Dismiss' });

    if (dismiss) await userEvent.click(dismiss);

    const before = reads().length;

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(reads()).toHaveLength(before);

    release();
    expect(
      await within(await step()).findByRole('region', { name: 'Suggestions (1)' }),
    ).toBeDefined();

    const after = fake.received('applications.listSuggestions').length;

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() =>
      expect(fake.received('applications.listSuggestions').length).toBeGreaterThan(after),
    );
  });

  it('drops a read already on its way when a decision starts', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());

    const first = claudeSuggests({ passage: 'Ada' });
    const second = claudeSuggests({ passage: '# Ada' });

    await act(() => vi.advanceTimersByTimeAsync(5_000));

    const panel = await within(await step()).findByRole('region', { name: 'Suggestions (2)' });

    // The next read answers with the list from before the decision.
    const releaseRead = fake.hold('applications.listSuggestions', () =>
      Response.json([first, second]),
    );

    const asked = fake.received('applications.listSuggestions').length;

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() =>
      expect(fake.received('applications.listSuggestions').length).toBe(asked + 1),
    );

    const releaseDismiss = fake.hold('applications.dismissSuggestion');
    const [dismiss] = within(panel).getAllByRole('button', { name: 'Dismiss' });

    if (dismiss) await userEvent.click(dismiss);

    fake.off('applications.listSuggestions');
    releaseRead();
    releaseDismiss();

    expect(
      await within(await step()).findByRole('region', { name: 'Suggestions (1)' }),
    ).toBeDefined();
    // The decided card doesn't come back: the decision's start drops the read, as does its refresh.
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(within(await step()).getByRole('region', { name: 'Suggestions (1)' })).toBeDefined();
  });

  it('moves focus after a decision to the card that replaced the decided one first', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());

    const first = claudeSuggests({ passage: 'Ada' });

    claudeSuggests({ passage: '# Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    const panel = await within(await step()).findByRole('region', { name: 'Suggestions (2)' });
    const release = fake.hold('applications.dismissSuggestion');
    const [dismiss] = within(panel).getAllByRole('button', { name: 'Dismiss' });

    if (dismiss) await userEvent.click(dismiss);

    // Claude replaced it while the Dismiss was on its way.
    claudeReplaces(first, 'Ada L.');
    release();

    const replacement = await within(panel).findByText('Ada L.');

    await waitFor(() =>
      expect(replacement.closest('li')?.contains(document.activeElement)).toBe(true),
    );
  });

  it('stops once the Application isn’t saved', async () => {
    fake.seedConnectedApp();
    seedReady();
    renderPage();
    await userEvent.click(
      await within(await step()).findByRole('link', { name: 'Ask Claude again' }),
    );
    await press('I applied');
    await waitFor(() => expect(stored()?.status).toBe('applied'));
    expect(await action('Add round')).toBeDefined();
    expect(within(await step()).getByRole('status').textContent).toBe('');

    const after = fake.received('applications.listDocuments').length;

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(fake.received('applications.listDocuments').length).toBe(after);
  });

  it('moves focus to the card that replaced the focused one, and to the heading when a read changes the step', async () => {
    fake.seedConnectedApp();
    seedSaved();
    renderPage();
    await userEvent.click(await claudeLink());

    const first = claudeSuggests({ passage: 'Ada' });

    claudeSuggests({ passage: '# Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    const panel = await within(await step()).findByRole('region', { name: 'Suggestions (2)' });
    const [accept] = within(panel).getAllByRole('button', { name: 'Accept' });

    act(() => accept?.focus());
    claudeReplaces(first, 'Ada L.');
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    const replacement = await within(panel).findByText('Ada L.');

    await waitFor(() =>
      expect(replacement.closest('li')?.contains(document.activeElement)).toBe(true),
    );

    // Claude withdraws them all: the step is Submit, and focus goes to the heading.
    fake.removeSuggestions(ACME_ID, 'resume');
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await action('I applied')).toBeDefined();
    await expectHeadingFocused();
  });
});

describe('NextStep: Submit without tailoring', () => {
  it('submits without tailoring until the page is left, with focus on the heading', async () => {
    seedSaved();
    renderPage();
    await opened();
    await press('Submit without tailoring');

    expect(await offered()).toEqual([
      'Download resume and open posting',
      'I applied',
      'Tailor it yourself',
      'I already applied',
    ]);
    await expectHeadingFocused();
    // Remembered here only: nothing was sent.
    expect(sent()).toEqual([]);
  });

  it('forgets Submit without tailoring on another Application’s page', async () => {
    const persona = seedSaved();

    fake.seedApplication({
      id: HOOLI_ID,
      company: 'Hooli',
      status: 'saved',
      appliedAt: null,
      personaId: persona.id,
    });

    renderPage(<EitherPage />);
    await press('Submit without tailoring');
    expect(await action('I applied')).toBeDefined();

    // The same page, showing the other one.
    await userEvent.click(screen.getByRole('button', { name: 'Show Hooli' }));
    expect(await screen.findByRole('heading', { name: 'Hooli' })).toBeDefined();
    expect(await action('Submit without tailoring')).toBeDefined();
    expect(within(await step()).queryByRole('button', { name: 'I applied' })).toBeNull();
  });
});

describe('NextStep: Submit’s download', () => {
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
    // The download's own link is clicked by code; the posting's, by the user, never through this.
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

  /** The text of the downloaded Word file `index`, as its document's XML. */
  const wordXml = async (index = 0) =>
    unzipText(
      new Uint8Array(await (downloads[index]?.blob ?? new Blob()).arrayBuffer()),
      'word/document.xml',
    );

  const DOWNLOAD_AND_OPEN = 'Download resume and open posting';

  /** The step's download, a link to the posting once it can download. */
  const postingLink = async () =>
    within(await step()).findByRole('link', { name: DOWNLOAD_AND_OPEN });

  /** What the jsdom page does with a click on the posting's link: nothing, as a new tab would. */
  const stayOnPage = (event: MouseEvent) => {
    if (event.target instanceof HTMLAnchorElement && event.target.href === JOB_URL) {
      event.preventDefault();
    }
  };

  beforeEach(() => document.addEventListener('click', stayOnPage));
  afterEach(() => document.removeEventListener('click', stayOnPage));

  it('opens the posting in a new tab and downloads the tailored resume from one click', async () => {
    fake.seedPaperSize('a4');
    seedReady();
    renderPage();

    const link = await postingLink();

    expect(link.getAttribute('href')).toBe(JOB_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');

    await userEvent.click(link);

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]?.name).toBe('Ada - Resume - Acme.docx');

    const xml = await wordXml();

    expect(xml).toContain('Ada, for Acme');
    // The account's Paper size: A4.
    expect(xml).toContain('<w:pgSz w:w="11906" w:h="16838"');
  });

  it('only downloads, as a button, without a job link', async () => {
    seedSaved({ jobUrl: null });

    const version = fake.seedVersion(fake.application(ACME_ID)?.personaId ?? '', 'resume', '# A');

    fake.seedFork(ACME_ID, 'resume', version.id, '# Ada, for Acme');
    renderPage();

    await press('Download resume');

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(within(await step()).queryByRole('link', { name: /download/i })).toBeNull();
  });

  it('downloads the Persona’s draft when there’s no Fork', async () => {
    seedSaved();
    renderPage();
    await press('Submit without tailoring');
    await userEvent.click(await postingLink());

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(await wordXml()).toContain('Ada');
    expect(await wordXml()).not.toContain('for Acme');
  });

  it('is an off button while the resume is empty', async () => {
    const persona = seedSaved();
    const version = fake.seedVersion(persona.id, 'resume', '# Ada');

    fake.seedFork(ACME_ID, 'resume', version.id, '');
    renderPage();

    await waitFor(() => expect(fake.received('applications.getFork')).toHaveLength(1));
    // Once the read has answered, it's still off.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await action(DOWNLOAD_AND_OPEN)).toHaveProperty('disabled', true);
    expect(within(await step()).queryByRole('link', { name: DOWNLOAD_AND_OPEN })).toBeNull();
  });

  it('is an off button until the Paper size is known', async () => {
    seedReady();
    fake.on('me.getPreferences', () => new Promise(() => {}));
    renderPage();

    expect(await action(DOWNLOAD_AND_OPEN)).toHaveProperty('disabled', true);
    expect(await action('I applied')).toHaveProperty('disabled', false);
  });

  it('is an off button while the resume is read', async () => {
    seedReady();

    const release = fake.hold('applications.getFork');

    renderPage();

    expect(await action(DOWNLOAD_AND_OPEN)).toHaveProperty('disabled', true);

    release();
    expect(await postingLink()).toBeDefined();
  });

  it('is an off button, saying why, when the resume can’t be read', async () => {
    seedReady();
    fake.on('applications.getFork', serverError);
    renderPage();

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Couldn’t load your resume to download it. Something went wrong. Please try again.',
    );
    expect(await action(DOWNLOAD_AND_OPEN)).toHaveProperty('disabled', true);
  });

  it('downloads at Letter, saying why, when the Paper size can’t be read', async () => {
    seedReady();
    fake.on('me.getPreferences', serverError);
    renderPage();

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Couldn’t load your paper size, so the download is Letter. Something went wrong. Please try again.',
    );
    await userEvent.click(await postingLink());

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(await wordXml()).toContain('<w:pgSz w:w="12240" w:h="15840"');
  });

  it('says in the step why the Word writer failed, until the next press', async () => {
    seedReady();

    let fail = true;

    renderPage(
      <ApplicationPageWith
        wordWriter={() =>
          fail
            ? Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
            : wordWriter()
        }
      />,
    );
    await userEvent.click(await postingLink());

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      "Couldn't load this. Reload the page.",
    );
    expect(downloads).toEqual([]);

    fail = false;
    await userEvent.click(await postingLink());

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(within(await step()).queryByRole('alert')).toBeNull();
  });

  it('still says why the Word writer failed after the step changes and comes back', async () => {
    fake.seedConnectedApp();
    seedReady();
    renderPage(
      <ApplicationPageWith
        wordWriter={() =>
          Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
        }
      />,
    );
    await userEvent.click(await postingLink());

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      "Couldn't load this. Reload the page.",
    );

    // Claude suggests an edit while the page waits: the step is the Suggestions'.
    await userEvent.click(
      await within(await step()).findByRole('link', { name: 'Ask Claude again' }),
    );
    fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Ada' });
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    const panel = await within(await step()).findByRole('region', { name: 'Suggestions (1)' });

    expect(within(await step()).queryByRole('link', { name: DOWNLOAD_AND_OPEN })).toBeNull();

    // Dismissed, it's Submit again, and the step still says why the download failed.
    await userEvent.click(within(panel).getByRole('button', { name: 'Dismiss' }));

    expect(await postingLink()).toBeDefined();
    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      "Couldn't load this. Reload the page.",
    );
    expect(downloads).toEqual([]);
  });

  it('starts no other download while one runs', async () => {
    seedReady();

    let finish = () => {};

    const loaded = new Promise<void>((resolve) => {
      finish = resolve;
    });

    renderPage(
      <ApplicationPageWith
        wordWriter={async () => {
          await loaded;

          return wordWriter();
        }}
      />,
    );

    const link = await postingLink();

    await userEvent.click(link);
    await userEvent.click(link);
    finish();

    await waitFor(() => expect(downloads).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(downloads).toHaveLength(1);
  });

  it('never asks about pending Suggestions to download; I applied still does', async () => {
    seedWaiting(seedReady().id, 1);
    renderPage();

    await userEvent.click(await postingLink());

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await userEvent.click(await action('I applied'));
    expect(await screen.findByRole('alertdialog')).toBeDefined();
  });

  it('keeps I applied working, before and after a download', async () => {
    seedReady();
    renderPage();
    await userEvent.click(await postingLink());
    await waitFor(() => expect(downloads).toHaveLength(1));
    await press('I applied');

    await waitFor(() => expect(statusShown()).toBe('Applied'));
  });
});

describe('NextStep: I applied', () => {
  it('sends the Application in one click, without a date, and moves on', async () => {
    seedReady();
    renderPage();
    await opened();
    await press('I applied');

    await waitFor(() => expect(statusShown()).toBe('Applied'));
    expect(fake.received('applications.update')).toEqual([
      { status: 'applied', timeZone: 'America/Los_Angeles' },
    ]);
    expect(await action('Add round')).toBeDefined();
    await expectHeadingFocused();
  });

  // What the confirm asks and when is `useSend`'s (UnreviewedSuggestions.test.tsx): here, that I
  // applied sends through it, and where focus goes.
  it('asks first while Suggestions wait, returning focus to I applied', async () => {
    const question = '1 suggestion hasn’t been reviewed. Apply anyway?';

    seedWaiting(seedReady().id, 1);
    renderPage();
    await opened();

    const button = await action('I applied');

    await userEvent.click(button);

    let confirm = await screen.findByRole('alertdialog', { name: question });

    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await closed('alertdialog', question);
    expect(sent()).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(button));

    await userEvent.click(button);
    confirm = await screen.findByRole('alertdialog', { name: question });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Apply' }));

    await closed('alertdialog', question);
    expect(sent()).toEqual([{ status: 'applied' }]);
    await expectHeadingFocused();
  });

  it('shows a failure in a snackbar, and the status the server has', async () => {
    seedReady();
    fake.on('applications.update', serverError);
    renderPage();
    await press('I applied');

    // The snackbar's announced copy: no dialog is open to show it in.
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(statusShown()).toBe('Saved');
    expect(await action('I applied')).toBeDefined();
  });
});

describe('NextStep: I already applied', () => {
  const open = async () => {
    await press('I already applied');

    const dialog = await screen.findByRole('dialog', { name: 'When did you apply?' });

    return { dialog, field: within(dialog).getByLabelText('Applied on') };
  };

  const save = (dialog: HTMLElement) =>
    userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

  const setDay = async (field: HTMLElement, day: string) => {
    await userEvent.clear(field);
    await userEvent.type(field, day);
  };

  it('opens on today, which sends no date', async () => {
    seedReady();
    renderPage();
    await opened();

    const { dialog, field } = await open();

    expect(field).toHaveProperty('value', '2026-12-10');
    await save(dialog);

    await closed('dialog', 'When did you apply?');
    expect(sent()).toEqual([{ status: 'applied' }]);
    await expectHeadingFocused();
  });

  it.each(['2026-11-20', '2000-01-02'])('sends noon of %s in the user’s time zone', async (day) => {
    seedReady();
    renderPage();

    const { dialog, field } = await open();

    await setDay(field, day);
    await save(dialog);

    await closed('dialog', 'When did you apply?');
    // Los Angeles is 8 hours behind UTC on each.
    expect(sent()).toEqual([{ status: 'applied', appliedAt: new Date(`${day}T20:00:00.000Z`) }]);
    expect(await screen.findByText(/^Applied \d/)).toBeDefined();
  });

  it.each([
    ['', 'Enter the day you applied.'],
    ['2000-01-01', `Enter a day from ${new Date(2000, 0, 2).toLocaleDateString()} on.`],
    ['2026-12-11', 'Enter a day no later than today.'],
  ])('refuses "%s", sending nothing, until it’s changed', async (day, problem) => {
    seedReady();
    renderPage();

    const { dialog, field } = await open();

    await userEvent.clear(field);

    if (day) await userEvent.type(field, day);

    // Judged only once it's submitted.
    expect(within(dialog).queryByText(problem)).toBeNull();
    await save(dialog);

    expect(within(dialog).getByText(problem)).toBeDefined();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(sent()).toEqual([]);

    await setDay(field, '2026-12-01');
    expect(within(dialog).queryByText(problem)).toBeNull();
  });

  it('warns inside the dialog while Suggestions wait, without a second question', async () => {
    const persona = seedReady();

    renderPage();
    await action('I already applied');
    // Suggested since the page read its Documents: the dialog reads them again.
    seedWaiting(persona.id, 2);

    const { dialog } = await open();

    expect(
      await within(dialog).findByText(
        '2 suggestions haven’t been reviewed. Applying deletes them.',
      ),
    ).toBeDefined();
    await save(dialog);
    await closed('dialog', 'When did you apply?');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(sent()).toEqual([{ status: 'applied' }]);
  });

  it('warns from the list it has while it reads the Suggestions again', async () => {
    const persona = seedReady();

    seedWaiting(persona.id, 2);
    renderPage();
    await action('I already applied');

    const release = fake.hold('applications.listDocuments');
    const { dialog } = await open();

    expect(
      within(dialog).getByText('2 suggestions haven’t been reviewed. Applying deletes them.'),
    ).toBeDefined();
    release();
  });

  it('says Suggestions may wait when they can’t be read', async () => {
    seedReady();
    renderPage();
    await action('I already applied');
    fake.on('applications.listDocuments', serverError);

    const { dialog } = await open();

    expect(
      await within(dialog).findByText(
        'Suggestions may be waiting for review. Applying deletes them.',
      ),
    ).toBeDefined();
  });

  it('stays open with why it failed', async () => {
    seedReady();
    fake.on('applications.update', serverError);
    renderPage();

    const { dialog } = await open();

    await save(dialog);
    expect((await within(dialog).findByText(/^Something went wrong/)).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(stored()?.status).toBe('saved');
  });

  it('stays open when the step becomes another, then sends focus to the heading', async () => {
    seedReady();
    const { queryClient } = renderPage();

    await opened();
    const { dialog } = await open();

    // Its Persona cleared in another tab: the step is now to pick one.
    fake.changeApplication(ACME_ID, { personaId: null });
    await act(() => queryClient.invalidateQueries({ queryKey: applicationsQueryKey }));

    const behind = screen.getByRole('region', { name: 'Next step', hidden: true });

    await waitFor(() => expect(behind.textContent).not.toContain('Ready to send'));
    expect(screen.getByRole('dialog', { name: 'When did you apply?' })).toBe(dialog);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await closed('dialog', 'When did you apply?');
    // The new step has an I already applied too, but it isn't the button that opened this one.
    await expectHeadingFocused();
  });
});

describe('NextStep: interviewing', () => {
  const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

  it('rates the finished Round, naming the next one, then prepares for it', async () => {
    seedSent();
    fake.seedRound(ACME_ID, { interviewType: 'recruiter_screen', startsAt: at(-24) });

    const next = fake.seedRound(ACME_ID, { interviewType: 'coding', startsAt: at(24) });

    renderPage();
    await opened();

    expect(await within(await step()).findByText('How did Recruiter screen 1 go?')).toBeDefined();
    expect((await step()).textContent).toContain('Next: Coding 1, ');

    const link = within(await step()).getByRole('link', { name: 'Go to its prep' });

    expect(link.getAttribute('href')).toBe(`#prep-${next.id}`);
    await userEvent.click(link);
    expect(document.activeElement).toBe(document.getElementById(`prep-${next.id}`));

    await press('Rate Recruiter screen 1');

    const dialog = await screen.findByRole('alertdialog', { name: /Recruiter screen 1/ });

    await userEvent.type(within(dialog).getByRole('textbox'), 'Went well');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await closed('alertdialog', /Recruiter screen 1/);
    expect(await action('Prepare for Coding 1')).toBeDefined();
    await expectHeadingFocused();

    await press('Prepare for Coding 1');
    expect(document.activeElement).toBe(document.getElementById(`prep-${next.id}`));
  });

  it('says how far the next Round’s Prep is', async () => {
    seedSent();
    fake.seedRound(ACME_ID, { startsAt: at(-24) });

    const task = (n: number, done: boolean) => ({
      id: `00000000-0000-4000-8000-0000000000c${n}`,
      title: `Task ${n}`,
      skillId: null,
      completedAt: done ? NOW : null,
    });

    fake.seedRound(ACME_ID, {
      startsAt: at(24),
      prepTasks: [task(1, true), task(2, false), task(3, false)],
    });
    renderPage();

    await waitFor(async () => expect((await step()).textContent).toContain('Prep 1 of 3 done'));
  });

  it('moves on once the Round it prepares for is finished, while the page stays open', async () => {
    seedSent();
    fake.seedRound(ACME_ID, {
      interviewType: 'coding',
      startsAt: at(-1),
      durationMinutes: 61,
    });
    renderPage();
    expect(await action('Prepare for Coding 1')).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(await action('Rate Coding 1')).toBeDefined();
  });

  it('adds a Round, and prepares for it', async () => {
    seedSent('applied');
    renderPage();
    await opened();
    await press('Add round');

    const dialog = await screen.findByRole('dialog', { name: 'Add a round' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add round' }));
    await closed('dialog', 'Add a round');
    expect(await action('Prepare for Recruiter screen 1')).toBeDefined();
    await expectHeadingFocused();
  });

  it('gives Add round the Application’s Persona, so it picks its one Skill for the type', async () => {
    const design = treeNode({ name: 'System design', interviewTypes: ['system_design'] });

    fake.seedSkillTree([design, treeNode({ name: 'SQL' })]);
    seedSent('applied');

    const persona = fake.seedPersona({
      name: 'Platform',
      allSkills: [{ id: design.id, inherited: true, subskillIds: [] }],
    });

    fake.changeApplication(ACME_ID, { personaId: persona.id });
    renderPage();
    await opened();
    await press('Add round');

    const dialog = await screen.findByRole('dialog', { name: 'Add a round' });

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Interview type' }));
    await userEvent.click(await screen.findByRole('option', { name: 'System design' }));

    const skills = await within(dialog).findByRole('group', { name: 'Platform: System design' });

    expect(
      within(skills).getByRole('checkbox', { name: 'System design' }).getAttribute('aria-checked'),
    ).toBe('true');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add round' }));
    await closed('dialog', 'Add a round');
    expect(fake.received('applications.createRound')).toEqual([
      expect.objectContaining({ interviewType: 'system_design', skillIds: [design.id] }),
    ]);
  });

  it.each([
    ['I got an offer', 'interviewing', 'offer', 'Offer'],
    ['I was rejected', 'applied', 'rejected', 'Rejected'],
    ['Accept', 'offer', 'accepted', 'Accepted'],
    ['Decline', 'offer', 'withdrawn', 'Withdrawn'],
  ] as const)('%s on an Application that’s %s sets %s', async (name, from, to, label) => {
    seedSent(from);
    renderPage();
    await opened();
    await press(name);

    await waitFor(() => expect(statusShown()).toBe(label));
    expect(fake.received('applications.update')).toEqual([
      { status: to, timeZone: 'America/Los_Angeles' },
    ]);
    await expectHeadingFocused();
  });

  it.each(['accepted', 'rejected', 'withdrawn'] as const)(
    'shows no step for an Application that’s %s',
    async (status) => {
      seedSent(status);
      renderPage();
      await opened();

      expect(screen.queryByRole('region', { name: 'Next step' })).toBeNull();
    },
  );
});
