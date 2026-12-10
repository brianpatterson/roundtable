import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import { serverError, setUpFakeApi } from '../shared/testing/fake-api';
import { setUpApp } from './testing';

declare global {
  // React's switch for its act() warnings, which Testing Library turns on.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// Session expiry, for every module at once: the whole shell renders against the in-memory API.
// The session answers with a user; then the server's session expires, the way one runs out:
// applications calls answer 401 and Better Auth's session answers null.
const fake = setUpFakeApi();
const renderApp = setUpApp();

beforeEach(() => {
  fake.seedApplication({ company: 'Acme', jobTitle: 'Engineer', status: 'applied' });
});

afterEach(() => {
  vi.useRealTimers();
});

/** How many calls answered `status`, and from which endpoint. */
const answered = (status: number) => fake.calls().filter((call) => call.status === status);

/** How many reads of the applications list answered 500. */
const failedReads = () =>
  answered(500).filter((call) => call.endpoint === 'applications.list').length;

/** Renders the whole app at `path`: by default the applications table, which these tests use. */
const renderShell = (path = '/applications') => renderApp(path);

/** Every query and mutation of the signed-in app is gone; only the sign-in page's own remain. */
const expectSignedInCacheCleared = (queryClient: QueryClient) => {
  expect(queryClient.getQueryCache().findAll({ queryKey: ['applications'] })).toEqual([]);
  expect(queryClient.getMutationCache().getAll()).toEqual([]);
};

/** Opens the account menu (the avatar in the top bar). */
const openAccountMenu = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));

  return screen.findByRole('menu');
};

/** Adds Globex through the Applications page's New application dialog. */
const addApplication = async () => {
  await userEvent.click(
    within(screen.getByRole('main')).getByRole('button', { name: 'New application' }),
  );
  await screen.findByRole('dialog', { name: 'New application' });
  await userEvent.type(screen.getByLabelText('Company'), 'Globex');
  await userEvent.type(screen.getByLabelText('Job title'), 'Designer');
  await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));
};

const signOut = async () => {
  await openAccountMenu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
};

const expectSignInPageWithNotice = async () => {
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
  expect(screen.getByRole('status').textContent).toBe('You were signed out. Sign in again.');
  expect(screen.queryByRole('button', { name: 'Account, Ada' })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
};

describe('App: session expiry', () => {
  it('returns to the sign-in page, with a notice, when an applications query answers 401', async () => {
    fake.expireSessionAfter(0);
    const queryClient = await renderShell();

    await expectSignInPageWithNotice();
    expectSignedInCacheCleared(queryClient);
    // Not retried: asking again won't bring the session back. The page asks once each for the
    // applications and, for the New application dialogs, the Personas.
    expect(answered(401)).toHaveLength(2);
  });

  // The page's two reads (the applications, and the Personas for the dialogs) are signed in.
  it('returns to the sign-in page, with a notice, when an applications mutation answers 401', async () => {
    fake.expireSessionAfter(2);
    const queryClient = await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await addApplication();

    await expectSignInPageWithNotice();
    expectSignedInCacheCleared(queryClient);
  });

  it('returns to the sign-in page, with a notice and no snackbar, when a status change answers 401', async () => {
    fake.expireSessionAfter(2);
    const queryClient = await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await userEvent.click(screen.getByRole('combobox', { name: 'Status for Acme' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Offer' }));

    await expectSignInPageWithNotice();
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
    expectSignedInCacheCleared(queryClient);
  });

  it('returns to the sign-in page, with a notice and no snackbar, when a Document’s autosave answers 401', async () => {
    const persona = fake.seedPersona();
    const queryClient = await renderShell(`/personas/${persona.id}/documents/resume`);
    const field = await screen.findByRole('textbox', { name: 'Resume' });

    fake.endSession();
    await userEvent.type(field, 'Ada');

    await expectSignInPageWithNotice();
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
    expectSignedInCacheCleared(queryClient);
  });

  it('returns to the sign-in page, with a notice and no snackbar, when a Fork’s autosave answers 401', async () => {
    const persona = fake.seedPersona();
    const version = fake.seedVersion(persona.id, 'resume', 'From v1');
    const application = fake.seedApplication({ status: 'saved', personaId: persona.id });

    fake.seedFork(application.id, 'resume', version.id, 'Tailored');

    const queryClient = await renderShell(`/applications/${application.id}/documents/resume`);
    const field = await screen.findByRole('textbox', { name: 'Tailored resume' });

    fake.endSession();
    await userEvent.type(field, ' for Acme');

    await expectSignInPageWithNotice();
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
    expectSignedInCacheCleared(queryClient);
  });

  it('shows the signed-in app once the user signs in again, and no notice after signing out', async () => {
    fake.expireSessionAfter(0);
    const queryClient = await renderShell();

    await expectSignInPageWithNotice();
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    expect(within(await openAccountMenu()).getByText('Ada')).toBeDefined();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('status')).toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    await signOut();

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows no old notice when the new session later ends without a 401', async () => {
    fake.expireSessionAfter(0);
    await renderShell();

    await expectSignInPageWithNotice();
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();

    // The new session ends on the server; Better Auth finds out when the tab is shown again.
    fake.endSession();
    document.dispatchEvent(new Event('visibilitychange'));

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('retries a read that fails for another reason, and shows the list once it succeeds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let failingReads = 1;

    fake.on('applications.list', () => {
      if (failingReads === 0) return undefined;

      failingReads -= 1;

      return serverError();
    });
    await renderShell();

    await waitFor(() => expect(failedReads()).toBe(1));
    // TanStack waits a second before its first retry.
    await vi.advanceTimersByTimeAsync(1000);

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });

  it('retries a read that keeps failing three times, then shows the error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fake.on('applications.list', serverError);
    await renderShell();

    await waitFor(() => expect(failedReads()).toBe(1));
    // TanStack waits 1 s, 2 s, then 4 s between retries.
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    // Long past any further back-off: no fifth read.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(failedReads()).toBe(4);
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });

  it('keeps the user signed in, showing the error, when a sign-out fails', async () => {
    // The server's session stays.
    fake.on('auth.signOut', serverError);
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await signOut();

    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toBe("Couldn't sign out. Check your connection and try again.");
    // Above the page, on the page Surface: in the main, before the page's table.
    const main = screen.getByRole('main');

    expect(main.contains(alert)).toBe(true);
    expect(
      alert.compareDocumentPosition(within(main).getByRole('table')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
  });

  it('keeps the user signed in, showing the error, when a request fails for another reason', async () => {
    // A 500 has nothing to do with the session.
    fake.on('applications.create', serverError);
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await addApplication();

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    // Behind the dialog, which stays open with the error.
    expect(screen.getByRole('button', { name: 'Account, Ada', hidden: true })).toBeDefined();
  });
});

describe("App: the session's Theme", () => {
  it('applies and caches the Theme the account has', async () => {
    fake.seedUserTheme('corporate');
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await waitFor(() => expect(window.localStorage.getItem('roundtable.look')).toBe('corporate'));
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('applies and caches Fantasy when the account has it', async () => {
    fake.seedUserTheme('fantasy');
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await waitFor(() => expect(window.localStorage.getItem('roundtable.look')).toBe('fantasy'));
    expect(document.documentElement.dataset.theme).toBe('fantasy');
  });

  it.each([null, 'gothic'])(
    'forgets the cached Theme, and shows the default, when the account has %j',
    async (theme) => {
      fake.seedUserTheme(theme);
      await renderShell();

      expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
      await waitFor(() => expect(window.localStorage.getItem('roundtable.look')).toBeNull());
      expect(document.documentElement.dataset.theme).toBe('fantasy');
    },
  );

  it('applies a Theme the account changes to while signed in', async () => {
    fake.seedUserTheme(null);
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    expect(window.localStorage.getItem('roundtable.look')).toBeNull();

    // Changed on the server (another tab); Better Auth finds out when the tab is shown again.
    fake.seedUserTheme('corporate');
    document.dispatchEvent(new Event('visibilitychange'));

    await waitFor(() => expect(window.localStorage.getItem('roundtable.look')).toBe('corporate'));
    expect(screen.getByRole('row', { name: /Acme/ })).toBeDefined();
  });

  it('leaves the cached Theme as it is when the user signs out', async () => {
    fake.seedUserTheme('corporate');
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await waitFor(() => expect(window.localStorage.getItem('roundtable.look')).toBe('corporate'));

    await signOut();

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(window.localStorage.getItem('roundtable.look')).toBe('corporate');
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });
});

/** Fantasy's Frames sit in a Scene; Corporate's have none. */
const scene = () => document.querySelector('[data-scene]');

/** The navigation's links, as they read: Corporate's words or Fantasy's. */
const pageLinks = () =>
  within(screen.getByRole('navigation', { name: 'Pages' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

// The Look's own tests (`look/LookProvider.test.tsx`) cover each Theme's Frames and words, the
// first render and the paint a Theme changes in. This is the one case through the whole app: the
// session's Theme reaches the Look.
describe("App: the session's Look", () => {
  it('shows a Fantasy account in Fantasy’s Frame, tokens and words, though Corporate was cached', async () => {
    fake.seedUserTheme('fantasy');
    await renderShell();

    // Loading, before the session answers: the cached Corporate's signed-out Frame.
    expect(screen.getByText('Loading…')).toBeDefined();
    expect(scene()).toBeNull();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    expect(scene()?.getAttribute('data-scene')).toBe('map-room');
    expect(document.documentElement.dataset.theme).toBe('fantasy');
    expect(
      within(screen.getByRole('contentinfo')).getByRole('button', { name: 'New quest' }),
    ).toBeDefined();
    expect(pageLinks()).toEqual(['Adventure Log', 'Quests', 'Personas']);
  });
});

describe('App: the Theme choice', () => {
  /** The account menu's Theme group. */
  const themeGroup = async () =>
    within(await openAccountMenu()).getByRole('group', { name: 'Theme' });

  const checked = (group: HTMLElement) =>
    within(group)
      .getAllByRole('menuitemradio')
      .filter((item) => item.getAttribute('aria-checked') === 'true')
      .map((item) => item.textContent);

  /** Holds `PUT /api/me/theme` until the test lets it answer. */
  const holdSetTheme = () => {
    let answer: () => void = () => {};

    const answered = new Promise<undefined>((resolve) => {
      answer = () => resolve(undefined);
    });

    fake.on('me.setTheme', () => answered);

    return () => answer();
  };

  it('offers the Themes, Fantasy first, beside the Mode, with the account’s checked', async () => {
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    const group = await themeGroup();

    expect(
      within(group)
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent),
    ).toEqual(['Fantasy', 'Corporate']);
    expect(checked(group)).toEqual(['Corporate']);
  });

  it('applies a Theme only once the server stores it, then moves focus to the new Frame’s account button', async () => {
    const release = holdSetTheme();
    const queryClient = await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    const group = await themeGroup();

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Fantasy' }));

    // Asked, not applied: the choice shows, disabled, in Corporate's Frame.
    await waitFor(() => expect(fake.received('me.setTheme')).toEqual([{ theme: 'fantasy' }]));
    expect(checked(group)).toEqual(['Fantasy']);

    for (const item of within(group).getAllByRole('menuitemradio')) {
      expect(item.getAttribute('aria-disabled')).toBe('true');
    }

    expect(document.documentElement.dataset.theme).toBe('corporate');
    expect(scene()).toBeNull();

    release();

    // Fantasy's Frame, from the refetched session: the menu closed with Corporate's.
    await waitFor(() => expect(scene()).not.toBeNull());
    expect(document.documentElement.dataset.theme).toBe('fantasy');
    expect(window.localStorage.getItem('roundtable.look')).toBe('fantasy');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(pageLinks()).toEqual(['Adventure Log', 'Quests', 'Personas']);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account, Ada' })),
    );
    expect(screen.getByRole('contentinfo').contains(document.activeElement)).toBe(false);
    // And it succeeded: no error once the change has settled.
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
  });

  it('keeps the group disabled, showing the choice, when the menu is opened again while it’s stored', async () => {
    const release = holdSetTheme();

    await renderShell();
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await userEvent.click(
      within(await themeGroup()).getByRole('menuitemradio', { name: 'Fantasy' }),
    );
    await waitFor(() => expect(fake.received('me.setTheme')).toHaveLength(1));

    // Closed and opened again: the items are new, the call they started isn't over.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    const again = await themeGroup();

    expect(checked(again)).toEqual(['Fantasy']);
    await userEvent.click(within(again).getByRole('menuitemradio', { name: 'Corporate' }));
    expect(fake.received('me.setTheme')).toHaveLength(1);
    expect(document.documentElement.dataset.theme).toBe('corporate');

    release();

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('fantasy'));
    expect(fake.received('me.setTheme')).toEqual([{ theme: 'fantasy' }]);
  });

  it('shows the error, and keeps the Theme on screen, when the session can’t be read back', async () => {
    let stored = false;

    // The server stores it; the session read that follows fails.
    fake.on('me.setTheme', () => {
      stored = true;

      return undefined;
    });
    fake.on('auth.getSession', () => (stored ? serverError() : undefined));
    await renderShell();
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    const group = await themeGroup();

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Fantasy' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    await waitFor(() => expect(checked(group)).toEqual(['Corporate']));
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('shows the error, and keeps the Theme on screen, when the session reads back another Theme', async () => {
    // The server answers as if it stored the Theme, but the session still holds Corporate.
    fake.on('me.setTheme', () => Response.json({ theme: 'fantasy' }));
    await renderShell();
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    const group = await themeGroup();

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Fantasy' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    await waitFor(() => expect(checked(group)).toEqual(['Corporate']));
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('shows the error when the session read that cancelled its own fails', async () => {
    let stored = false;
    const held: ((answer: Response | undefined) => void)[] = [];

    fake.on('me.setTheme', () => {
      stored = true;

      return undefined;
    });
    // Once the Theme is stored, each session read waits until the test answers it.
    fake.on('auth.getSession', () =>
      stored
        ? new Promise<Response | undefined>((resolve) => {
            held.push(resolve);
          })
        : undefined,
    );
    await renderShell();
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await userEvent.click(
      within(await themeGroup()).getByRole('menuitemradio', { name: 'Fantasy' }),
    );
    await waitFor(() => expect(held).toHaveLength(1));

    // Another tab signs in mid-read: Better Auth starts another read and cancels the first.
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'better-auth.message',
        newValue: JSON.stringify({ event: 'session', data: { trigger: 'signin' } }),
      }),
    );
    await waitFor(() => expect(held.length).toBeGreaterThan(1));

    // The cancelled read answers first; the change waits for the later ones, which fail.
    held[0]?.(undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));

    for (const answer of held.slice(1)) answer(serverError());

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('waits for a session read that cancelled its own, and shows no error', async () => {
    let stored = false;
    const held: (() => void)[] = [];

    fake.on('me.setTheme', () => {
      stored = true;

      return undefined;
    });
    // Once the Theme is stored, each session read waits until the test lets it answer.
    fake.on('auth.getSession', () =>
      stored
        ? new Promise<undefined>((resolve) => {
            held.push(() => resolve(undefined));
          })
        : undefined,
    );
    const queryClient = await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await userEvent.click(
      within(await themeGroup()).getByRole('menuitemradio', { name: 'Fantasy' }),
    );
    await waitFor(() => expect(held).toHaveLength(1));

    // The tab is shown again mid-read: Better Auth starts another read and cancels the first.
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(held.length).toBeGreaterThan(1));

    // The cancelled read answers first, the session still Corporate; then the later ones.
    held[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.documentElement.dataset.theme).toBe('corporate');

    for (const answer of held.slice(1)) answer();

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('fantasy'));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
  });

  it('shows no error over the sign-in page when the session ends just after the change', async () => {
    let stored = false;

    fake.on('me.setTheme', () => {
      stored = true;

      return undefined;
    });
    fake.on('auth.getSession', () => (stored ? Response.json(null) : undefined));
    const queryClient = await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    await userEvent.click(
      within(await themeGroup()).getByRole('menuitemradio', { name: 'Fantasy' }),
    );

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
  });

  it('keeps the Theme, puts the choice back and shows the error when the server refuses it', async () => {
    fake.on('me.setTheme', serverError);
    await renderShell();
    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    const group = await themeGroup();

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'Fantasy' }));

    // In the shell's snackbar, announced through its alert.
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toHaveLength(1);
    await waitFor(() => expect(checked(group)).toEqual(['Corporate']));
    expect(
      within(group)
        .getAllByRole('menuitemradio')
        .map((item) => item.getAttribute('aria-disabled')),
    ).not.toContain('true');
    expect(document.documentElement.dataset.theme).toBe('corporate');
    expect(window.localStorage.getItem('roundtable.look')).toBe('corporate');
    expect(scene()).toBeNull();
  });
});

describe('App: signed out', () => {
  it("shows the sign-in page in the Theme's signed-out Frame: one main, the wordmark as the one h1", async () => {
    fake.endSession();
    await renderShell('/');

    const heading = await screen.findByRole('heading', { level: 2, name: 'Sign in' });
    const main = screen.getByRole('main');

    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Roundtable',
    ]);
    expect(main.contains(heading)).toBe(true);
    expect(within(main).getByRole('button', { name: 'Report a problem' })).toBeDefined();
  });
});

describe('App: report a problem', () => {
  /** Sends a report through the form; `open` shows it (a button, or the account menu's item). */
  const sendReport = async (description: string, open: () => Promise<void>) => {
    await open();
    await screen.findByRole('dialog', { name: 'Report a problem' });
    await userEvent.type(screen.getByLabelText('What went wrong?'), description);
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await screen.findByText(/^Report report-1\./);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  };

  it('is offered on the sign-in page, with no reply email filled in', async () => {
    fake.endSession();
    await renderShell('/');

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    await screen.findByRole('dialog', { name: 'Report a problem' });
    expect(screen.getByLabelText<HTMLInputElement>('Reply email').value).toBe('');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await sendReport('GitHub sign-in failed', () =>
      userEvent.click(screen.getByRole('button', { name: 'Report a problem' })),
    );
    expect(fake.received('support.createReport')).toEqual([
      {
        description: 'GitHub sign-in failed',
        replyEmail: null,
        pagePath: '/',
        // What the app asked the API before the report, through the real clients (ADR-0041).
        diagnostics: expect.objectContaining({
          requests: expect.arrayContaining([
            expect.objectContaining({ method: 'GET', path: '/api/auth/get-session' }),
            expect.objectContaining({ method: 'GET', path: '/api/auth-config', status: 200 }),
          ]),
        }),
      },
    ]);
  });

  it('is in the account menu when signed in, with the account email as the reply email', async () => {
    await renderShell();

    expect(await screen.findByRole('row', { name: /Acme/ })).toBeDefined();
    // Not in a footer: signed in, the account menu holds it.
    expect(screen.queryByRole('contentinfo')).toBeNull();

    await sendReport('The table is empty', async () => {
      await openAccountMenu();
      await userEvent.click(screen.getByRole('menuitem', { name: 'Report a problem' }));
    });
    // The menu's item is gone with the menu: focus returns to the button that opened it.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account, Ada' })),
    );
    expect(fake.received('support.createReport')).toEqual([
      {
        description: 'The table is empty',
        replyEmail: 'ada@example.com',
        pagePath: '/applications',
        diagnostics: expect.objectContaining({
          requests: expect.arrayContaining([
            expect.objectContaining({ method: 'GET', path: '/api/applications', status: 200 }),
          ]),
        }),
      },
    ]);
    // Still signed in: the report has nothing to do with the session.
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });
});
