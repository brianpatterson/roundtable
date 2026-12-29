import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setUpFakeApi } from '../shared/testing/fake-api';
import { setUpApp } from './testing';

// The app's pages (ADR-0049), through the whole shell at the browser's own URL, against the
// in-memory API: signing in, the applications table and each application's page.
const fake = setUpFakeApi();

/** Opens the app at a path, as typing it in the address bar (or reloading it) would. */
const openApp = setUpApp();

const ACME_ID = '00000000-0000-4000-8000-000000000001';
const MISSING_ID = '00000000-0000-4000-8000-000000000009';

beforeEach(() => {
  fake.seedApplication({ id: ACME_ID, company: 'Acme', jobTitle: 'Engineer' });
  // Unscheduled, so the Agenda reads the same whenever the test runs.
  fake.seedRound(ACME_ID);
});

const findApplicationPage = async (company = 'Acme') => {
  expect(await screen.findByRole('heading', { name: company })).toBeDefined();
  expect(window.location.pathname).toBe(`/applications/${ACME_ID}`);
};

const findTable = async () => {
  expect(await screen.findByRole('table')).toBeDefined();
  expect(window.location.pathname).toBe('/applications');
};

const findAgenda = async () => {
  expect(await screen.findByRole('heading', { name: 'Agenda' })).toBeDefined();
  expect(window.location.pathname).toBe('/');
};

/** Which of the navigation's links is marked as the current page, by name. */
const currentPages = () =>
  within(screen.getByRole('navigation', { name: 'Pages' }))
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);

/**
 * Makes the window phone-sized until `vi.unstubAllGlobals()`: jsdom has no `matchMedia` of its
 * own. Returns `resize`, which widens (true) or narrows (false) it again.
 */
const narrowWindow = () => {
  let wide = false;
  const listeners = new Set<() => void>();

  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return wide;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));

  return (toWide: boolean) =>
    act(() => {
      wide = toWide;
      listeners.forEach((listener) => listener());
    });
};

describe('App: the Agenda and the Applications table', () => {
  it('shows the Agenda at /, marked as the current page', async () => {
    await openApp('/');

    await findAgenda();
    expect(await screen.findByRole('link', { name: 'Acme – Engineer' })).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
    expect(currentPages()).toEqual(['Agenda']);
  });

  it('shows the Applications table at /applications, marked as the current page', async () => {
    await openApp('/applications');

    await findTable();
    expect(screen.queryByRole('heading', { name: 'Agenda' })).toBeNull();
    expect(currentPages()).toEqual(['Applications']);
  });

  it('lists Agenda, Applications and Personas in the navigation, in that order', async () => {
    await openApp('/');
    await findAgenda();

    expect(
      within(screen.getByRole('navigation', { name: 'Pages' }))
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Agenda', 'Applications', 'Personas']);
  });

  it('opens the New application dialog from the top bar', async () => {
    await openApp('/personas');
    await screen.findByRole('heading', { name: 'Personas' });

    await userEvent.click(screen.getByRole('button', { name: 'New application' }));

    const dialog = await screen.findByRole('dialog', { name: 'New application' });

    expect(within(dialog).getByLabelText('Company')).toBeDefined();
    expect(window.location.pathname).toBe('/personas');
  });

  it('names the app in the top bar', async () => {
    await openApp('/');
    await findAgenda();

    const title = screen.getByRole('heading', { level: 1, name: 'Roundtable' });

    // jsdom calls every `header` a banner, the page's header in `main` too, which a browser doesn't.
    expect(screen.getAllByRole('banner')).toContain(title.closest('header'));
    expect(title.closest('main')).toBeNull();
  });

  it('opens the New application dialog from the top bar on a phone', async () => {
    narrowWindow();

    try {
      await openApp('/personas');
      await screen.findByRole('heading', { name: 'Personas' });

      // jsdom calls the page's header a banner too: the top bar is the one with the app's title.
      const topBar = screen
        .getAllByRole('banner')
        .find((banner) => within(banner).queryByRole('heading', { level: 1 }) !== null);

      await userEvent.click(within(topBar!).getByRole('button', { name: 'New application' }));

      expect(await screen.findByRole('dialog', { name: 'New application' })).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('closes the phone’s drawer when the window widens, so it isn’t open again on narrowing', async () => {
    const resize = narrowWindow();

    try {
      await openApp('/');
      await findAgenda();
      await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
      expect(await screen.findByRole('dialog', { name: 'Pages' })).toBeDefined();

      resize(true);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open navigation' })).toBeNull();

      resize(false);
      expect(await screen.findByRole('button', { name: 'Open navigation' })).toBeDefined();
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows an icon before each choice of Mode and Theme, and none before a Paper size', async () => {
    await openApp('/');
    await findAgenda();

    await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));

    const choices = within(await screen.findByRole('menu')).getAllByRole('menuitemradio');

    // System, Corporate and Letter, the chosen ones, show their check after the label as well.
    expect(
      choices.map((choice) => [choice.textContent, choice.querySelectorAll('svg').length]),
    ).toEqual([
      ['System', 2],
      ['Light', 1],
      ['Dark', 1],
      ['Fantasy', 1],
      ['Corporate', 2],
      ['Letter', 1],
      ['A4', 0],
    ]);
  });

  it('switches light and dark from Appearance in the account menu, and remembers it', async () => {
    await openApp('/');
    await findAgenda();

    await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));

    const appearance = within(await screen.findByRole('menu')).getByRole('group', {
      name: 'Appearance',
    });

    expect(
      within(appearance)
        .getByRole('menuitemradio', { name: 'System' })
        .getAttribute('aria-checked'),
    ).toBe('true');

    await userEvent.click(within(appearance).getByRole('menuitemradio', { name: 'Dark' }));

    expect(document.documentElement.dataset.mode).toBe('dark');
    expect(window.localStorage.getItem('roundtable.mode')).toBe('dark');

    await userEvent.click(within(appearance).getByRole('menuitemradio', { name: 'Light' }));

    expect(document.documentElement.dataset.mode).toBe('light');
    expect(window.localStorage.getItem('roundtable.mode')).toBe('light');
  });

  // Runs right after the test above picked Light: `setUpApp` puts back what it changed, and caches
  // the fake account's Corporate.
  it('starts the next test in the system Mode and Corporate, with nothing else stored', async () => {
    expect({ ...window.localStorage }).toEqual({ 'roundtable.look': 'corporate' });
    expect(document.documentElement.dataset.mode).toBeUndefined();
    expect(document.documentElement.dataset.theme).toBeUndefined();

    await openApp('/');
    await findAgenda();
    await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));

    expect(
      within(await screen.findByRole('menu'))
        .getByRole('menuitemradio', { name: 'System' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('shows the Personas page at /personas, marked as the current page', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    await openApp('/');
    await findAgenda();

    await userEvent.click(
      within(screen.getByRole('navigation', { name: 'Pages' })).getByRole('link', {
        name: 'Personas',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Personas' })).toBeDefined();
    expect(window.location.pathname).toBe('/personas');
    expect(currentPages()).toEqual(['Personas']);
    expect(await screen.findByRole('link', { name: 'Backend engineer' })).toBeDefined();
  });

  it('goes between them through the header, and marks neither on an application’s page', async () => {
    await openApp('/');
    await findAgenda();

    await userEvent.click(screen.getByRole('link', { name: 'Applications' }));
    await findTable();
    expect(currentPages()).toEqual(['Applications']);

    await userEvent.click(screen.getByRole('link', { name: 'Agenda' }));
    await findAgenda();
    expect(currentPages()).toEqual(['Agenda']);

    await userEvent.click(await screen.findByRole('link', { name: 'Acme – Engineer' }));
    await findApplicationPage();
    expect(currentPages()).toEqual([]);

    await userEvent.click(screen.getByRole('link', { name: 'Agenda' }));
    await findAgenda();
  });
});

describe('App: an application’s page', () => {
  it('opens from the company name in the table, and the back button returns to the table', async () => {
    await openApp('/applications');

    await userEvent.click(await screen.findByRole('link', { name: 'Acme' }));

    await findApplicationPage();
    expect(screen.getByText('Engineer')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();

    window.history.back();

    await findTable();
  });

  it('returns to the table through its link back to the applications', async () => {
    await openApp(`/applications/${ACME_ID}`);

    await findApplicationPage();
    await userEvent.click(screen.getByRole('link', { name: 'Back to my applications' }));

    await findTable();
  });

  it('doesn’t mark its link back to the applications as the current page', async () => {
    await openApp(`/applications/${ACME_ID}`);

    await findApplicationPage();
    expect(
      screen.getByRole('link', { name: 'Back to my applications' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('shows the application when its URL is opened directly or reloaded', async () => {
    await openApp(`/applications/${ACME_ID}`);

    await findApplicationPage();
    // The signed-in layout is still around it.
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });

  it('asks a signed-out user to sign in, then shows the application they opened', async () => {
    fake.endSession();
    await openApp(`/applications/${ACME_ID}`);

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await findApplicationPage();
  });

  it.each([
    ['one that doesn’t exist', MISSING_ID],
    ['a malformed id', 'not-an-id'],
  ])('says the application is not found for %s, with a way back', async (_, id) => {
    await openApp(`/applications/${id}`);

    expect(await screen.findByRole('heading', { name: 'Application not found' })).toBeDefined();
    await userEvent.click(screen.getByRole('link', { name: 'Back to my applications' }));

    await findTable();
  });

  it('shows a change made in the table', async () => {
    await openApp('/applications');

    // Seen once before the change, so a stale copy would be in the cache.
    await userEvent.click(await screen.findByRole('link', { name: 'Acme' }));
    await findApplicationPage();
    window.history.back();
    await findTable();

    await userEvent.click(screen.getByRole('combobox', { name: 'Status for Acme' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Offer' }));
    await waitFor(() => expect(fake.application(ACME_ID)?.status).toBe('offer'));

    await userEvent.click(screen.getByRole('link', { name: 'Acme' }));
    await findApplicationPage();

    expect(await screen.findByRole('button', { name: 'Status: Offer' })).toBeDefined();
  });

  it('returns to sign-in with a notice when the session has expired, as the table does', async () => {
    // The session runs out at the next call: it's refused, and Better Auth then finds none.
    fake.expireSessionAfter(0);
    await openApp(`/applications/${ACME_ID}`);

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('You were signed out. Sign in again.');
    expect(screen.queryByRole('button', { name: 'Account, Ada' })).toBeNull();
  });
});

describe('App: a Persona’s page', () => {
  const PERSONA_ID = '00000000-0000-4000-8000-000000000002';

  it('opens from the Personas page, unmarked in the header, and links back', async () => {
    fake.seedPersona({ id: PERSONA_ID, name: 'Backend engineer' });
    await openApp('/personas');

    await userEvent.click(await screen.findByRole('link', { name: 'Backend engineer' }));

    expect(await screen.findByRole('heading', { name: 'Backend engineer' })).toBeDefined();
    expect(window.location.pathname).toBe(`/personas/${PERSONA_ID}`);
    expect(currentPages()).toEqual([]);
    expect(
      screen.getByRole('link', { name: 'Back to my personas' }).getAttribute('aria-current'),
    ).toBeNull();

    await userEvent.click(screen.getByRole('link', { name: 'Back to my personas' }));
    expect(await screen.findByRole('heading', { name: 'Personas' })).toBeDefined();
    expect(window.location.pathname).toBe('/personas');
  });

  it('shows the Persona when its URL is opened directly', async () => {
    fake.seedPersona({ id: PERSONA_ID, name: 'Backend engineer' });
    await openApp(`/personas/${PERSONA_ID}`);

    expect(await screen.findByRole('heading', { name: 'Backend engineer' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });

  it('says a Persona that isn’t the user’s is not found, with a way back', async () => {
    await openApp(`/personas/${MISSING_ID}`);

    expect(await screen.findByRole('heading', { name: 'Persona not found' })).toBeDefined();
    await userEvent.click(screen.getByRole('link', { name: 'Back to my personas' }));
    expect(await screen.findByRole('heading', { name: 'Personas' })).toBeDefined();
  });

  it('opens a Document from the Persona’s page, and links back to it', async () => {
    fake.seedPersona({ id: PERSONA_ID, name: 'Backend engineer' });
    await openApp(`/personas/${PERSONA_ID}`);

    await userEvent.click(await screen.findByRole('link', { name: 'Cover letter' }));

    expect(
      await screen.findByRole('heading', { name: 'Cover letter · Backend engineer' }),
    ).toBeDefined();
    expect(window.location.pathname).toBe(`/personas/${PERSONA_ID}/documents/cover-letter`);

    await userEvent.click(screen.getByRole('link', { name: 'Back to Backend engineer' }));
    expect(await screen.findByRole('heading', { name: 'Backend engineer' })).toBeDefined();
  });

  it('says a Document of an unknown kind is not found', async () => {
    fake.seedPersona({ id: PERSONA_ID, name: 'Backend engineer' });
    await openApp(`/personas/${PERSONA_ID}/documents/portfolio`);

    expect(await screen.findByRole('heading', { name: 'Document not found' })).toBeDefined();
  });
});

describe('App: the Skills pages', () => {
  const SKILL_ID = '00000000-0000-4000-8000-000000000004';

  it('opens the Skills page from a Persona’s page, unmarked in the header, in the armory', async () => {
    const persona = fake.seedPersona({ name: 'Backend engineer' });

    fake.seedSkill({ id: SKILL_ID, name: 'System design' });
    await openApp(`/personas/${persona.id}`);

    await userEvent.click(await screen.findByRole('link', { name: 'Skills' }));

    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeDefined();
    expect(window.location.pathname).toBe('/skills');
    expect(currentPages()).toEqual([]);
    expect(screen.getByRole('region', { name: 'Skills' })).toBeDefined();

    await userEvent.click(await screen.findByRole('link', { name: 'System design' }));

    expect(await screen.findByRole('heading', { name: 'System design' })).toBeDefined();
    expect(window.location.pathname).toBe(`/skills/${SKILL_ID}`);

    await userEvent.click(screen.getByRole('link', { name: 'Back to my skills' }));
    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeDefined();
  });

  it('shows a Skill’s page when its URL is opened directly', async () => {
    fake.seedSkill({ id: SKILL_ID, name: 'System design' });
    await openApp(`/skills/${SKILL_ID}`);

    expect(await screen.findByRole('heading', { name: 'System design' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });

  it('says a Skill that isn’t the user’s is not found, with a way back', async () => {
    await openApp(`/skills/${MISSING_ID}`);

    expect(await screen.findByRole('heading', { name: 'Skill not found' })).toBeDefined();
    await userEvent.click(screen.getByRole('link', { name: 'Back to my skills' }));
    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeDefined();
  });
});

describe('App: a Version’s page', () => {
  const PERSONA_ID = '00000000-0000-4000-8000-000000000003';

  it('opens from the Document’s history, and Copy to draft goes back to the Document with its text', async () => {
    fake.seedPersona({ id: PERSONA_ID, name: 'Backend engineer' });
    fake.seedDocument(PERSONA_ID, 'resume', 'Today’s draft');

    const version = fake.seedVersion(PERSONA_ID, 'resume', 'The wording that worked', {
      label: 'Sent to Acme',
    });

    await openApp(`/personas/${PERSONA_ID}/documents/resume`);

    await userEvent.click(await screen.findByRole('link', { name: /^v1 · Sent to Acme · / }));

    expect(
      await screen.findByRole('heading', { name: 'Resume v1 – Sent to Acme · Backend engineer' }),
    ).toBeDefined();
    expect(window.location.pathname).toBe(`/versions/${version.id}`);
    expect(currentPages()).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Copy to draft' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Copy to draft' }),
    );

    expect(await screen.findByRole('textbox', { name: 'Resume' })).toHaveProperty(
      'value',
      'The wording that worked',
    );
    expect(window.location.pathname).toBe(`/personas/${PERSONA_ID}/documents/resume`);
  });

  it('says a Version that isn’t the user’s is not found', async () => {
    await openApp(`/versions/${MISSING_ID}`);

    expect(await screen.findByRole('heading', { name: 'Version not found' })).toBeDefined();
  });
});

describe('App: a Comparison’s page', () => {
  const PERSONA_ID = '00000000-0000-4000-8000-000000000005';

  /** A Persona's resume draft and two Versions of it. */
  const seed = () => {
    fake.seedPersona({ id: PERSONA_ID, name: 'Backend engineer' });
    fake.seedDocument(PERSONA_ID, 'resume', 'Ada\nEngineer at Initech');

    const v1 = fake.seedVersion(PERSONA_ID, 'resume', 'Ada\nAnalyst at Babbage');
    const v2 = fake.seedVersion(PERSONA_ID, 'resume', 'Ada\nEngineer at Babbage');

    return { v1, v2 };
  };

  it('compares a Version with its Document’s draft when that URL is opened directly', async () => {
    const { v1 } = seed();

    await openApp(`/personas/${PERSONA_ID}/documents/resume/compare/${v1.id}`);

    expect(await screen.findByRole('heading', { name: 'Resume v1 → draft' })).toBeDefined();
    expect(currentPages()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });

  it('compares two Versions when that URL is opened directly', async () => {
    const { v1, v2 } = seed();

    await openApp(`/versions/${v2.id}/compare/${v1.id}`);

    expect(await screen.findByRole('heading', { name: 'Resume v1 → v2' })).toBeDefined();
    expect(currentPages()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Account, Ada' })).toBeDefined();
  });
});

describe('App: a Fork’s page', () => {
  const PERSONA_ID = '00000000-0000-4000-8000-000000000003';
  const SAVED_ID = '00000000-0000-4000-8000-000000000004';

  it('opens at its URL, compares with its Version, and links back', async () => {
    fake.seedPersona({ id: PERSONA_ID });

    const version = fake.seedVersion(PERSONA_ID, 'resume', 'Ada\nAnalyst');

    fake.seedApplication({
      id: SAVED_ID,
      company: 'Initech',
      status: 'saved',
      personaId: PERSONA_ID,
    });
    fake.seedFork(SAVED_ID, 'resume', version.id, 'Ada\nEngineer');

    await openApp(`/applications/${SAVED_ID}/documents/resume`);

    expect(
      await screen.findByRole('heading', { name: 'Resume, tailored from v1 · Initech' }),
    ).toBeDefined();
    expect(currentPages()).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Compare with v1' }));

    expect(await screen.findByRole('heading', { name: 'Resume v1 → tailored' })).toBeDefined();
    expect(window.location.pathname).toBe(`/applications/${SAVED_ID}/documents/resume/compare`);

    await userEvent.click(screen.getByRole('link', { name: 'Back to Resume, tailored from v1' }));

    expect(await screen.findByRole('textbox', { name: 'Tailored resume' })).toBeDefined();
  });

  it('says a Fork the application doesn’t have is not found', async () => {
    await openApp(`/applications/${ACME_ID}/documents/cover-letter`);

    expect(
      await screen.findByRole('heading', { name: 'Tailored document not found' }),
    ).toBeDefined();
  });
});

describe('App: an unknown path', () => {
  it('shows a not-found page, with the header, and a link back to the Agenda', async () => {
    await openApp('/no-such-page');

    const heading = await screen.findByRole('heading', { name: 'Page not found' });

    // In the page's own area, beside the navigation.
    expect(screen.getByRole('main').contains(heading)).toBe(true);
    expect(currentPages()).toEqual([]);
    await userEvent.click(screen.getByRole('link', { name: 'Back to the agenda' }));

    await findAgenda();
  });
});

describe('App: the account page', () => {
  it('opens from the account menu, and lists the connected apps', async () => {
    fake.seedConnectedApp();
    await openApp('/');
    await findAgenda();
    await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Account' }));

    expect(await screen.findByRole('heading', { name: 'Account' })).toBeDefined();
    expect(window.location.pathname).toBe('/account');
    expect(await screen.findByRole('button', { name: 'Disconnect Claude' })).toBeDefined();
  });
});

describe('App: the privacy page', () => {
  it('shows signed in, outside the app’s pages', async () => {
    await openApp('/privacy');

    expect(await screen.findByRole('heading', { name: 'Privacy' })).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();
  });

  it('shows signed out, without asking to sign in', async () => {
    fake.endSession();
    await openApp('/privacy');

    expect(await screen.findByRole('heading', { name: 'Privacy' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
    expect(screen.getByRole('link', { name: 'your account page' }).getAttribute('href')).toBe(
      '/account',
    );
  });
});
