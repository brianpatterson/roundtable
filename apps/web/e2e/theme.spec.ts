// Covers: shell, identity
import { closeNavigation, expect, openNavigation, signUp, test } from './support';

// The Theme choice (UX rework step 5, piece 5a). Every other test's account is Corporate
// (`auth.setup.ts`), and their screenshots and axe scans show every Theme by rewriting the session
// (piece 5b); this one signs up an account of its own, which starts in the default, Fantasy, and
// changes it for real.
test.use({ storageState: { cookies: [], origins: [] } });

test('a first visit is in Fantasy, and the account menu changes the Theme', async ({ page }) => {
  const html = page.locator('html');

  // A first visit: no cached Theme, so the default's sign-in page, at the round table.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: 'Sign in' })).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'fantasy');
  await expect(page.locator('[data-scene]')).toHaveAttribute('data-scene', 'round-table');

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

  // Stored, then applied: Corporate's Frame, the menu gone with Fantasy's, and focus on the new
  // Frame's account button.
  const stored = page.waitForResponse(
    (response) => response.url().endsWith('/api/me/theme') && response.request().method() === 'PUT',
  );

  // Chosen from the keyboard: from the menu's last item, Sign out, up past Report a problem,
  // Account and the Paper size's A4 and Letter.
  const corporate = themes.getByRole('menuitemradio', { name: 'Corporate' });

  // The Paper size read is in, so its items are enabled and in the way.
  await expect(
    menu.getByRole('group', { name: 'Paper size' }).getByRole('menuitemradio', { name: 'Letter' }),
  ).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('End');

  for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowUp');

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
