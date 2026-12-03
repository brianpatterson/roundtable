import { expect, test } from '@playwright/test';
import { expectAccessible, openNavigation, screenshotThemes } from './support';

// The frame around every signed-in page (UX rework step 1): the top app bar, the navigation
// drawer (beside the page on a wide screen, modal from the menu button on a phone) and the
// account menu.

test('the navigation drawer lists the pages and takes you to one', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible();

  const nav = await openNavigation(page);

  await expect(nav.getByRole('link')).toHaveText(['Agenda', 'Applications', 'Personas']);
  await expect(nav.getByRole('link', { name: 'Agenda' })).toHaveAttribute('aria-current', 'page');
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'shell-navigation');

  await nav.getByRole('link', { name: 'Applications' }).click();
  await expect(page).toHaveURL('/applications');
  // On a phone, following a link closes the drawer.
  await expect(page.getByRole('dialog', { name: 'Pages' })).toBeHidden();
  await expect(page.getByRole('table')).toBeVisible();
});

test('the account menu works from the keyboard: Appearance and Report a problem', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible();

  const account = page.getByRole('button', { name: 'Account' });

  await account.focus();
  await page.keyboard.press('Enter');

  const menu = page.getByRole('menu');

  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Browser Test');
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'shell-account-menu');

  // Dark, chosen in the menu, applies at once and the menu stays open to show it.
  const appearance = menu.getByRole('group', { name: 'Appearance' });

  await appearance.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(appearance.getByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await appearance.getByRole('menuitemradio', { name: 'System' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');

  // Report a problem opens its dialog; closing it returns focus to the account button.
  await menu.getByRole('menuitem', { name: 'Report a problem' }).click();

  const dialog = page.getByRole('alertdialog', { name: 'Report a problem' });

  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/what went wrong/i)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(account).toBeFocused();
});

test('New application in the top bar opens the form from any page', async ({ page }) => {
  await page.goto('/personas');
  await expect(page.getByRole('heading', { name: 'Personas', level: 2 })).toBeVisible();

  await page.getByRole('button', { name: 'New application' }).click();
  await expect(page).toHaveURL('/applications');
  await expect(page.getByRole('textbox', { name: 'Company' })).toBeVisible();
});
