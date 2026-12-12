import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { AccountPage } from './index';

// The account page's Connected apps (ADR-0097), through the real typed client, answered by the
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
