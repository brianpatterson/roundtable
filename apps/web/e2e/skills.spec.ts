// Covers: personas, applications
import { checkLooks, expect, test } from './support';

test('adds, renames, archives and restores a Skill in the skill library dialog', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's row (the database
  // is reset per run, not per attempt, and every test shares one user).
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const name = `Systems ${suffix}`;
  const renamed = `Distributed ${name}`;

  // A Round to prepare for, added through the API with the signed-in user's cookies.
  const created = await page.request.post('/api/applications', {
    data: { company: `Umbrella ${suffix}`, jobTitle: 'Backend Engineer', status: 'interviewing' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const round = await page.request.post(`/api/applications/${id}/rounds`, {
    data: { interviewType: 'coding' },
  });

  expect(round.status()).toBe(201);

  // The skill library, opened in place beside the Prep task's Skill picker. Fantasy calls Prep
  // Training.
  await page.goto(`/applications/${id}`);

  const opener = page
    .getByRole('form', { name: /^Add a (prep|training) task to Coding 1$/ })
    .getByRole('button', { name: 'Skill library' });

  const library = page.getByRole('dialog', { name: 'Skill library' });
  const field = library.getByRole('textbox', { name: 'Skill name' });

  const openLibrary = async () => {
    await opener.click();
    await expect(field).toBeFocused();
  };

  await openLibrary();
  await expect(page).toHaveURL(`/applications/${id}`);
  await checkLooks(page, testInfo, 'skill-library-dialog', openLibrary);

  // Add: the field clears and the dialog stays open with the new Skill listed.
  await field.fill(name);
  await field.press('Enter');

  const skills = library.getByRole('list', { name: 'Skills' });

  await expect(skills.getByRole('listitem').filter({ hasText: name })).toBeVisible();
  await expect(field).toHaveValue('');

  // The same name again is refused, with the reason by the field and the text kept.
  const addTaken = async () => {
    await field.fill(name);
    await field.press('Enter');
    await expect(library.getByText('You already have a skill with that name.')).toBeVisible();
  };

  const reopenTaken = async () => {
    await openLibrary();
    await addTaken();
  };

  await addTaken();
  await expect(field).toHaveValue(name);
  await checkLooks(page, testInfo, 'skill-library-name-taken', reopenTaken);
  await field.fill('');

  // Rename, from the keyboard: its dialog opens on top and gives focus back to Rename.
  const renameButton = library.getByRole('button', { name: `Rename ${name}` });
  const dialog = page.getByRole('alertdialog', { name: `Rename ${name}` });
  const newName = dialog.getByRole('textbox', { name: 'Name' });

  const openRename = async () => {
    await renameButton.focus();
    await page.keyboard.press('Enter');
    await expect(newName).toHaveValue(name);
  };

  const reopenRename = async () => {
    await openLibrary();
    await openRename();
  };

  await openRename();
  await checkLooks(page, testInfo, 'skill-library-rename-dialog', reopenRename);

  await newName.fill(renamed);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(skills.getByRole('listitem').filter({ hasText: renamed })).toBeVisible();
  await expect(library.getByRole('button', { name: `Rename ${renamed}` })).toBeFocused();

  // Escape closes only Rename, without saving, and focus goes back too.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog', { name: `Rename ${renamed}` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(library).toBeVisible();
  await expect(library.getByRole('button', { name: `Rename ${renamed}` })).toBeFocused();

  // Archive: it leaves the list for the collapsed Archived section, and a snackbar confirms it.
  // From the keyboard: the pressed button goes, and focus moves to the Archived toggle.
  await library.getByRole('button', { name: `Archive ${renamed}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(`Archived ${renamed}.`)).toBeVisible();
  await expect(skills.getByRole('listitem').filter({ hasText: renamed })).toHaveCount(0);

  const toggle = library.getByRole('button', { name: /^Archived \(\d+\)$/ });

  // Collapsed, the Archived list is hidden in the browser, not only in the accessibility tree:
  // a class that sets `display` would otherwise override `[hidden]` (base.css).
  const archived = library.getByRole('list', { name: 'Archived', includeHidden: true });

  await expect(toggle).toBeFocused();

  const expand = async () => {
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(archived).toBeHidden();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(archived).toBeVisible();
  };

  const reopenArchived = async () => {
    await openLibrary();
    await expand();
  };

  await expand();
  await expect(archived.getByRole('listitem').filter({ hasText: renamed })).toBeVisible();
  await checkLooks(page, testInfo, 'skill-library-archived', reopenArchived);

  // Restore: back in the list, with focus on the toggle, or on the field if it was the last one.
  await archived.getByRole('button', { name: `Restore ${renamed}` }).focus();
  await page.keyboard.press('Enter');
  await expect(skills.getByRole('listitem').filter({ hasText: renamed })).toBeVisible();
  await expect(archived.getByRole('listitem').filter({ hasText: renamed })).toHaveCount(0);
  // Other projects' archived Skills share this user, so either can be the one left.
  await expect(page.locator(':focus')).toHaveAccessibleName(/^(Archived \(\d+\)|Skill name)$/);

  // Escape closes the library, and focus goes back to the button that opened it.
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  await expect(opener).toBeFocused();
});
