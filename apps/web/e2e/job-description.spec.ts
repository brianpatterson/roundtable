// Covers: applications
import { openMore } from './application-page';
import { checkLooks, expect, test } from './support';

test('adds, edits and clears an Application’s Job description', async ({ page }, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's rows (the database
  // is reset per run, not per attempt, and every test shares one user).
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;

  // Added through the API with the signed-in user's cookies, as the pages would.
  const created = await page.request.post('/api/applications', {
    data: { company: `Umbrella ${suffix}`, jobTitle: 'Backend Engineer', status: 'saved' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  await page.goto(`/applications/${id}`);
  await openMore(page);

  const section = page.getByRole('region', { name: 'Job description' });
  const dialog = page.getByRole('dialog', { name: 'Job description' });
  const field = dialog.getByRole('textbox', { name: 'Job description' });

  await expect(section.getByText('No job description yet.')).toBeVisible();
  await checkLooks(page, testInfo, 'job-description-empty', () => openMore(page));

  // Add one, with line breaks, from the keyboard: focus comes back to the button, now Edit.
  const add = section.getByRole('button', { name: 'Add job description' });

  const openAdd = async () => {
    await openMore(page);
    await page.getByRole('button', { name: 'Add job description' }).click();
    await page
      .getByRole('dialog', { name: 'Job description' })
      .getByRole('textbox', { name: 'Job description' })
      .fill('We’re hiring a backend engineer.\n\nRemote, full time.');
  };

  await add.focus();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await field.fill('We’re hiring a backend engineer.\n\nRemote, full time.');
  await checkLooks(page, testInfo, 'job-description-dialog', openAdd);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const edit = section.getByRole('button', { name: 'Edit job description' });

  await expect(edit).toBeFocused();
  await expect(section.getByText(/We’re hiring/)).toHaveText(
    'We’re hiring a backend engineer.\n\nRemote, full time.',
  );
  await checkLooks(page, testInfo, 'job-description-filled', () => openMore(page));

  // Edit it: the dialog opens on the text.
  await edit.click();
  await expect(field).toHaveValue('We’re hiring a backend engineer.\n\nRemote, full time.');
  await field.fill('We’re hiring a staff engineer.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(section.getByText('We’re hiring a staff engineer.')).toBeVisible();

  // Escape changes nothing.
  await edit.click();
  await field.fill('Not saved');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
  await expect(section.getByText('We’re hiring a staff engineer.')).toBeVisible();

  // Clear it.
  await edit.click();
  await field.fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(section.getByText('No job description yet.')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Add job description' })).toBeVisible();
});
