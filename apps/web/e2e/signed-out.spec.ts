// Covers: identity, support
import { expect, test } from '@playwright/test';
import { cacheTheme, checkLooks } from './support';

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

  await checkLooks(page, testInfo, 'sign-in');
});

test('the eye button shows the password and hides it again, from the keyboard', async ({
  page,
}, testInfo) => {
  await page.goto('/');

  const password = page.getByLabel('Password', { exact: true });

  const eye = page.getByRole('button', { name: 'Show password' });

  await password.fill('correct horse');
  await page.keyboard.press('Tab');
  await expect(eye).toBeFocused();
  await expect(password).toHaveAttribute('type', 'password');

  await page.keyboard.press('Space');
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue('correct horse');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(eye).toBeFocused();

  // The shown state in every Theme and Mode; a Theme change reloads the page, so show it again.
  await checkLooks(page, testInfo, 'sign-in-password-shown', async () => {
    await password.fill('correct horse');
    await eye.click();
    await expect(password).toHaveAttribute('type', 'text');
  });
  await eye.focus();

  await page.keyboard.press('Space');
  await expect(password).toHaveAttribute('type', 'password');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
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
  await checkLooks(page, testInfo, 'report-problem', openDialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
