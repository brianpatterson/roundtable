// Covers: applications, personas
import { openMore } from './application-page';
import { checkLooks, expect, test } from './support';

test('picks an application’s Persona when starting it, then clears and chooses it on its page', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's (the database is
  // reset per run, not per attempt, and every test shares one user).
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Platform ${suffix}`;
  const company = `Initech ${suffix}`;

  // A Persona to pick.
  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const personaField = page.getByRole('textbox', { name: 'Persona name' });

  await personaField.fill(personaName);
  await personaField.press('Enter');
  // It opens the new Persona's page.
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();

  // The New application dialog offers it. Earlier specs share this user, so what it starts on
  // depends on them.
  await page.goto('/applications');

  const dialog = page.getByRole('dialog', { name: /^New (application|quest)$/ });
  const formPersona = dialog.getByRole('combobox', { name: 'Persona' });

  // Filled in again after each Theme's reload. Fantasy calls an Application a Quest.
  const fillDialog = async () => {
    await page
      .getByRole('main')
      .getByRole('button', { name: /^New (application|quest)$/ })
      .click();
    await dialog.getByLabel('Company').fill(company);
    await dialog.getByLabel('Job title').fill('Platform Engineer');
    await formPersona.click();
    await page.getByRole('option', { name: personaName, exact: true }).click();
    await expect(formPersona).toHaveText(personaName);
  };

  await fillDialog();
  await checkLooks(page, testInfo, 'new-application-persona-picked', fillDialog);
  await dialog.getByRole('button', { name: /^Start (application|quest)$/ }).click();

  // It opens the new Application's page, which shows the Persona it was started with.
  await expect(page.getByRole('heading', { name: company })).toBeVisible();

  // In More: with none picked, the Next step has a picker of its own.
  const persona = page
    .getByRole('region', { name: 'More' })
    .getByRole('combobox', { name: 'Persona' });

  await openMore(page);
  await expect(persona).toHaveText(personaName);

  // The dialog now opens on that Persona: the one used last.
  await page.getByRole('link', { name: 'Back to my applications' }).click();
  await page.getByRole('main').getByRole('button', { name: 'New application' }).click();
  await expect(formPersona).toHaveText(personaName);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: company }).click();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();

  await openMore(page);

  // Clear it: a snackbar confirms, and it stays cleared once read again from the server.
  await persona.click();
  await page.getByRole('option', { name: 'None', exact: true }).click();
  await expect(page.getByText('Persona cleared.')).toBeVisible();
  await page.reload();
  await openMore(page);
  await expect(persona).toHaveText('None');

  // Choose it again.
  await persona.click();
  await page.getByRole('option', { name: personaName, exact: true }).click();
  await expect(page.getByText(`Persona set to ${personaName}.`)).toBeVisible();
  await expect(persona).toHaveText(personaName);
  await checkLooks(page, testInfo, 'application-persona-chosen', () => openMore(page));

  await page.reload();
  await openMore(page);
  await expect(persona).toHaveText(personaName);
});
