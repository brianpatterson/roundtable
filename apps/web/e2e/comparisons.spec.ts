// Covers: personas
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, screenshotThemes } from './support';

/** Where the line removed and the line added sit: beside each other, or one above the other. */
async function expectLayout(page: Page) {
  const removed = await page.getByRole('deletion').first().boundingBox();
  const added = await page.getByRole('insertion').first().boundingBox();

  if (!removed || !added) throw new Error('The comparison shows no change');

  // The phone project is narrower than the 600px where the comparison becomes one column.
  if ((page.viewportSize()?.width ?? 0) < 600) {
    // One column: the removed line, then the added one below it.
    expect(added.y).toBeGreaterThan(removed.y);
  } else {
    // Side by side: before on the left, after on the right, on the same row.
    expect(added.x).toBeGreaterThan(removed.x);
    expect(Math.abs(added.y - removed.y)).toBeLessThan(2);
  }
}

test('compares two Versions of a resume, then a Version with the draft', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own Persona, so no attempt finds another's.
  const personaName = `Comparer ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  // It opens the new Persona's page.
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();

  const editor = page.getByRole('textbox', { name: 'Resume' });
  const saveVersion = page.getByRole('button', { name: 'Save version' });

  // No Version, nothing to compare with.
  await expect(page.getByText('No versions yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Compare with/ })).toHaveCount(0);

  await editor.fill('# Ada Lovelace\n\nAnalyst of engines.\n\n- Notes on the Analytical Engine');
  await saveVersion.click();
  await expect(page.getByText('Saved as v1')).toBeVisible();

  await editor.fill('# Ada Lovelace\n\nEngineer of engines.\n\n- Notes on the Analytical Engine');
  await saveVersion.click();
  await expect(page.getByText('Saved as v2')).toBeVisible();

  // v2's page compares with the Version before it by default.
  await page
    .getByRole('list', { name: 'Versions' })
    .getByRole('link', { name: /^v2 · / })
    .click();

  const compareWith = page.getByRole('combobox', { name: 'Compare with…' });

  await expect(compareWith).toHaveText(/Resume v1/);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Resume v1 → v2' })).toBeVisible();
  await expect(page.getByRole('deletion')).toHaveText(['Analyst']);
  await expect(page.getByRole('insertion')).toHaveText(['Engineer']);
  // The Markdown as written, not rendered.
  await expect(page.getByText('# Ada Lovelace').first()).toBeVisible();
  await expectLayout(page);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'comparison-versions');

  // Back on the Document, a new edit, then Compare with v2: the edit is saved first.
  await page.getByRole('link', { name: 'Back to Resume' }).click();
  await editor.fill('# Ada Lovelace\n\nEngineer of engines.\n\n- Notes on the Difference Engine');
  await page.getByRole('button', { name: 'Compare with v2' }).click();

  await expect(page.getByRole('heading', { name: 'Resume v2 → draft' })).toBeVisible();
  await expect(page.getByRole('deletion')).toHaveText(['Analytical']);
  await expect(page.getByRole('insertion')).toHaveText(['Difference']);
  await expectLayout(page);
  await expectAccessible(page);
  await screenshotThemes(page, testInfo, 'comparison-draft');

  // The Version it compared, from the keyboard.
  await page.getByRole('link', { name: 'Resume v2', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: `Resume v2 · ${personaName}` })).toBeVisible();
});
