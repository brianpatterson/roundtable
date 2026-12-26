// Covers: identity, shell
import { cacheTheme, checkLooks, expect, test } from './support';

// The Connector's pages (ADR-0097): the consent page an app's request opens, the account page's
// Connected apps, and the public privacy page.

// The consent page as an authorize request from Claude opens it. The signature isn't checked
// until Allow or Deny, which these tests don't press: a real one needs claude.ai's document.
const CONSENT_PATH = `/connect?${new URLSearchParams({
  response_type: 'code',
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  scope: 'connector offline_access',
  state: 'state',
  sig: 'unchecked',
})}`;

test('the consent page names the app and what it may do', async ({ page }, testInfo) => {
  await page.goto(CONSENT_PATH);

  const main = page.getByRole('main');

  await expect(
    main.getByRole('heading', { level: 2, name: 'Connect Claude to Roundtable?' }),
  ).toBeVisible();
  await expect(main.getByRole('listitem')).toHaveCount(2);
  // What the scope allows, a missing job description included (ADR-0129), in either Theme's words.
  await expect(main.getByRole('listitem').first()).toContainText(
    /save a (job's|quest's job) description when you haven't/,
  );
  await expect(main.getByRole('button', { name: 'Allow' })).toBeEnabled();
  await expect(main.getByRole('button', { name: 'Deny' })).toBeEnabled();

  await checkLooks(page, testInfo, 'connect-consent');
});

test('the account page lists connected apps, none yet', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible();
  await page.getByRole('button', { name: 'Account, Browser Test' }).click();
  await page.getByRole('menuitem', { name: 'Account' }).click();

  await expect(page).toHaveURL('/account');
  await expect(page.getByRole('heading', { level: 2, name: 'Account' })).toBeVisible();

  const apps = page.getByRole('region', { name: 'Connected apps' });

  await expect(apps.getByText(/No apps are connected/)).toBeVisible();

  await checkLooks(page, testInfo, 'account');
});

test('the account page lists a connected app, and Disconnect works from the keyboard', async ({
  page,
}, testInfo) => {
  // A real connection needs an app's metadata document from a public host, which a browser test
  // can't serve: the list and Disconnect are answered here, as the API answers them.
  let connected = true;

  await page.route('**/api/me/connected-apps', (route) =>
    route.fulfill({
      json: connected
        ? [
            {
              id: 'client-1',
              clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
              name: 'Claude',
              connectedAt: '2026-12-01T12:00:00.000Z',
              lastUsedAt: '2026-12-10T12:00:00.000Z',
            },
          ]
        : [],
    }),
  );
  await page.route('**/api/me/connected-apps/client-1', (route) => {
    connected = false;

    return route.fulfill({ status: 204 });
  });

  await page.goto('/account');

  const apps = page.getByRole('region', { name: 'Connected apps' });
  const disconnect = apps.getByRole('button', { name: 'Disconnect Claude' });

  await expect(apps.getByRole('listitem')).toHaveCount(1);
  await expect(apps.getByRole('listitem')).toContainText('Claude');
  await expect(disconnect).toBeVisible();

  await checkLooks(page, testInfo, 'account-connected');

  await disconnect.focus();
  await page.keyboard.press('Enter');

  await expect(apps.getByText(/No apps are connected/)).toBeVisible();
  // The button went with its app: focus is on the section's heading, not lost.
  await expect(apps.getByRole('heading', { level: 2, name: 'Connected apps' })).toBeFocused();
});

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test.beforeEach(async ({ page }) => {
    await cacheTheme(page, 'corporate');
  });

  test('sign-in on the consent page keeps the app’s request', async ({ page }) => {
    await page.goto(CONSENT_PATH);

    await expect(page.getByRole('heading', { level: 2, name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveURL(CONSENT_PATH);
  });

  test('the privacy page is public', async ({ page }, testInfo) => {
    await page.goto('/privacy');

    const main = page.getByRole('main');

    await expect(main.getByRole('heading', { level: 2, name: 'Privacy' })).toBeVisible();
    await expect(main.getByRole('heading', { level: 3 })).toHaveText([
      'What Roundtable keeps',
      'Who else handles it',
      'Connecting an AI app',
      'Questions, or deleting your data',
    ]);
    // What a connected app may change, and what a posting it opens could try (ADR-0129).
    await expect(
      main.getByText(/It can also save a job’s description when you haven’t\./),
    ).toBeVisible();
    await expect(
      main.getByText(/whether you paste it or the app opens a job’s link itself/),
    ).toBeVisible();

    await checkLooks(page, testInfo, 'privacy');
  });
});
