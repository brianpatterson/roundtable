import { expect, test } from '@playwright/test';
import { expectAccessible, screenshotThemes } from './support';

test('add an application from the Applications page’s dialog, which opens its page', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's row (the database
  // is reset per run, not per attempt).
  const company = `Acme ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/applications');
  await expect(page.getByRole('heading', { name: 'Applications', level: 2 })).toBeVisible();
  // The page's own button; the top bar has one by the same name.
  await page.getByRole('main').getByRole('button', { name: 'New application' }).click();

  const dialog = page.getByRole('dialog', { name: 'New application' });

  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Company')).toBeFocused();
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'new-application-dialog');

  await dialog.getByLabel('Company').fill(company);
  await dialog.getByLabel('Job title').fill('Staff Engineer');
  await dialog.getByRole('button', { name: 'Add as applied' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: company })).toBeFocused();
  await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'application');

  await page.getByRole('link', { name: 'Back to my applications' }).click();
  await expect(page.getByRole('link', { name: company })).toBeVisible();
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'applications');
});

test('Cancel closes the New application dialog and returns focus to the page’s button', async ({
  page,
}) => {
  await page.goto('/applications');

  const opener = page.getByRole('main').getByRole('button', { name: 'New application' });

  await opener.click();

  const dialog = page.getByRole('dialog', { name: 'New application' });

  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
