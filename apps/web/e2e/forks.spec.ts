// Covers: applications, personas
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, screenshotThemes } from './support';

/**
 * A saved Application at `company`, made as a new Persona whose resume is written, with its resume
 * tailored: all through the API, since tailoring from the application's page is #409's. Returns
 * the Application's id.
 */
async function tailoredApplication(page: Page, personaName: string, company: string) {
  const persona = await page.request.post('/api/personas', { data: { name: personaName } });

  expect(persona.status()).toBe(201);

  // SAFETY: a 201 from POST /api/personas is the contract's Persona, which has an id.
  const { id: personaId } = (await persona.json()) as { id: string };

  const written = await page.request.put(`/api/personas/${personaId}/documents/resume`, {
    data: {
      text: '# Ada Lovelace\n\nAnalyst of engines.\n\n- Notes on the Analytical Engine',
      revision: 0,
    },
  });

  expect(written.status()).toBe(200);

  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Engineer', status: 'saved', personaId },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const tailored = await page.request.post(`/api/applications/${id}/documents/resume/fork`);

  expect(tailored.status()).toBe(201);

  return id;
}

test('edits an application’s tailored resume, compares it with its Version, and discards it', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's.
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Acme ${suffix}`;
  const id = await tailoredApplication(page, `Tailorer ${suffix}`, company);

  await page.goto(`/applications/${id}/documents/resume`);
  await expect(
    page.getByRole('heading', { name: `Resume, tailored from v1 · ${company}` }),
  ).toBeVisible();

  // Edited as a draft is, and autosaved.
  const editor = page.getByRole('textbox', { name: 'Tailored resume' });

  await expect(editor).toHaveValue(/Analyst of engines/);
  await editor.fill('# Ada Lovelace\n\nEngineer of engines.\n\n- Notes on the Analytical Engine');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // The editor and its preview: side by side, or stacked on a phone with the editor first.
  const editorBox = await editor.boundingBox();
  const previewBox = await page.getByRole('region', { name: 'Preview' }).boundingBox();

  if (!editorBox || !previewBox) throw new Error('The editor or its preview isn’t shown');

  if ((page.viewportSize()?.width ?? 0) < 600) {
    expect(previewBox.y).toBeGreaterThan(editorBox.y);
  } else {
    expect(previewBox.x).toBeGreaterThan(editorBox.x);
  }

  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'fork-editor');

  // An edit, then Compare: it's saved first, so the Comparison shows it.
  await editor.fill('# Ada Lovelace\n\nEngineer of engines.\n\n- Notes on the Difference Engine');
  await page.getByRole('button', { name: 'Compare with v1' }).click();

  await expect(page.getByRole('heading', { name: 'Resume v1 → tailored' })).toBeVisible();
  await expect(page.getByRole('deletion')).toHaveText(['Analyst', 'Analytical']);
  await expect(page.getByRole('insertion')).toHaveText(['Engineer', 'Difference']);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'fork-comparison');

  // Back to the Fork, from the keyboard, then Discard: it asks first.
  await page.getByRole('link', { name: 'Back to Resume, tailored from v1' }).focus();
  await page.keyboard.press('Enter');
  await expect(editor).toHaveValue(/Difference Engine/);

  const discard = page.getByRole('button', { name: 'Discard' });

  const dialog = page.getByRole('alertdialog', { name: 'Discard the tailored resume?' });

  const openDialog = async () => {
    await discard.click();
    await expect(dialog).toBeVisible();
  };

  await openDialog();
  await expectAccessible(page, openDialog);
  await screenshotThemes(page, testInfo, 'fork-discard-dialog', openDialog);

  // Escape keeps it, and focus returns to Discard.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(discard).toBeFocused();

  await discard.click();
  await dialog.getByRole('button', { name: 'Discard' }).click();

  await expect(page.getByRole('heading', { name: company })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/applications/${id}`);

  // It's gone.
  await page.goto(`/applications/${id}/documents/resume`);
  await expect(page.getByRole('heading', { name: 'Tailored document not found' })).toBeVisible();
});
