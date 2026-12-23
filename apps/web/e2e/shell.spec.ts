// Covers: shell, identity
import { checkLooks, expect, openNavigation, signUp, test } from './support';

// The frame around every signed-in page (UX rework step 1): the top app bar, the navigation
// drawer (beside the page on a wide screen, modal from the menu button on a phone) and the
// account menu.

test('the navigation drawer lists the pages and takes you to one', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible();

  const nav = await openNavigation(page);

  await expect(nav.getByRole('link')).toHaveText(['Agenda', 'Applications', 'Personas']);
  await expect(nav.getByRole('link', { name: 'Agenda' })).toHaveAttribute('aria-current', 'page');

  // On a phone the drawer is open, and a reload closes it.
  const reopen = async () => {
    await openNavigation(page);
  };

  await checkLooks(page, testInfo, 'shell-navigation', reopen);

  await nav.getByRole('link', { name: 'Applications' }).click();
  await expect(page).toHaveURL('/applications');
  // On a phone, following a link closes the drawer.
  await expect(page.getByRole('dialog', { name: 'Pages' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Applications', level: 2 })).toBeVisible();
});

test('the account menu works from the keyboard: Appearance and Report a problem', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible();

  const account = page.getByRole('button', { name: 'Account, Browser Test' });

  const menu = page.getByRole('menu');

  const openMenu = async () => {
    await account.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
  };

  await openMenu();
  await expect(menu).toContainText('Browser Test');
  await checkLooks(page, testInfo, 'shell-account-menu', openMenu);

  // Dark, chosen in the menu, applies at once and the menu stays open to show it.
  const appearance = menu.getByRole('group', { name: 'Appearance' });

  await appearance.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  // The Mode is its own axis: the Theme stays Corporate.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'corporate');
  await expect(appearance.getByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await appearance.getByRole('menuitemradio', { name: 'System' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-mode');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'corporate');

  // Report a problem opens its dialog; closing it returns focus to the account button.
  await menu.getByRole('menuitem', { name: 'Report a problem' }).click();

  const dialog = page.getByRole('dialog', { name: 'Report a problem' });

  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/what went wrong/i)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(account).toBeFocused();
});

// The Paper size is the account's (ADR-0126): this test signs up an account of its own, so the
// shared one stays at Letter for the specs that assume it.
test.describe('the Paper size', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the account menu changes the Paper size, and it is kept', async ({ page }) => {
    await signUp(page, { name: 'Paper Test', email: `paper-${Date.now()}@example.com` });

    const account = page.getByRole('button', { name: 'Account, Paper Test' });
    const menu = page.getByRole('menu');
    const paperSize = menu.getByRole('group', { name: 'Paper size' });

    await account.click();
    await expect(paperSize.getByRole('menuitemradio', { name: 'Letter' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await paperSize.getByRole('menuitemradio', { name: 'A4' }).click();
    await expect(paperSize.getByRole('menuitemradio', { name: 'A4' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // Stored: enabled again once the server has answered.
    await expect(paperSize.getByRole('menuitemradio', { name: 'A4' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );

    await page.reload();
    await account.click();
    await expect(paperSize.getByRole('menuitemradio', { name: 'A4' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(paperSize.getByRole('menuitemradio', { name: 'Letter' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });
});

test('New application in the top bar opens the dialog from any page and opens what it adds', async ({
  page,
}, testInfo) => {
  const company = `Globex ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await expect(page.getByRole('heading', { name: 'Personas', level: 2 })).toBeVisible();

  await page.getByRole('banner').getByRole('button', { name: 'New application' }).click();

  const dialog = page.getByRole('dialog', { name: 'New application' });

  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL('/personas');
  await dialog.getByLabel('Company').fill(company);
  await dialog.getByLabel('Job title').fill('Engineer');
  await dialog.getByLabel('Job title').press('Enter');

  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);
  // The top bar's button may get focus back as the dialog closes; the page's heading takes it.
  await expect(page.getByRole('heading', { name: company })).toBeFocused();
});

test("Corporate's Frame puts the page and its header on a card, and New application gives focus back on Escape", async ({
  page,
}, testInfo) => {
  await page.goto('/applications');

  const main = page.getByRole('main');

  // The header sits in the card's slot at the top of main, before the page it names.
  await expect(main.getByRole('heading', { name: 'Applications', level: 2 })).toBeVisible();
  await checkLooks(page, testInfo, 'shell-soft-cards');

  const opener = page.getByRole('banner').getByRole('button', { name: 'New application' });

  await opener.click();

  const dialog = page.getByRole('dialog', { name: 'New application' });

  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('on a phone, the drawer takes focus when it opens and gives it back on Escape', async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 840, 'the drawer is modal only on a phone');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible();

  const opener = page.getByRole('button', { name: 'Open navigation' });

  await opener.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Pages' });

  await expect(dialog).toBeVisible();
  await expect
    .poll(() => dialog.evaluate((drawer) => drawer.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("a page's header keeps its space above the content when the Frame's slot holds it", async ({
  page,
}) => {
  await page.goto('/no-such-page');

  const heading = page.getByRole('heading', { name: 'Page not found', level: 2 });

  await expect(heading).toBeVisible();

  // The header ends with the heading here (no subtitle, no actions), and the page's region
  // starts after it, below the slot.
  const headingBox = await heading.boundingBox();
  const regionBox = await page.getByRole('region', { name: 'Page not found' }).boundingBox();

  expect(headingBox).not.toBeNull();
  expect(regionBox).not.toBeNull();
  // --ds-space-4, the same as Page's gap when the header stays in place.
  expect((regionBox?.y ?? 0) - ((headingBox?.y ?? 0) + (headingBox?.height ?? 0))).toBeCloseTo(
    16,
    0,
  );
});

test('an unknown address shows the not-found page in the frame', async ({ page }, testInfo) => {
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('banner')).toBeVisible();
  await checkLooks(page, testInfo, 'not-found');
});
