// Covers: personas
import { expect, test } from '@playwright/test';
import { closeNavigation, expectAccessible, openNavigation, screenshotThemes } from './support';

test('adds a Persona, ticks a Skill on its page and archives it', async ({ page }, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's (the database is
  // reset per run, not per attempt, and every test shares one user).
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Backend ${suffix}`;
  const skillName = `Databases ${suffix}`;

  // The Personas page, from the navigation.
  await page.goto('/');
  await (await openNavigation(page)).getByRole('link', { name: 'Personas' }).click();
  await expect(page).toHaveURL('/personas');
  await expect(page.getByRole('heading', { name: 'Personas', level: 2 })).toBeVisible();
  await expect(
    (await openNavigation(page)).getByRole('link', { name: 'Personas' }),
  ).toHaveAttribute('aria-current', 'page');
  await closeNavigation(page);

  // A Skill to pick, from the skill library beside the heading.
  await page.getByRole('button', { name: 'Skill library' }).click();

  const library = page.getByRole('dialog', { name: 'Skill library' });
  const skillField = library.getByRole('textbox', { name: 'Skill name' });

  await skillField.fill(skillName);
  await skillField.press('Enter');
  await expect(library.getByRole('list', { name: 'Skills' }).getByText(skillName)).toBeVisible();
  await library.getByRole('button', { name: 'Close' }).click();
  await expect(library).toBeHidden();

  // Add, in the New persona dialog.
  const dialog = page.getByRole('dialog', { name: 'New persona' });
  const field = dialog.getByRole('textbox', { name: 'Persona name' });

  const openDialog = async () => {
    await page.getByRole('button', { name: 'New persona' }).click();
    await expect(field).toBeFocused();
  };

  await openDialog();
  await expectAccessible(page, openDialog);
  await screenshotThemes(page, testInfo, 'new-persona-dialog', openDialog);

  await field.fill(personaName);
  await field.press('Enter');

  // Its page opens, with focus on its heading.
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/personas\/[0-9a-f-]{36}$/);

  const heading = page.getByRole('heading', { name: personaName, level: 2 });

  await expect(heading).toBeFocused();

  // Tick the Skill, from the keyboard.

  const skills = page.getByRole('group', { name: 'Skills' });
  const skill = skills.getByRole('checkbox', { name: skillName });

  await expect(skill).not.toBeChecked();
  await skill.focus();

  // The box shows the tick at once, before the server has it: reloading before it answers would
  // cancel the request (a 499), and nothing would be stored.
  const stored = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /\/api\/personas\/[^/]+\/skills$/.test(response.url()),
  );

  await page.keyboard.press('Space');
  await expect(skill).toBeChecked();
  expect((await stored).ok()).toBe(true);
  // Read again from the server: the tick stuck.
  await page.reload();
  await expect(skills.getByRole('checkbox', { name: skillName })).toBeChecked();
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'persona-page-skill-ticked');

  // Rename opens a dialog, and Escape closes it with focus back on Rename.
  const rename = page.getByRole('button', { name: 'Rename' });

  await rename.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog', { name: `Rename ${personaName}` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(rename).toBeFocused();

  // Archive, from the keyboard: a snackbar confirms it, and focus moves to Restore.
  await page.getByRole('button', { name: 'Archive' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(`Archived ${personaName}.`)).toBeVisible();
  await expect(page.getByText(/This persona is archived/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Restore' })).toBeFocused();
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'persona-page-archived');

  // Back on the list, it's in the Archived section, with its Skill counted.
  await page.getByRole('link', { name: 'Back to my personas' }).click();
  await expect(page).toHaveURL('/personas');

  const personas = page.getByRole('list', { name: 'Personas' });

  await expect(page.getByRole('heading', { name: 'Personas', level: 2 })).toBeVisible();
  await expect(personas.getByRole('link', { name: personaName })).toHaveCount(0);

  // The Archived section starts collapsed, and its toggle opens it.
  const archivedLink = page.getByRole('link', { name: personaName });
  const toggle = page.getByRole('button', { name: /^Archived \(\d+\)$/ });

  const expand = async () => {
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(archivedLink).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(archivedLink).toBeVisible();
  };

  await expand();

  const archived = page.getByRole('list', { name: 'Archived' });

  await expect(
    archived.getByRole('listitem').filter({ has: page.getByRole('link', { name: personaName }) }),
  ).toContainText('1 skill');
  await expectAccessible(page, expand);
  await screenshotThemes(page, testInfo, 'personas-list', expand);
});
