import { expect, test } from '@playwright/test';
import { expectAccessible, screenshotThemes } from './support';

test('writes a Persona’s resume, saved as it’s typed, with raw HTML shown as text', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own Persona, so no attempt finds another's.
  const personaName = `Writer ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  await page
    .getByRole('list', { name: 'Personas' })
    .getByRole('link', { name: personaName })
    .click();

  // The Persona's page links to its Documents.
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();
  await expect(page.getByRole('heading', { name: `Resume · ${personaName}` })).toBeVisible();

  const editor = page.getByRole('textbox', { name: 'Resume' });
  const preview = page.getByRole('region', { name: 'Preview' });

  // An empty draft shows a placeholder.
  await expect(preview.getByText(/^Nothing here yet\./)).toBeVisible();
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'document-empty');

  // Typing: the preview follows, and the draft is saved once typing stops.
  await editor.fill(
    '# Ada Lovelace\n\nAnalyst of engines.\n\n- Notes on the Analytical Engine\n\n<b>not bold</b>',
  );
  await expect(preview.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible();
  await expect(preview.getByText('<b>not bold</b>')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect(page.getByText('In the print dialog, choose “Save as PDF”.')).toBeVisible();
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'document-written');

  // Read again from the server: the draft stuck.
  await page.reload();
  await expect(editor).toHaveValue(/^# Ada Lovelace\n\nAnalyst of engines\./);
  await expect(preview.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible();

  // Back to the Persona, from the keyboard.
  await page.getByRole('link', { name: `Back to ${personaName}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
});
