import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18next from 'i18next';
import { describe, expect, it, vi } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { AccountPage, CONNECT_CLAUDE, useConnectedApps } from './index';

// The account page's Connect Claude and Connected apps (ADR-0096, ADR-0097), through the real typed client, answered by the
// in-memory API (ADR-0071).
const fake = setUpFakeApi();

function renderPage() {
  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TestRouterProvider router={createTestRouter(<AccountPage />, '/account')} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );
}

/** The Connected apps section, once it has loaded. */
async function connectedApps() {
  const section = await screen.findByRole('region', { name: 'Connected apps' });

  await waitFor(() => expect(within(section).queryByText('Loading…')).toBeNull());

  return section;
}

describe('the account page', () => {
  it('lists each connected app with when it connected and was last used', async () => {
    fake.seedConnectedApp({
      connectedAt: new Date(2026, 11, 1, 12),
      lastUsedAt: new Date(2026, 11, 10, 12),
    });
    renderPage();

    const [app, ...others] = within(await connectedApps()).getAllByRole('listitem');

    expect(others).toEqual([]);
    expect(app?.textContent).toContain('Claude');
    expect(app?.textContent).toContain(`Connected ${new Date(2026, 11, 1).toLocaleDateString()}`);
    expect(app?.textContent).toContain(`Last used ${new Date(2026, 11, 10).toLocaleDateString()}`);
  });

  it('says it’s loading while the list is read', async () => {
    renderPage();

    const section = await screen.findByRole('region', { name: 'Connected apps' });

    expect(within(section).getByText('Loading…')).toBeDefined();
  });

  it('shows Disconnect on each app’s button', async () => {
    fake.seedConnectedApp();
    renderPage();

    const button = within(await connectedApps()).getByRole('button', {
      name: 'Disconnect Claude',
    });

    expect(button.textContent).toBe('Disconnect');
  });

  it('doesn’t say nothing is connected when an app is', async () => {
    fake.seedConnectedApp();
    renderPage();

    const section = await connectedApps();

    expect(within(section).getByRole('listitem')).toBeDefined();
    expect(within(section).queryByText(/No apps are connected/)).toBeNull();
  });

  it('names an app it doesn’t know by its document’s name, else its address', async () => {
    fake.seedConnectedApp({ clientId: 'https://one.example/client.json', name: 'One' });
    fake.seedConnectedApp({ clientId: 'https://two.example/client.json', name: null });
    renderPage();

    const section = await connectedApps();

    expect(within(section).getByRole('button', { name: 'Disconnect One' })).toBeDefined();
    expect(within(section).getByRole('button', { name: 'Disconnect two.example' })).toBeDefined();
  });

  it('Disconnect removes the app', async () => {
    const app = fake.seedConnectedApp();

    renderPage();
    await userEvent.click(
      within(await connectedApps()).getByRole('button', { name: 'Disconnect Claude' }),
    );

    expect(fake.received('me.disconnectApp')).toEqual([{ id: app.id }]);
    expect(
      await screen.findByText(
        "No apps are connected. To use Roundtable from Claude, add it as a connector in Claude's settings.",
      ),
    ).toBeDefined();
  });

  it('Disconnect from the keyboard leaves focus on the section, not lost with the button', async () => {
    fake.seedConnectedApp();
    renderPage();

    const section = await connectedApps();

    within(section).getByRole('button', { name: 'Disconnect Claude' }).focus();
    await userEvent.keyboard('{Enter}');

    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(section).getByRole('heading', { level: 2, name: 'Connected apps' }),
      ),
    );
    await waitFor(() => expect(within(section).queryByRole('listitem')).toBeNull());
  });

  it('keeps focus on Disconnect when it fails', async () => {
    fake.seedConnectedApp();
    fake.on('me.disconnectApp', serverError);
    renderPage();

    const button = within(await connectedApps()).getByRole('button', { name: 'Disconnect Claude' });

    button.focus();
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    expect(document.activeElement).toBe(button);
  });

  it('says how to connect when nothing is', async () => {
    renderPage();

    expect(within(await connectedApps()).getByText(/No apps are connected/)).toBeDefined();
    expect(within(await connectedApps()).queryByRole('list')).toBeNull();
  });

  it('says so when the list can’t be read', async () => {
    fake.on('me.listConnectedApps', serverError);
    renderPage();

    expect(within(await connectedApps()).getByRole('alert')).toBeDefined();
  });
});

describe('useConnectedApps, as other modules read it', () => {
  it('answers the connected apps, the same list the account page shows', async () => {
    const seeded = fake.seedConnectedApp();

    const { result } = renderHook(() => useConnectedApps(), {
      wrapper: ({ children }) => (
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          {children}
        </QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.data).toEqual([seeded]));
  });
});

describe('the account page: Connect Claude', () => {
  const connectClaude = () => screen.findByRole('region', { name: 'Connect Claude' });

  it('comes first, with the connector’s URL on this origin, the steps in order and the privacy page', async () => {
    renderPage();

    const section = await connectClaude();
    const apps = await screen.findByRole('region', { name: 'Connected apps' });

    // The Suggestions panel's empty state links here, `/account#connect-claude`.
    expect(section.id).toBe('connect-claude');
    expect(section.id).toBe(CONNECT_CLAUDE);
    expect(section.compareDocumentPosition(apps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(section).getByText(`${window.location.origin}/mcp`)).toBeDefined();
    expect(
      within(section)
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'In Claude, open Settings, then Connectors.',
      'Choose Add custom connector.',
      'Name it Roundtable and paste the URL above.',
      'When Claude asks, sign in to Roundtable and allow it.',
    ]);
    expect(
      within(section)
        .getByRole('link', { name: 'how Roundtable handles your data' })
        .getAttribute('href'),
    ).toBe('/privacy');
  });

  // Fantasy, the default Theme, says the same in its own words (ADR-0129).
  it.each([
    [
      'en',
      "Add Roundtable to Claude as a connector, and Claude can read your saved applications and their documents, suggest edits that you accept or dismiss here, and save a job's description when you haven't.",
    ],
    [
      'en-x-fantasy',
      "Add Roundtable to Claude as a connector, and Claude can read your saved quests and their documents, suggest edits that you accept or dismiss here, and save a quest's job description when you haven't.",
    ],
  ])(
    'says in %s that Claude may save a job description the user hasn’t',
    async (language, intro) => {
      await i18next.changeLanguage(language);
      renderPage();

      expect(within(await connectClaude()).getByText(intro)).toBeDefined();
    },
  );

  it('shows even when an app is connected', async () => {
    fake.seedConnectedApp();
    renderPage();

    await connectedApps();

    expect(await connectClaude()).toBeDefined();
  });

  it('Copy puts the URL on the clipboard and says so', async () => {
    const user = userEvent.setup();

    renderPage();
    await user.click(
      within(await connectClaude()).getByRole('button', { name: 'Copy the connector URL' }),
    );

    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/mcp`);
    expect(await screen.findByText('Connector URL copied.')).toBeDefined();
  });

  it('says so when the clipboard refuses', async () => {
    const user = userEvent.setup();

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    renderPage();
    await user.click(
      within(await connectClaude()).getByRole('button', { name: 'Copy the connector URL' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Couldn’t copy the URL. Select it and copy it instead.',
    );
  });
});
