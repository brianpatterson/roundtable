// Covers: applications, personas
import { readFile } from 'node:fs/promises';
import type { Download, Page } from '@playwright/test';
import { unzipText } from '../src/shared/testing/unzip';
import { checkLooks, expect, test } from './support';

/** A download's bytes, once it has finished. */
async function downloaded(download: Download) {
  return new Uint8Array(await readFile(await download.path()));
}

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

  await checkLooks(page, testInfo, 'fork-editor');

  // An edit, then Compare: it's saved first, so the Comparison shows it.
  await editor.fill('# Ada Lovelace\n\nEngineer of engines.\n\n- Notes on the Difference Engine');
  await page.getByRole('button', { name: 'Compare with v1' }).click();

  await expect(page.getByRole('heading', { name: 'Resume v1 → tailored' })).toBeVisible();
  await expect(page.getByRole('deletion')).toHaveText(['Analyst', 'Analytical']);
  await expect(page.getByRole('insertion')).toHaveText(['Engineer', 'Difference']);
  await checkLooks(page, testInfo, 'fork-comparison');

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
  await checkLooks(page, testInfo, 'fork-discard-dialog', openDialog);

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

test('exports a tailored resume as Word and as Markdown, named for the account and the company', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Initech ${suffix}`;
  const id = await tailoredApplication(page, `Exporter ${suffix}`, company);

  await page.goto(`/applications/${id}/documents/resume`);

  const editor = page.getByRole('textbox', { name: 'Tailored resume' });
  const menu = page.getByRole('menu');

  await expect(editor).toHaveValue(/Analyst of engines/);

  const openMenu = async () => {
    await page.getByRole('button', { name: 'Export' }).click();
    await expect(menu).toBeVisible();
  };

  await openMenu();
  // No PDF (ADR-0131): the browser's own Print still prints the pages.
  await expect(menu.getByRole('menuitem')).toHaveText(['Word (.docx)', 'Markdown (.md)']);
  await checkLooks(page, testInfo, 'export-menu', openMenu);

  // Word: a .docx with the Fork's heading as Heading 1, sized from the page's print tokens.
  const word = page.waitForEvent('download');

  await page.getByRole('menuitem', { name: 'Word (.docx)' }).click();

  const docx = await word;

  expect(docx.suggestedFilename()).toBe(`Browser Test - Resume - ${company}.docx`);

  const bytes = await downloaded(docx);

  expect(unzipText(bytes, 'word/document.xml')).toMatch(
    /<w:pStyle w:val="Heading1"\/>[\s\S]*?<w:t[^>]*>Ada Lovelace<\/w:t>/,
  );
  // 11pt Arial, the body's print tokens, in half-points.
  expect(unzipText(bytes, 'word/styles.xml')).toMatch(
    /<w:docDefaults>[\s\S]*w:ascii="Arial"[\s\S]*<w:sz w:val="22"\/>/,
  );

  // Markdown: the editor's text as it is, typed but not yet saved.
  const typed = '# Ada Lovelace\n\nNot saved yet: exported as typed.';

  await editor.fill(typed);
  await openMenu();

  const markdown = page.waitForEvent('download');

  await page.getByRole('menuitem', { name: 'Markdown (.md)' }).click();

  const md = await markdown;

  expect(md.suggestedFilename()).toBe(`Browser Test - Resume - ${company}.md`);
  expect(new TextDecoder().decode(await downloaded(md))).toBe(typed);
});
