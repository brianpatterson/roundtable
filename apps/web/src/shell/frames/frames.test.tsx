import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18next from 'i18next';
import { useState, type ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUpFakeApi } from '../../shared/testing/fake-api';
import { FANTASY_LANGUAGE } from '../i18n';
import { resetAppBetweenTests } from '../testing';
import type { FrameProps } from './types';

// Changing Frame keeps the page, the shell's dialogs and the page's header (ADR-0112): the page is
// rendered once into the stable host, which the new Frame attaches; nothing remounts. Corporate's
// Frame is replaced by a stand-in, or by Fantasy's directly (`App.test.tsx` changes it through the
// Theme), through the signed-in shell's test-only `frame` prop, in a harness of the shell's own
// parts against the in-memory API.
const fake = setUpFakeApi();

resetAppBetweenTests();

/** Swaps the Frame the harness shows; `undefined` puts the Theme's back. */
let showFrame: (frame: ComponentType<FrameProps> | undefined) => void = () => {};

/**
 * Opens the signed-in app at `path` in the harness: the real providers, `AuthGate`, `Routes` and
 * `SignedInShell`, with fresh modules (Better Auth's session store outlives a test). Returns the
 * stand-in Frame and Fantasy's, both from this render's design system so their slots share the
 * shell's context.
 */
const renderShell = async (path: string) => {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  const { Providers, createQueryClient } = await import('../Providers');
  const { Routes } = await import('../router');
  const { SignedInShell } = await import('../SignedInShell');
  const { AuthGate } = await import('../../modules/identity');
  const { FantasyFrame } = await import('./FantasyFrame');

  const { createSnackbars, IconButton, Menu, NavigationItem, PageHeaderSlot } =
    await import('../../design-system');

  const snackbars = createSnackbars();

  // Its own chrome for the shell's parts: plain buttons, a list of links, the page.
  function StandInFrame({ navigation, account, newApplication, page }: FrameProps) {
    return (
      <>
        <header aria-label="Stand-in bar">
          <button type="button" {...newApplication.button}>
            Stand-in new application
          </button>
          <Menu
            trigger={
              <IconButton {...account.button} label="Stand-in account">
                {account.name}
              </IconButton>
            }
          >
            {account.menu}
          </Menu>
        </header>
        <nav aria-label="Stand-in pages">
          <ul>
            {navigation.map(({ to, label, icon: Icon, exact }) => (
              <NavigationItem key={to} to={to} icon={<Icon />} activeOptions={{ exact }}>
                {label}
              </NavigationItem>
            ))}
          </ul>
        </nav>
        <main aria-label="Stand-in page">
          <PageHeaderSlot />
          {page}
        </main>
      </>
    );
  }

  function Harness() {
    const [frame, setFrame] = useState<{ readonly frame?: ComponentType<FrameProps> }>({});

    showFrame = (next) => setFrame({ frame: next });

    return (
      <AuthGate>
        {(account) => (
          <Routes
            shell={(page) => <SignedInShell account={account} page={page} frame={frame.frame} />}
          />
        )}
      </AuthGate>
    );
  }

  render(
    <Providers snackbars={snackbars} queryClient={createQueryClient(snackbars)}>
      <Harness />
    </Providers>,
  );

  return { StandIn: StandInFrame, Fantasy: FantasyFrame };
};

const replaceFrame = (frame: ComponentType<FrameProps>) => act(() => showFrame(frame));

const standInButton = (name: string) =>
  within(screen.getByRole('banner', { name: 'Stand-in bar', hidden: true })).getByRole('button', {
    name,
    hidden: true,
  });

// The parts are the shell's: a Frame that only places them gets the same account menu, navigation
// and sign-out notice as Corporate's, with focus wired through them.
describe("Frames: the shell's parts, in any Frame", () => {
  it('gives the account menu: who is signed in, the Mode, and Report a problem, which returns focus to its button', async () => {
    const { StandIn } = await renderShell('/applications');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(StandIn);

    const account = standInButton('Stand-in account');

    await userEvent.click(account);
    const menu = await screen.findByRole('menu');

    expect(within(menu).getByText('Ada')).toBeDefined();
    expect(within(menu).getByText('ada@example.com')).toBeDefined();
    expect(
      within(within(menu).getByRole('group', { name: 'Appearance' }))
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent),
    ).toEqual(['System', 'Light', 'Dark']);
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeDefined();

    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Dark' }));
    expect(document.documentElement.dataset.mode).toBe('dark');
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'System' }));

    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Report a problem' }));
    const dialog = await screen.findByRole('dialog', { name: 'Report a problem' });

    expect(within(dialog).getByLabelText<HTMLInputElement>('Reply email').value).toBe(
      'ada@example.com',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(account));
  });

  it('gives the navigation: each main page, the current one marked on its own address only', async () => {
    const { StandIn } = await renderShell('/applications');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(StandIn);

    const pages = screen.getByRole('navigation', { name: 'Stand-in pages' });
    const links = within(pages).getAllByRole('link');

    expect(links.map((link) => [link.textContent, link.getAttribute('aria-current')])).toEqual([
      ['Agenda', null],
      ['Applications', 'page'],
      ['Personas', null],
    ]);

    await userEvent.click(within(pages).getByRole('link', { name: 'Personas' }));

    await waitFor(() =>
      expect(
        within(pages).getByRole('link', { name: 'Personas' }).getAttribute('aria-current'),
      ).toBe('page'),
    );
    expect(within(pages).getByRole('link', { name: 'Agenda' }).getAttribute('aria-current')).toBe(
      null,
    );
  });
});

describe('Frames: changing Frame', () => {
  it("keeps what was typed in the page, and moves focus to the new Frame's account button", async () => {
    const persona = fake.seedPersona();
    const { StandIn } = await renderShell(`/personas/${persona.id}/documents/resume`);
    const field = await screen.findByRole('textbox', { name: 'Resume' });

    await userEvent.type(field, 'Ada Lovelace');
    expect(document.activeElement).toBe(field);

    await replaceFrame(StandIn);

    expect(screen.queryByRole('button', { name: 'Account, Ada' })).toBeNull();
    const page = screen.getByRole('main', { name: 'Stand-in page' });
    const still = within(page).getByRole('textbox', { name: 'Resume' });

    // The same element, not a new one with the value restored.
    expect(still).toBe(field);
    expect(still).toHaveProperty('value', 'Ada Lovelace');
    expect(document.activeElement).toBe(standInButton('Stand-in account'));
  });

  it("keeps the New application dialog open with what was typed, then returns focus to the new Frame's button", async () => {
    const persona = fake.seedPersona();
    const { StandIn } = await renderShell(`/personas/${persona.id}/documents/resume`);

    await screen.findByRole('textbox', { name: 'Resume' });
    // The Document page has no button of its own by that name: this is the Frame's.
    await userEvent.click(screen.getByRole('button', { name: 'New application' }));
    const dialog = await screen.findByRole('dialog', { name: 'New application' });
    const company = within(dialog).getByLabelText('Company');

    await userEvent.type(company, 'Globex');

    await replaceFrame(StandIn);

    expect(screen.getByRole('dialog', { name: 'New application' })).toBe(dialog);
    expect(within(dialog).getByLabelText<HTMLInputElement>('Company').value).toBe('Globex');
    expect(dialog.contains(document.activeElement)).toBe(true);

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(standInButton('Stand-in new application')),
    );
  });

  it("returns focus from the Personas page's New persona dialog to the same button, in the new Frame's header", async () => {
    const { StandIn } = await renderShell('/personas');
    const newPersona = await screen.findByRole('button', { name: 'New persona' });

    await userEvent.click(newPersona);
    const dialog = await screen.findByRole('dialog', { name: 'New persona' });

    // The dialog is in the document before it takes focus: change Frame only once it has, as a
    // person would, or the shell rightly moves focus off the button to the new account button.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    await replaceFrame(StandIn);

    const page = screen.getByRole('main', { name: 'Stand-in page', hidden: true });

    // The header moved into the stand-in's slot: the same button, not a remounted one.
    expect(within(page).getByRole('button', { name: 'New persona', hidden: true })).toBe(
      newPersona,
    );

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(newPersona));
  });
});

// Fantasy's Frame, At the Table: the same parts in its own chrome, over the route's Scene.
describe("Frames: Fantasy's", () => {
  it('places its parts in landmarks, in focus order: the header, the navigation, the page, the dock', async () => {
    const { Fantasy } = await renderShell('/applications');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(Fantasy);

    // The Frame's header, the banner: the page header in <main> is a <header> too, which
    // Testing Library also counts as one.
    const [header] = screen.getAllByRole('banner');

    if (!header) throw new Error('no banner');
    const nav = screen.getByRole('navigation', { name: 'Pages' });
    const main = screen.getByRole('main');
    const dock = screen.getByRole('contentinfo');

    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    expect([follows(header, nav), follows(nav, main), follows(main, dock)]).toEqual([
      true,
      true,
      true,
    ]);

    // The brand, then the account, which shows the name its button is named for.
    expect(within(header).getByRole('heading', { level: 1 }).textContent).toBe('Roundtable');
    const account = within(header).getByRole('button', { name: 'Account, Ada' });

    expect(account.textContent).toContain('Ada');

    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('aria-current')]),
    ).toEqual([
      ['Agenda', null],
      ['Applications', 'page'],
      ['Personas', null],
    ]);

    // The plaque: the page's header, first in the page panel.
    expect(within(main).getAllByRole('heading')[0]?.textContent).toBe('Applications');
    expect(within(dock).getByRole('button', { name: 'New application' })).toBeDefined();
  });

  it("shows Fantasy's words when its language is on, and English again when it's off", async () => {
    const { Fantasy } = await renderShell('/applications');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(Fantasy);
    await act(() => i18next.changeLanguage(FANTASY_LANGUAGE));

    const links = () =>
      within(screen.getByRole('navigation', { name: 'Pages' }))
        .getAllByRole('link')
        .map((link) => link.textContent);

    // The renamed terms change; Personas, which Fantasy doesn't rename, stays English.
    expect(links()).toEqual(['Adventure Log', 'Quests', 'Personas']);
    expect(within(screen.getByRole('main')).getAllByRole('heading')[0]?.textContent).toBe('Quests');
    // The dock's button opens the dialog in the same words: applications' catalog, not the shell's.
    await userEvent.click(
      within(screen.getByRole('contentinfo')).getByRole('button', { name: 'New quest' }),
    );
    expect(await screen.findByRole('dialog', { name: 'New quest' })).toBeDefined();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // The home page is the Adventure Log, in the navigation and on the page's plaque.
    await userEvent.click(screen.getByRole('link', { name: 'Adventure Log' }));
    await waitFor(() =>
      expect(within(screen.getByRole('main')).getAllByRole('heading')[0]?.textContent).toBe(
        'Adventure Log',
      ),
    );

    await act(() => i18next.changeLanguage('en'));

    expect(links()).toEqual(['Agenda', 'Applications', 'Personas']);
  });

  it('opens the account menu from its account button', async () => {
    const { Fantasy } = await renderShell('/');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(Fantasy);

    await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));
    const menu = await screen.findByRole('menu');

    expect(within(menu).getByRole('group', { name: 'Appearance' })).toBeDefined();
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeDefined();
  });

  it("keeps what was typed in the page, and moves focus to Fantasy's account button", async () => {
    const persona = fake.seedPersona();
    const { Fantasy } = await renderShell(`/personas/${persona.id}/documents/resume`);
    const field = await screen.findByRole('textbox', { name: 'Resume' });

    await userEvent.type(field, 'Ada Lovelace');
    await replaceFrame(Fantasy);

    const still = within(screen.getByRole('main')).getByRole('textbox', { name: 'Resume' });

    expect(still).toBe(field);
    expect(still).toHaveProperty('value', 'Ada Lovelace');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account, Ada' }));
  });

  it("keeps the New application dialog open, then returns focus to the dock's button", async () => {
    const persona = fake.seedPersona();
    const { Fantasy } = await renderShell(`/personas/${persona.id}/documents/resume`);

    await screen.findByRole('textbox', { name: 'Resume' });
    await userEvent.click(screen.getByRole('button', { name: 'New application' }));
    const dialog = await screen.findByRole('dialog', { name: 'New application' });

    await userEvent.type(within(dialog).getByLabelText('Company'), 'Globex');
    await replaceFrame(Fantasy);

    expect(screen.getByRole('dialog', { name: 'New application' })).toBe(dialog);
    expect(within(dialog).getByLabelText<HTMLInputElement>('Company').value).toBe('Globex');

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getByRole('contentinfo')).getByRole('button', { name: 'New application' }),
      ),
    );
  });
});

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

describe("Frames: Fantasy's, on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the avatar alone and keeps the wordmark for screen readers', async () => {
    narrowWindow();
    const { Fantasy } = await renderShell('/applications');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(Fantasy);

    const account = screen.getByRole('button', { name: 'Account, Ada' });

    // The avatar's initials are drawn by CSS: no name written beside it.
    expect(account.textContent).toBe('');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Roundtable');
    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();
  });

  it('opens the navigation as a sheet from the menu button, and closes it when the window widens', async () => {
    const resize = narrowWindow();
    const { Fantasy } = await renderShell('/applications');

    await screen.findByRole('button', { name: 'Account, Ada' });
    await replaceFrame(Fantasy);

    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    const sheet = await screen.findByRole('dialog', { name: 'Pages' });

    expect(
      within(sheet)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Agenda', 'Applications', 'Personas']);

    // Widening shows the side panel and closes the sheet, so narrowing again doesn't reopen it.
    await resize(true);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pages' })).toBeNull());
    expect(screen.getByRole('navigation', { name: 'Pages' })).toBeDefined();

    await resize(false);
    expect(screen.queryByRole('dialog', { name: 'Pages' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeDefined();
  });
});
