// Covers: applications, personas
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { unzipText } from '../src/shared/testing/unzip';
import { checkLooks, expect, screenshotThemes, test } from './support';

/**
 * A saved Application at `company`, with `jobUrl`, made as a new Persona whose resume is written,
 * with its resume tailored, all through the API: its step is Submit. Returns its id.
 */
async function readyToSubmit(page: Page, personaName: string, company: string, jobUrl: string) {
  const persona = await page.request.post('/api/personas', { data: { name: personaName } });

  expect(persona.status()).toBe(201);

  // SAFETY: a 201 from POST /api/personas is the contract's Persona, which has an id.
  const { id: personaId } = (await persona.json()) as { id: string };

  const written = await page.request.put(`/api/personas/${personaId}/documents/resume`, {
    data: { text: '# Ada Lovelace\n\nAnalyst of engines.', revision: 0 },
  });

  expect(written.status()).toBe(200);

  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Engineer', status: 'saved', personaId, jobUrl },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const tailored = await page.request.post(`/api/applications/${id}/documents/resume/fork`);

  expect(tailored.status()).toBe(201);

  return id;
}

test('downloads the resume as Word and opens the posting, from one click', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's.
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Cyberdyne ${suffix}`;
  const jobUrl = `https://jobs.example.com/cyberdyne/${testInfo.project.name}-${testInfo.retry}`;

  // The posting's tab gets a page of the test's own: the test never leaves the machine.
  await page
    .context()
    .route(jobUrl, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Posting</title>' }),
    );

  const id = await readyToSubmit(page, `Submitter ${suffix}`, company, jobUrl);

  await page.goto(`/applications/${id}`);

  const step = page.getByRole('region', { name: 'Next step' });
  const download = step.getByRole('link', { name: 'Download resume and open posting' });

  await expect(download).toHaveAttribute('href', jobUrl);
  await expect(download).toHaveAttribute('target', '_blank');
  await expect(download).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(step.getByRole('button', { name: 'I applied' })).toBeVisible();
  await checkLooks(page, testInfo, 'submit-step');

  /** One click: the posting opens in a tab of its own, and the tailored resume downloads. */
  const pressDownload = async () => {
    const posting = page.waitForEvent('popup');
    const file = page.waitForEvent('download');

    await download.click();

    const tab = await posting;

    await tab.waitForURL(jobUrl);
    await tab.close();

    return file;
  };

  const docx = await pressDownload();

  expect(docx.suggestedFilename()).toBe(`Browser Test - Resume - ${company}.docx`);
  expect(
    unzipText(new Uint8Array(await readFile(await docx.path())), 'word/document.xml'),
  ).toContain('Ada Lovelace');

  // Once pressed, I applied is the filled button and the download the outlined one. Each Theme is
  // a reload, which forgets the press, so it's pressed again there.
  await screenshotThemes(page, testInfo, 'submit-step-pressed', async () => {
    await pressDownload();
  });

  // I applied, beside it, still sends it.
  await step.getByRole('button', { name: 'I applied' }).click();
  await expect(page.getByRole('button', { name: /^Status: / })).toHaveText('Status: Applied');
});
