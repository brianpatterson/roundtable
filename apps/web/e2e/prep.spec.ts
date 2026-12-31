// Covers: applications, personas
import { openMore } from './application-page';
import { checkLooks, expect, test } from './support';

test('writes Prep notes and keeps a checklist of prep tasks on a Round', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's rows (the database
  // is reset per run, not per attempt, and every test shares one user).
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Initech ${suffix}`;
  const skillName = `Caching ${suffix}`;

  // Added through the API with the signed-in user's cookies, as the pages would.
  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Backend Engineer', status: 'interviewing' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const round = await page.request.post(`/api/applications/${id}/rounds`, {
    data: { interviewType: 'system_design' },
  });

  expect(round.status()).toBe(201);

  const skill = await page.request.post('/api/skills', { data: { name: skillName } });

  expect(skill.status()).toBe(201);

  await page.goto(`/applications/${id}`);

  const prep = page.getByRole('region', { name: /^System design 1 prep/ });

  await expect(prep.getByRole('heading', { name: 'Prep' })).toBeVisible();

  // Notes, with their line breaks. Fantasy calls Prep Training.
  const notesDialog = page.getByRole('alertdialog', { name: 'Prep notes for System design 1' });

  const writeNotes = async () => {
    await page.getByRole('button', { name: 'Add notes for System design 1' }).click();

    const opened = page.getByRole('alertdialog', {
      name: /^(Prep|Training) notes for System design 1$/,
    });

    await opened
      .getByRole('textbox', { name: /^(Prep|Training) notes$/ })
      .fill('Read their engineering blog\nAsk about on-call');
  };

  await writeNotes();
  await checkLooks(page, testInfo, 'prep-notes-dialog', writeNotes);
  await notesDialog.getByRole('button', { name: 'Save' }).click();
  await expect(notesDialog).toBeHidden();
  await expect(prep.getByText('Read their engineering blog')).toHaveText(
    'Read their engineering blog\nAsk about on-call',
  );

  // A task naming the Skill.
  const form = page.getByRole('form', { name: 'Add a prep task to System design 1' });

  await form.getByRole('textbox', { name: 'Task' }).fill('Practise cache invalidation');
  await form.getByRole('combobox', { name: 'Skill' }).click();
  await page.getByRole('option', { name: skillName }).click();
  await form.getByRole('button', { name: 'Add task' }).click();

  const task = prep.getByRole('checkbox', { name: 'Practise cache invalidation' });

  await expect(task).toBeVisible();
  await expect(task).not.toBeChecked();
  await expect(prep.getByText(skillName)).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'System design 1 prep, 0 of 1 done' }),
  ).toBeVisible();

  // Tick it.
  await task.click();
  await expect(task).toBeChecked();
  await expect(
    page.getByRole('region', { name: 'System design 1 prep, 1 of 1 done' }),
  ).toBeVisible();
  await checkLooks(page, testInfo, 'prep-task-done');

  // Edit it from the keyboard: focus goes back to Edit when the dialog closes.
  const edit = page.getByRole('button', { name: 'Edit task Practise cache invalidation' });
  const editDialog = page.getByRole('alertdialog', { name: 'Edit prep task' });
  const title = editDialog.getByRole('textbox', { name: 'Title' });

  const openEdit = async () => {
    await edit.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('alertdialog', { name: /^Edit (prep|training) task$/ }).getByRole('textbox', {
        name: 'Title',
      }),
    ).toHaveValue('Practise cache invalidation');
  };

  await openEdit();
  await checkLooks(page, testInfo, 'prep-task-edit-dialog', openEdit);
  await title.fill('Design a cache for the feed');
  await editDialog.getByRole('button', { name: 'Save' }).click();
  await expect(editDialog).toBeHidden();

  const edited = prep.getByRole('button', { name: 'Edit task Design a cache for the feed' });

  await expect(edited).toBeFocused();
  await expect(prep.getByRole('checkbox', { name: 'Design a cache for the feed' })).toBeChecked();

  // Escape closes the dialog without saving, and focus goes back too.
  await page.keyboard.press('Enter');
  await expect(editDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editDialog).toBeHidden();
  await expect(edited).toBeFocused();

  // Delete it.
  await prep.getByRole('button', { name: 'Delete task Design a cache for the feed' }).click();
  await expect(prep.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'System design 1 prep' })).toBeVisible();
});

test('adds a Skill in the skill library beside the picker, then picks it', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const skillName = `Rate limiting ${suffix}`;

  // Added through the API with the signed-in user's cookies, as the pages would.
  const created = await page.request.post('/api/applications', {
    data: { company: `Globex ${suffix}`, jobTitle: 'Backend Engineer', status: 'interviewing' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const round = await page.request.post(`/api/applications/${id}/rounds`, {
    data: { interviewType: 'coding' },
  });

  expect(round.status()).toBe(201);

  await page.goto(`/applications/${id}`);

  const prep = page.getByRole('region', { name: /^Coding 1 prep/ });
  const form = page.getByRole('form', { name: 'Add a prep task to Coding 1' });
  const opener = form.getByRole('button', { name: 'Skill library' });
  const library = page.getByRole('dialog', { name: 'Skill library' });
  const field = library.getByRole('textbox', { name: 'Skill name' });

  // A task half written, then the library, opened in place beside the picker. Fantasy calls Prep
  // Training.
  const openLibrary = async () => {
    const opened = page.getByRole('form', { name: /^Add a (prep|training) task to Coding 1$/ });

    await opened.getByRole('textbox', { name: 'Task' }).fill('Design a token bucket');
    await opened.getByRole('button', { name: 'Skill library' }).click();
    await expect(field).toBeFocused();
  };

  await openLibrary();
  await field.fill(skillName);
  await field.press('Enter');
  await expect(library.getByRole('list', { name: 'Skills' }).getByText(skillName)).toBeVisible();
  await expect(field).toHaveValue('');
  await checkLooks(page, testInfo, 'prep-skill-library-dialog', openLibrary);

  await library.getByRole('button', { name: 'Close' }).click();
  await expect(library).toBeHidden();
  await expect(opener).toBeFocused();

  // Adding the Skill didn't submit the prep task's form.
  await expect(prep.getByRole('checkbox')).toHaveCount(0);
  await expect(form.getByRole('textbox', { name: 'Task' })).toHaveValue('Design a token bucket');

  // The new Skill is offered in the picker.
  await form.getByRole('combobox', { name: 'Skill' }).click();
  await page.getByRole('option', { name: skillName }).click();
  await form.getByRole('button', { name: 'Add task' }).click();

  await expect(prep.getByRole('checkbox', { name: 'Design a token bucket' })).toBeVisible();
  await expect(prep.getByText(skillName)).toBeVisible();
});

test('picks a subskill for a prep task', async ({ page }, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  // Named for this test: every spec shares one user, and skills.spec.ts adds "Algorithms …".
  const skillName = `Graph theory ${suffix}`;
  const subskillName = `Breadth-first search ${suffix}`;
  const label = `${skillName}: ${subskillName}`;

  // Added through the API with the signed-in user's cookies, as the pages would.
  const skill = await page.request.post('/api/skills', { data: { name: skillName } });

  expect(skill.status()).toBe(201);

  // SAFETY: a 201 from POST /api/skills is the contract's Skill, which has an id.
  const { id: parentId } = (await skill.json()) as { id: string };

  const subskill = await page.request.post('/api/skills', {
    data: { name: subskillName, parentId },
  });

  expect(subskill.status()).toBe(201);

  const created = await page.request.post('/api/applications', {
    data: { company: `Pied Piper ${suffix}`, jobTitle: 'Engineer', status: 'interviewing' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const round = await page.request.post(`/api/applications/${id}/rounds`, {
    data: { interviewType: 'algorithms' },
  });

  expect(round.status()).toBe(201);

  await page.goto(`/applications/${id}`);

  const prep = page.getByRole('region', { name: /^Algorithms 1 prep/ });
  const form = page.getByRole('form', { name: 'Add a prep task to Algorithms 1' });

  await form.getByRole('textbox', { name: 'Task' }).fill('Practise breadth-first search');
  await form.getByRole('combobox', { name: 'Skill' }).click();

  // The Skill, then its subskill under it, named with it.
  const skillOption = page.getByRole('option', { name: skillName, exact: true });
  const subskillOption = page.getByRole('option', { name: label, exact: true });

  await expect(skillOption).toBeVisible();
  await expect(subskillOption).toBeVisible();
  await subskillOption.click();
  await expect(form.getByRole('combobox', { name: 'Skill' })).toHaveText(label);
  await form.getByRole('button', { name: 'Add task' }).click();

  await expect(prep.getByRole('checkbox', { name: 'Practise breadth-first search' })).toBeVisible();
  await expect(prep.getByText(label, { exact: true })).toBeVisible();
});

test('lists the Persona’s Skills first in the prep task’s Skill picker', async ({
  page,
}, testInfo) => {
  // With the repeat too, so `--repeat-each` can check the picker isn't flaky.
  const suffix = `${testInfo.project.name} ${testInfo.retry} ${testInfo.repeatEachIndex}`;
  const personaName = `Data engineer ${suffix}`;
  const ownSkill = `Pipelines ${suffix}`;
  const otherSkill = `Negotiation ${suffix}`;

  // Added through the API with the signed-in user's cookies, as the pages would.
  const skillIdOf = async (name: string) => {
    const created = await page.request.post('/api/skills', { data: { name } });

    expect(created.status()).toBe(201);

    // SAFETY: a 201 from POST /api/skills is the contract's Skill, which has an id.
    return ((await created.json()) as { id: string }).id;
  };

  const pipelines = await skillIdOf(ownSkill);

  await skillIdOf(otherSkill);

  const persona = await page.request.post('/api/personas', { data: { name: personaName } });

  expect(persona.status()).toBe(201);

  // SAFETY: a 201 from POST /api/personas is the contract's Persona, which has an id.
  const { id: personaId } = (await persona.json()) as { id: string };

  const ticked = await page.request.post(`/api/personas/${personaId}/skills`, {
    data: { skillId: pipelines },
  });

  expect(ticked.status()).toBe(200);

  const created = await page.request.post('/api/applications', {
    data: {
      company: `Hooli ${suffix}`,
      jobTitle: 'Data Engineer',
      status: 'interviewing',
      personaId,
    },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const round = await page.request.post(`/api/applications/${id}/rounds`, {
    data: { interviewType: 'coding' },
  });

  expect(round.status()).toBe(201);

  await page.goto(`/applications/${id}`);
  await openMore(page);
  await expect(page.getByRole('combobox', { name: 'Persona' })).toHaveText(personaName);

  // From the keyboard: "No skill" first, then the Persona's group, then the others. Fantasy calls
  // Prep Training.
  const form = page.getByRole('form', { name: /^Add a (prep|training) task to Coding 1$/ });
  const picker = form.getByRole('combobox', { name: 'Skill' });

  const openPicker = async () => {
    await form.getByRole('textbox', { name: 'Task' }).fill('Build a backfill');
    await picker.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('listbox')).toBeVisible();
  };

  await openPicker();

  const listbox = page.getByRole('listbox');
  const own = listbox.getByRole('group', { name: personaName });
  const others = listbox.getByRole('group', { name: 'Other skills' });

  await expect(own.getByRole('option')).toHaveText([ownSkill]);
  await expect(others.getByRole('option', { name: otherSkill })).toBeVisible();
  await expect(others.getByRole('option', { name: ownSkill })).toHaveCount(0);
  await expect(listbox.getByRole('option').first()).toHaveText('No skill');
  await checkLooks(page, testInfo, 'prep-skill-picker-persona-first', openPicker);

  await expect(listbox.getByRole('option', { name: 'No skill' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(own.getByRole('option', { name: ownSkill })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker).toHaveText(ownSkill);
  await expect(picker).toBeFocused();
});
