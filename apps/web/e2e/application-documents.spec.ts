// Covers: applications, personas
import { openMore } from './application-page';
import { checkLooks, expect, test } from './support';

test('sends an application with a Persona’s resume and opens it from the application’s page', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's.
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Sender ${suffix}`;
  const company = `Hooli ${suffix}`;

  // A Persona with a resume written; its cover letter stays empty.
  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const personaField = page.getByRole('textbox', { name: 'Persona name' });

  await personaField.fill(personaName);
  await personaField.press('Enter');
  // It opens the new Persona's page.
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();
  await page.getByRole('textbox', { name: 'Resume' }).fill('# Ada Lovelace\n\nThe one I sent.');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // Started with that Persona.
  await page.goto('/applications');
  await page.getByRole('main').getByRole('button', { name: 'New application' }).click();

  const dialog = page.getByRole('dialog', { name: 'New application' });

  await dialog.getByLabel('Company').fill(company);
  await dialog.getByLabel('Job title').fill('Engineer');
  await dialog.getByRole('combobox', { name: 'Persona' }).click();
  await page.getByRole('option', { name: personaName, exact: true }).click();
  await dialog.getByRole('button', { name: 'Start application' }).click();
  // It opens the new Application's page.
  await expect(page.getByRole('heading', { name: company })).toBeVisible();

  // Sent from the Applications table: the API records its resume's Version.
  await page.getByRole('link', { name: 'Back to my applications' }).click();
  await page.getByRole('combobox', { name: `Status for ${company}` }).click();
  await page.getByRole('option', { name: 'Applied' }).click();
  await expect(page.getByRole('combobox', { name: `Status for ${company}` })).toHaveText(/Applied/);
  await page.getByRole('link', { name: company }).click();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();

  // Only the resume is listed: the empty cover letter, in More, had nothing to record.
  const sent = page.getByRole('region', { name: 'Resume' });
  const coverLetter = page.getByRole('region', { name: 'Cover letter' });

  await expect(sent.getByRole('listitem')).toHaveText([`Resume v1 · ${personaName}`]);
  await openMore(page);
  await expect(coverLetter).toContainText('No documents were recorded when this was sent.');
  await checkLooks(page, testInfo, 'application-sent-documents', () => openMore(page));

  // It opens where it reads and prints.
  await sent.getByRole('link', { name: `Resume v1 · ${personaName}` }).click();
  await expect(page.getByRole('heading', { name: `Resume v1 · ${personaName}` })).toBeVisible();
  await expect(
    // The paged preview's copies to measure and to print hold it too, unseen.
    page
      .getByRole('region', { name: 'Text' })
      .getByText('The one I sent.')
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export' })).toBeVisible();
});

test('tailors a resume from the application’s page, and sees it sent', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Tailor ${suffix}`;
  const company = `Soylent ${suffix}`;

  // A Persona whose resume is written, and a saved Application made as it: through the API, since
  // other tests cover the pages that make them.
  const persona = await page.request.post('/api/personas', { data: { name: personaName } });

  expect(persona.status()).toBe(201);

  // SAFETY: a 201 from POST /api/personas is the contract's Persona, which has an id.
  const { id: personaId } = (await persona.json()) as { id: string };

  const written = await page.request.put(`/api/personas/${personaId}/documents/resume`, {
    data: { text: '# Ada Lovelace\n\nAnalyst of engines.', revision: 0 },
  });

  expect(written.status()).toBe(200);

  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Engineer', status: 'saved', personaId },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  await page.goto(`/applications/${id}`);

  // What it will send: the Persona's resume, frozen as v1 when it's sent, with Preview, and no
  // cover letter.
  const resume = page.getByRole('region', { name: 'Resume' });
  const coverLetter = page.getByRole('region', { name: 'Cover letter' });

  await expect(resume.getByRole('listitem')).toHaveText([
    `Resume: ${personaName}'s current draft, sent as v1Preview resume`,
  ]);
  await openMore(page);
  await expect(coverLetter.getByRole('listitem')).toHaveText([
    'No cover letter written. Write the cover letter',
  ]);
  await checkLooks(page, testInfo, 'application-will-send-draft', () => openMore(page));

  // The Next step's Tailor opens the Fork's page.
  await page
    .getByRole('region', { name: 'Next step' })
    .getByRole('button', { name: 'Tailor it yourself' })
    .click();
  await expect(
    page.getByRole('heading', { name: `Resume, tailored from v1 · ${company}` }),
  ).toBeVisible();

  // Back on the application's page, it will send the Fork.
  await page.getByRole('link', { name: `Back to ${company}` }).click();
  await expect(resume.getByRole('listitem')).toHaveText(
    'Resume, tailored from v1DiscardPreview resume',
  );
  await expect(resume.getByRole('link', { name: 'Resume, tailored from v1' })).toBeVisible();
  await checkLooks(page, testInfo, 'application-will-send-fork');

  // Sent: the Fork is what went out.
  await page.goto('/applications');
  await page.getByRole('combobox', { name: `Status for ${company}` }).click();
  await page.getByRole('option', { name: 'Applied' }).click();
  await expect(page.getByRole('combobox', { name: `Status for ${company}` })).toHaveText(/Applied/);
  await page.getByRole('link', { name: company }).click();

  await expect(resume.getByRole('listitem')).toHaveText(['Resume, tailored from v1']);
  await expect(resume.getByRole('button')).toHaveCount(0);
  await checkLooks(page, testInfo, 'application-sent-fork');

  await resume.getByRole('link', { name: 'Resume, tailored from v1' }).click();
  await expect(
    page.getByRole('heading', { name: `Resume, tailored from v1 · ${company}` }),
  ).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Tailored resume' })).toHaveCount(0);
});
