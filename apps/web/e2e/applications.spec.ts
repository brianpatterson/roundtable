// Covers: applications
import { checkLooks, expect, test } from './support';

test('start an application from the Applications page’s dialog, which opens its page', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's row (the database
  // is reset per run, not per attempt).
  const company = `Acme ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/applications');
  await expect(page.getByRole('heading', { name: 'Applications', level: 2 })).toBeVisible();

  // The page's own button; the top bar has one by the same name.
  // Fantasy calls an Application a Quest.
  const openDialog = async () => {
    await page
      .getByRole('main')
      .getByRole('button', { name: /^New (application|quest)$/ })
      .click();
    await expect(page.getByRole('dialog', { name: /^New (application|quest)$/ })).toBeVisible();
  };

  await openDialog();

  const dialog = page.getByRole('dialog', { name: 'New application' });

  await expect(dialog.getByLabel('Company')).toBeFocused();
  // Cancel, then the one submit button, Start application (Start quest in Fantasy).
  await expect(dialog.getByRole('button')).toHaveText(['Cancel', 'Start application']);
  await checkLooks(page, testInfo, 'new-application-dialog', openDialog);

  await dialog.getByLabel('Company').fill(company);
  await dialog.getByLabel('Job title').fill('Staff Engineer');
  // Enter in a field starts it, as the button does.
  await dialog.getByLabel('Job title').press('Enter');

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: company })).toBeFocused();
  await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);
  await checkLooks(page, testInfo, 'application');

  // Started, not sent: it's saved.
  await page.getByRole('link', { name: 'Back to my applications' }).click();
  await expect(page.getByRole('link', { name: company })).toBeVisible();
  await expect(page.getByRole('combobox', { name: `Status for ${company}` })).toHaveText(/Saved/);
  await checkLooks(page, testInfo, 'applications');
});

test('add a Round from the Add round dialog beside an Application’s Rounds heading', async ({
  page,
}, testInfo) => {
  const company = `Initech ${testInfo.project.name} ${testInfo.retry}`;

  // Added through the API with the signed-in user's cookies, as the page would.
  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Backend Engineer', status: 'applied' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  await page.goto(`/applications/${id}`);

  const rounds = page.getByRole('region', { name: 'Rounds' });

  await expect(rounds.getByText('No rounds yet.')).toBeVisible();

  const opener = rounds.getByRole('button', { name: 'Add round' });

  // Fantasy calls a Round a Trial.
  const openDialog = async () => {
    await page
      .getByRole('region', { name: /^(Rounds|Trials)$/ })
      .getByRole('button', { name: /^Add (round|trial)$/ })
      .click();
    await expect(page.getByRole('dialog', { name: /^Add a (round|trial)$/ })).toBeVisible();
  };

  await openDialog();

  const dialog = page.getByRole('dialog', { name: 'Add a round' });

  await expect(dialog.getByRole('combobox', { name: 'Interview type' })).toBeFocused();
  await checkLooks(page, testInfo, 'add-round-dialog', openDialog);

  await dialog.getByRole('combobox', { name: 'Interview type' }).click();
  await page.getByRole('option', { name: 'Coding' }).click();
  await dialog.getByRole('button', { name: 'Add round' }).click();

  await expect(dialog).toBeHidden();
  await expect(rounds.getByRole('list', { name: 'Rounds' })).toContainText('Coding 1');
  await expect(page.getByText('Round added.')).toBeVisible();
  await expect(opener).toBeFocused();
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
