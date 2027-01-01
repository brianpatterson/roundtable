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

test('adds an Exercise on a Skill’s page, edits it keeping an archived subskill, and archives it', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const skillName = `Algorithms ${suffix}`;
  const title = `Shortest paths ${suffix}`;
  const renamed = `Shortest paths in a grid ${suffix}`;

  /** Adds a Skill of the user's own through the API, and answers its id. */
  const addSkill = async (data: { name: string; parentId?: string }) => {
    const response = await page.request.post('/api/skills', { data });

    expect(response.status(), await response.text()).toBe(201);

    // SAFETY: a 201 from POST /api/skills is the contract's Skill, which has an id.
    const { id } = (await response.json()) as { id: string };

    return id;
  };

  const skillId = await addSkill({ name: skillName });

  await addSkill({ name: 'Graphs', parentId: skillId });
  await addSkill({ name: 'Trees', parentId: skillId });

  await page.goto(`/skills/${skillId}`);
  await expect(page.getByRole('heading', { name: skillName, level: 2 })).toBeFocused();

  const exercises = page.getByRole('region', { name: 'Exercises' });
  const addButton = exercises.getByRole('button', { name: 'Add exercise' });
  const form = page.getByRole('dialog', { name: 'Add exercise' });
  const titleField = form.getByRole('textbox', { name: 'Title' });

  const openAdd = async () => {
    await addButton.click();
    await expect(titleField).toBeFocused();
  };

  // Add exercise starts with this Skill picked; picking a subskill clears it.
  await openAdd();
  await expect(form.getByRole('checkbox', { name: skillName })).toBeChecked();
  await checkLooks(page, testInfo, 'exercise-dialog', openAdd);
  await titleField.fill(title);
  await form.getByRole('textbox', { name: 'Link (optional)' }).fill('https://example.com/paths');
  await form.getByRole('button', { name: `Subskills of ${skillName}` }).click();
  await form.getByRole('checkbox', { name: 'Graphs' }).click();
  await expect(form.getByRole('checkbox', { name: skillName })).not.toBeChecked();
  await form.getByRole('button', { name: 'Add exercise' }).click();
  await expect(form).toBeHidden();
  await expect(addButton).toBeFocused();

  const list = exercises.getByRole('list', { name: 'Exercises' });
  const row = list.getByRole('listitem').filter({ hasText: 'Shortest paths' }).first();

  await expect(row.getByRole('link', { name: `${title} (opens in a new tab)` })).toHaveAttribute(
    'target',
    '_blank',
  );
  await expect(row.getByText(`${skillName}: Graphs`)).toBeVisible();

  // Archive Graphs: the Exercise still names it, marked.
  await page.getByRole('button', { name: 'Archive Graphs' }).click();
  await expect(row.getByText(`${skillName}: Graphs (archived)`)).toBeVisible();

  // Edit lists it ticked under "No longer available", and saving another change keeps it.
  const editor = page.getByRole('dialog', { name: `Edit ${title}` });
  const unavailable = editor.getByRole('group', { name: 'No longer available' });

  const openEdit = async () => {
    await exercises.getByRole('button', { name: `Edit ${title}` }).click();
    await expect(
      unavailable.getByRole('checkbox', { name: `${skillName}: Graphs (archived)` }),
    ).toBeChecked();
    // The Archetype files' Skills push the group below the dialog's fold: bring it into the shot.
    await unavailable.scrollIntoViewIfNeeded();
  };

  await openEdit();

  // The snackbars left from the steps above don't cover the dialog's actions.
  const notice = page
    .getByRole('region', { name: 'Notifications' })
    .getByText('Archived Graphs.', { exact: true });

  await expect(notice).toBeVisible();
  await expect
    .poll(async () => {
      const shown = await notice.boundingBox();
      const cancel = await editor.getByRole('button', { name: 'Cancel' }).boundingBox();

      if (shown === null || cancel === null) return false;

      return shown.y + shown.height <= cancel.y || shown.y >= cancel.y + cancel.height;
    })
    .toBe(true);

  await checkLooks(page, testInfo, 'exercise-dialog-unavailable-subskill', openEdit);
  await editor.getByRole('textbox', { name: 'Title' }).fill(renamed);
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  const renamedRow = list.getByRole('listitem').filter({ hasText: renamed }).first();

  await expect(renamedRow.getByText(`${skillName}: Graphs (archived)`)).toBeVisible();
  await checkLooks(page, testInfo, 'skill-page-exercises');

  // Archive it, from the keyboard: into the closed section, and focus on Add exercise.
  await exercises.getByRole('button', { name: `Archive ${renamed}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(`Archived ${renamed}.`)).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(exercises.getByRole('button', { name: 'Archived (1)' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(addButton).toBeFocused();
});
