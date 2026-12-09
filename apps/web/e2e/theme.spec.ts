// Covers: shell, identity
import { expect, test, type Page } from '@playwright/test';
import {
  expectAccessible,
  openNavigation,
  closeNavigation,
  screenshotThemes,
  signUp,
} from './support';

// The Theme choice (UX rework step 5, piece 5a). Every other test's account is Corporate
// (`auth.setup.ts`); this one signs up an account of its own, which starts in the default,
// Fantasy, so until every test runs each Theme (piece 5b) it is the only one that sees Fantasy.
// Production's default Frames are axe-scanned from the release that makes them the default
// (ADR-0100).
test.use({ storageState: { cookies: [], origins: [] } });

/** The Scene's pictures have loaded, so a screenshot or an axe run sees them. */
const scenePainted = (page: Page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('[data-scene] img')].every(
      (image) => image.complete && image.naturalWidth > 0,
    ),
  );

test('a first visit is in Fantasy, and the account menu changes the Theme', async ({
  page,
}, testInfo) => {
  const html = page.locator('html');

  // A first visit: no cached Theme, so the default's sign-in page, at the round table.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: 'Sign in' })).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'fantasy');
  await expect(page.locator('[data-scene]')).toHaveAttribute('data-scene', 'round-table');
  await scenePainted(page);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'sign-in-fantasy');

  await signUp(page, { name: 'Theme Test', email: `theme-${Date.now()}@example.com` });

  // Signed in, in Fantasy's Frame and words: New quest on the dock, the Adventure Log first.
  const account = page.getByRole('button', { name: 'Account, Theme Test' });

  await expect(html).toHaveAttribute('data-theme', 'fantasy');
  await expect(
    page.getByRole('contentinfo').getByRole('button', { name: 'New quest' }),
  ).toBeVisible();
  await expect((await openNavigation(page)).getByRole('link')).toHaveText([
    'Adventure Log',
    'Quests',
    'Personas',
  ]);
  await closeNavigation(page);
  await scenePainted(page);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'shell-fantasy');

  // From the keyboard, as the choice below is made.
  await account.focus();
  await page.keyboard.press('Enter');

  const menu = page.getByRole('menu');
  const themes = menu.getByRole('group', { name: 'Theme' });

  await expect(themes.getByRole('menuitemradio')).toHaveText(['Fantasy', 'Corporate']);
  await expect(themes.getByRole('menuitemradio', { name: 'Fantasy' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'shell-fantasy-account-menu');

  // Stored, then applied: Corporate's Frame, the menu gone with Fantasy's, and focus on the new
  // Frame's account button.
  const stored = page.waitForResponse(
    (response) => response.url().endsWith('/api/me/theme') && response.request().method() === 'PUT',
  );

  // Chosen from the keyboard: from the menu's last item, Sign out, up past Report a problem.
  const corporate = themes.getByRole('menuitemradio', { name: 'Corporate' });

  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(corporate).toBeFocused();
  await page.keyboard.press('Enter');
  expect((await stored).status()).toBe(200);
  await expect(html).toHaveAttribute('data-theme', 'corporate');
  await expect(menu).toBeHidden();
  await expect(page.locator('[data-scene]')).toHaveCount(0);
  await expect(account).toBeFocused();

  // The account's now, not only this tab's: a reload paints Corporate from the first frame.
  await page.reload();
  await expect(account).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'corporate');
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
});
