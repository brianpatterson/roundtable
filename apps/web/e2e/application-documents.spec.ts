import { expect, test } from '@playwright/test';
import { expectAccessible, screenshotThemes } from './support';

test('sends an application with a Persona’s resume and opens it from the application’s page', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's.
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Sender ${suffix}`;
  const company = `Hooli ${suffix}`;

  // A Persona with a resume written; its cover letter stays empty.
  await page.goto('/personas');

  const personaField = page.getByRole('textbox', { name: 'Persona name' });

  await personaField.fill(personaName);
  await personaField.press('Enter');
  await page
    .getByRole('list', { name: 'Personas' })
    .getByRole('link', { name: personaName })
    .click();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();
  await page.getByRole('textbox', { name: 'Resume' }).fill('# Ada Lovelace\n\nThe one I sent.');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // Sent with that Persona: the API records its resume's Version.
  await page.goto('/applications');
  await page.getByLabel('Company').fill(company);
  await page.getByLabel('Job title').fill('Engineer');
  await page.getByRole('combobox', { name: 'Persona' }).click();
  await page.getByRole('option', { name: personaName, exact: true }).click();
  await page.getByRole('button', { name: 'Add as applied' }).click();
  await page.getByRole('link', { name: company }).click();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();

  // Only the resume is listed: the empty cover letter had nothing to record.
  const sent = page.getByRole('region', { name: 'Sent documents' });

  await expect(sent.getByRole('listitem')).toHaveText([`Resume v1 · ${personaName}`]);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'application-sent-documents');

  // It opens where it reads and prints.
  await sent.getByRole('link', { name: `Resume v1 · ${personaName}` }).click();
  await expect(page.getByRole('heading', { name: `Resume v1 · ${personaName}` })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Text' }).getByText('The one I sent.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible();
});
