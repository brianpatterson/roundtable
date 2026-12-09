// Covers: identity, support
import { expect, test } from '@playwright/test';
import { cacheTheme, expectAccessible, screenshotThemes } from './support';

test.use({ storageState: { cookies: [], origins: [] } });

// As if a Corporate account had signed out here, so these pages don't change with the default
// Theme. `theme.spec.ts` sees the sign-in page in Fantasy, the default, which a first visit gets.
test.beforeEach(async ({ page }) => {
  await cacheTheme(page, 'corporate');
});

test('the sign-in page', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: 'Sign in' })).toBeVisible();

  // The signed-out Frame (ADR-0112): one main, holding the form and "Report a problem", and the
  // wordmark as the page's only h1.
  const main = page.getByRole('main');

  await expect(main).toHaveCount(1);
  await expect(main.getByRole('heading', { level: 2, name: 'Sign in' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Report a problem' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Roundtable');

  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'sign-in');
});

test('the problem report dialog works from the keyboard and returns focus', async ({
  page,
}, testInfo) => {
  await page.goto('/');

  const opener = page.getByRole('button', { name: 'Report a problem' });

  const dialog = page.getByRole('dialog', { name: 'Report a problem' });

  const openDialog = async () => {
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
  };

  await openDialog();
  await expect(dialog.getByLabel(/what went wrong/i)).toBeFocused();
  await expectAccessible(page, openDialog);
  await screenshotThemes(page, testInfo, 'report-problem', openDialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
