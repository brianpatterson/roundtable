// Covers: applications, personas
import { expect, test } from '@playwright/test';
import { expectAccessible, screenshotThemes } from './support';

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

  // Notes, with their line breaks.
  await prep.getByRole('button', { name: 'Add notes for System design 1' }).click();

  const notesDialog = page.getByRole('alertdialog', { name: 'Prep notes for System design 1' });

  await notesDialog
    .getByRole('textbox', { name: 'Prep notes' })
    .fill('Read their engineering blog\nAsk about on-call');
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'prep-notes-dialog');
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
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'prep-task-done');

  // Edit it from the keyboard: focus goes back to Edit when the dialog closes.
  const edit = prep.getByRole('button', { name: 'Edit task Practise cache invalidation' });

  await edit.focus();
  await page.keyboard.press('Enter');

  const editDialog = page.getByRole('alertdialog', { name: 'Edit prep task' });
  const title = editDialog.getByRole('textbox', { name: 'Title' });

  await expect(title).toHaveValue('Practise cache invalidation');
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'prep-task-edit-dialog');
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

  await form.getByRole('textbox', { name: 'Task' }).fill('Design a token bucket');

  // The library opens in place, beside the picker.
  const opener = form.getByRole('button', { name: 'Skill library' });

  await opener.click();

  const library = page.getByRole('dialog', { name: 'Skill library' });
  const field = library.getByRole('textbox', { name: 'Skill name' });

  await expect(field).toBeFocused();
  await field.fill(skillName);
  await field.press('Enter');
  await expect(library.getByRole('list', { name: 'Skills' }).getByText(skillName)).toBeVisible();
  await expect(field).toHaveValue('');
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'prep-skill-library-dialog');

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

test('lists the Persona’s Skills first in the prep task’s Skill picker', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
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
  await expect(page.getByRole('combobox', { name: 'Persona' })).toHaveText(personaName);

  // From the keyboard: "No skill" first, then the Persona's group, then the others.
  const form = page.getByRole('form', { name: 'Add a prep task to Coding 1' });

  await form.getByRole('textbox', { name: 'Task' }).fill('Build a backfill');
  await form.getByRole('combobox', { name: 'Skill' }).focus();
  // axe counts the open picker as modal (so its focus guards aren't violations) only when the
  // backdrop is under five points at 12.5%, 50% and 87.5% of the window. Base UI cuts a hole in
  // the backdrop over the trigger, so keep the trigger off them. The page ends just below the
  // form, so the trigger can only move down: just below the lowest row, still in the window.
  await form
    .getByRole('combobox', { name: 'Skill' })
    .evaluate((trigger) =>
      window.scrollBy(0, trigger.getBoundingClientRect().top - (window.innerHeight * 0.875 + 8)),
    );
  await expect(form.getByRole('combobox', { name: 'Skill' })).toBeInViewport({ ratio: 1 });

  // If the page couldn't scroll far enough, fail here rather than at axe's aria-hidden-focus:
  // none of the five sample points (the centre and 12.5%/87.5% across and down) is on the trigger.
  const pointsOnTrigger = await form
    .getByRole('combobox', { name: 'Skill' })
    .evaluate((trigger) => {
      const box = trigger.getBoundingClientRect();
      const { innerWidth: width, innerHeight: height } = window;

      const points = [
        { x: 0.5, y: 0.5 },
        { x: 0.125, y: 0.125 },
        { x: 0.875, y: 0.125 },
        { x: 0.125, y: 0.875 },
        { x: 0.875, y: 0.875 },
      ].map((point) => ({ x: point.x * width, y: point.y * height }));

      return points.filter(
        ({ x, y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
      ).length;
    });

  expect(pointsOnTrigger).toBe(0);
  await page.keyboard.press('ArrowDown');

  const listbox = page.getByRole('listbox');
  const own = listbox.getByRole('group', { name: personaName });
  const others = listbox.getByRole('group', { name: 'Other skills' });

  await expect(own.getByRole('option')).toHaveText([ownSkill]);
  await expect(others.getByRole('option', { name: otherSkill })).toBeVisible();
  await expect(others.getByRole('option', { name: ownSkill })).toHaveCount(0);
  await expect(listbox.getByRole('option').first()).toHaveText('No skill');
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'prep-skill-picker-persona-first');

  await expect(listbox.getByRole('option', { name: 'No skill' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(own.getByRole('option', { name: ownSkill })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(form.getByRole('combobox', { name: 'Skill' })).toHaveText(ownSkill);
  await expect(form.getByRole('combobox', { name: 'Skill' })).toBeFocused();
});
