// Covers: personas
import { checkLooks, expect, screenshotThemes, showTheme, signUp, test } from './support';

test('writes a Persona’s resume, saved as it’s typed, with raw HTML shown as text', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own Persona, so no attempt finds another's.
  const personaName = `Writer ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  // It opens the new Persona's page.
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();

  // The Persona's page links to its Documents.
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();
  await expect(page.getByRole('heading', { name: `Resume · ${personaName}` })).toBeVisible();

  const editor = page.getByRole('textbox', { name: 'Resume' });
  const preview = page.getByRole('region', { name: 'Preview' });

  // An empty draft shows a placeholder, and has nothing to export.
  await expect(preview.getByText(/^Nothing here yet\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export' })).toBeDisabled();
  await checkLooks(page, testInfo, 'document-empty');

  // Typing: the preview follows, and the draft is saved once typing stops.
  await editor.fill(
    '# Ada Lovelace\n\nAnalyst of engines.\n\n- Notes on the Analytical Engine\n\n<b>not bold</b>',
  );
  await expect(preview.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible();
  // The paged preview's copies to measure and to print hold it too, unseen.
  await expect(preview.getByText('<b>not bold</b>').filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  // Export, and no print hint until PDF is chosen.
  await expect(page.getByRole('button', { name: 'Export' })).toBeEnabled();
  await expect(page.getByText('In the print dialog, choose “Save as PDF”.')).toBeHidden();
  await checkLooks(page, testInfo, 'document-written');

  // Read again from the server: the draft stuck.
  await page.reload();
  await expect(editor).toHaveValue(/^# Ada Lovelace\n\nAnalyst of engines\./);
  await expect(preview.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible();

  // Back to the Persona, from the keyboard.
  await page.getByRole('link', { name: `Back to ${personaName}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
});

test('pastes from Google Docs as Markdown, and formats with the bar, undone from the keyboard', async ({
  page,
}, testInfo) => {
  const personaName = `Formatter ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();

  const editor = page.getByRole('textbox', { name: 'Resume' });
  const preview = page.getByRole('region', { name: 'Preview' });
  const bar = page.getByRole('toolbar', { name: 'Formatting' });

  // A copy from Google Docs, pasted as the browser would: its heading and bullet come through.
  await editor.focus();
  await editor.evaluate((textarea) => {
    const clipboardData = new DataTransfer();

    clipboardData.setData(
      'text/html',
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-5e1f">' +
        '<h2 dir="ltr"><span>Experience</span></h2>' +
        '<ul><li dir="ltr"><p dir="ltr"><span>Led a team of five</span></p></li></ul></b>',
    );
    clipboardData.setData('text/plain', 'Experience\nLed a team of five');
    textarea.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(preview.getByRole('heading', { name: 'Experience', level: 2 })).toBeVisible();
  await expect(preview.getByRole('listitem')).toHaveText('Led a team of five');
  await expect(editor).toHaveValue(/^## Experience\n\n- +Led a team of five$/);

  // The bar writes the Markdown: a Section, then Bold, focus back in the editor each time.
  await editor.fill('Analytical Engines');
  await bar.getByRole('button', { name: 'Section', exact: true }).click();
  await expect(editor).toHaveValue('## Analytical Engines');
  await expect(editor).toBeFocused();

  // Select "Analytical": from the end, past " Engines", then ten characters back.
  await editor.press('End');

  for (let step = 0; step < ' Engines'.length; step += 1) await editor.press('ArrowLeft');

  for (let step = 0; step < 'Analytical'.length; step += 1) await editor.press('Shift+ArrowLeft');
  await bar.getByRole('button', { name: 'Bold' }).click();
  await expect(editor).toHaveValue('## **Analytical** Engines');
  await expect(
    preview.getByRole('heading', { name: 'Analytical Engines', level: 2 }),
  ).toBeVisible();

  // The browser's undo takes each back.
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveValue('## Analytical Engines');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveValue('Analytical Engines');

  // The bar as it looks, over a formatted draft, once it's saved (each Theme is a reload away).
  await bar.getByRole('button', { name: 'Section', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await checkLooks(page, testInfo, 'document-formatting-bar');
});

test('prints a resume in the paper’s type and sizes, whatever the Theme', async ({
  page,
}, testInfo) => {
  const personaName = `Printer ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();

  // In print, the article is all that shows: what holds it gives up its box.
  const article = page.getByRole('article');

  await page
    .getByRole('textbox', { name: 'Resume' })
    .fill('# Ada Lovelace\n\n### Analytical Engines\n\n**Analyst**\n\nWrote the first program.');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // Under Fantasy, whose own type is a serif: the print is in the paper's.
  await showTheme(page, 'fantasy');
  await page.emulateMedia({ media: 'print' });

  const look = (role: 'h1' | 'h3' | 'p') =>
    article
      .locator(role)
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element);

        return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight };
      });

  const name = await look('h1');
  const company = await look('h3');
  const body = await look('p');

  for (const { family } of [name, company, body]) {
    expect(family).toMatch(/^Arial\b/);
  }

  // 20pt, 12pt and 11pt.
  expect(parseFloat(name.size)).toBeCloseTo(26.67, 1);
  expect(parseFloat(company.size)).toBeCloseTo(16, 1);
  expect(parseFloat(body.size)).toBeCloseTo(14.67, 1);
  expect(company.weight).toBe('700');
  await expect(article.getByText('Analyst', { exact: true })).toHaveCSS('font-weight', '700');

  await screenshotThemes(page, testInfo, 'document-printed');
  await page.emulateMedia({ media: null });
});

// Fifty one-line paragraphs: between 20px and 36px each in the paper's type, so more than one
// Letter or A4 sheet (912px and 979px of content) and less than two.
const TWO_PAGES = [
  '# Ada Lovelace',
  ...Array.from({ length: 50 }, (_, index) => `Note ${index + 1} on the Analytical Engine.`),
].join('\n\n');

// The Paper size is the account's (ADR-0126): this test signs up an account of its own, so the
// shared one stays at Letter for the specs that assume it.
test.describe('the paged preview', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('shows a resume as the sheets it prints on, at the account’s Paper size', async ({
    page,
  }, testInfo) => {
    const name = `Pager ${testInfo.project.name} ${testInfo.retry}`;

    await signUp(page, { name, email: `pager-${Date.now()}@example.com` });
    await page.goto('/personas');
    await page.getByRole('button', { name: 'New persona' }).click();

    const field = page.getByRole('textbox', { name: 'Persona name' });

    await field.fill('Paged');
    await field.press('Enter');
    await expect(page.getByRole('heading', { name: 'Paged', exact: true })).toBeVisible();
    await page
      .getByRole('list', { name: 'Documents' })
      .getByRole('link', { name: 'Resume' })
      .click();

    await page.getByRole('textbox', { name: 'Resume' }).fill(TWO_PAGES);
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

    const preview = page.getByRole('region', { name: 'Preview' });
    const sheets = preview.getByRole('region', { name: 'Pages' });

    if (testInfo.project.name === 'phone') {
      // Too narrow for sheets: the text reflows, with the count of pages under it.
      await expect(preview.getByText('2 pages', { exact: true })).toBeVisible();
      await expect(sheets).toHaveCount(0);
      await expect(preview.getByRole('article')).toHaveCount(1);
      await expect(
        preview.getByText('Note 50 on the Analytical Engine.').filter({ visible: true }),
      ).toHaveCount(1);
      await checkLooks(page, testInfo, 'document-paged-narrow', async () => {
        await expect(preview.getByText('2 pages', { exact: true })).toBeVisible();
      });

      return;
    }

    await expect(sheets.getByText('Page 1 of 2', { exact: true })).toBeVisible();
    await expect(sheets.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    // One Document: the sheets expose no article, and their text once.
    await expect(preview.getByRole('article')).toHaveCount(0);
    await expect(sheets.getByText('Note 50 on the Analytical Engine.')).toHaveCount(1);
    await checkLooks(page, testInfo, 'document-paged-sheets', async () => {
      await expect(sheets.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    });

    // A sheet's shape: the scaled box above its label.
    const ratio = () =>
      sheets.getByText(/^Page 1 of \d+$/).evaluate((label) => {
        const box = label.previousElementSibling?.getBoundingClientRect();

        return box ? box.width / box.height : 0;
      });

    expect(await ratio()).toBeCloseTo(612 / 792, 2);

    // In print, only the marked copy shows, and no sheet.
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('[data-prints]')).toBeVisible();
    await expect(sheets).toBeHidden();
    await expect(page.getByRole('article')).toHaveCount(1);
    await page.emulateMedia({ media: null });

    // A4 from the account menu: the sheets redraw at its shape.
    await page.getByRole('button', { name: `Account, ${name}` }).click();
    await page
      .getByRole('menu')
      .getByRole('group', { name: 'Paper size' })
      .getByRole('menuitemradio', { name: 'A4' })
      .click();
    await page.keyboard.press('Escape');
    await expect.poll(ratio).toBeCloseTo(595.28 / 841.89, 2);
    await expect(sheets.getByText(/^Page 1 of \d+$/)).toBeVisible();
  });
});

test('saves Versions of a resume, opens the first and copies it back to the draft', async ({
  page,
}, testInfo) => {
  const personaName = `Versioner ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  // It opens the new Persona's page.
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();

  const editor = page.getByRole('textbox', { name: 'Resume' });
  const label = page.getByRole('textbox', { name: 'Label (optional)' });
  const saveVersion = page.getByRole('button', { name: 'Save version' });
  const history = page.getByRole('list', { name: 'Versions' });

  // Nothing to freeze yet.
  await expect(page.getByText('No versions yet.')).toBeVisible();
  await expect(saveVersion).toBeDisabled();

  // The first Version, labeled, saved straight after typing: the pending change goes first.
  await editor.fill('# Ada Lovelace\n\nThe wording that worked.');
  await label.fill('Sent to Acme');
  await saveVersion.click();
  await expect(page.getByText('Saved as v1')).toBeVisible();
  await expect(history.getByRole('link')).toHaveText([/^v1 · Sent to Acme · /]);

  // The second, unlabeled, at the top.
  await editor.fill('# Ada Lovelace\n\nA wording to try.');
  await saveVersion.click();
  await expect(page.getByText('Saved as v2')).toBeVisible();
  await expect(history.getByRole('link')).toHaveText([/^v2 · [^·]+$/, /^v1 · Sent to Acme · /]);
  await checkLooks(page, testInfo, 'document-versions');

  // The first, read-only.
  await history.getByRole('link', { name: /^v1 · / }).click();
  await expect(
    page.getByRole('heading', { name: `Resume v1 – Sent to Acme · ${personaName}` }),
  ).toBeVisible();

  const text = page.getByRole('region', { name: 'Text' });

  // The paged preview's copies to measure and to print hold it too, unseen.
  await expect(text.getByText('The wording that worked.').filter({ visible: true })).toBeVisible();

  const hint = page.getByText('In the print dialog, choose “Save as PDF”.');

  await expect(hint).toBeHidden();
  await checkLooks(page, testInfo, 'version');

  // Export → PDF prints under the file's name, then puts the page's title back once printing is
  // done. The print dialog is stubbed: it records the title it's opened under, then closes.
  const title = await page.title();

  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.printedTitle = document.title;
      window.dispatchEvent(new Event('afterprint'));
    };
  });
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'PDF' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-printed-title', 'Browser Test - Resume');
  expect(await page.title()).toBe(title);
  await expect(hint).toBeVisible();

  // Copy to draft asks first.
  const dialog = page.getByRole('alertdialog', { name: 'Copy v1 to the draft?' });

  const openDialog = async () => {
    await page.getByRole('button', { name: 'Copy to draft' }).click();
    await expect(dialog).toBeVisible();
  };

  await openDialog();
  await checkLooks(page, testInfo, 'version-copy-dialog', openDialog);
  await dialog.getByRole('button', { name: 'Copy to draft' }).click();

  // Back on the Document, with the first Version's text in the editor.
  await expect(page.getByRole('heading', { name: `Resume · ${personaName}` })).toBeVisible();
  await expect(editor).toHaveValue('# Ada Lovelace\n\nThe wording that worked.');

  // It stuck on the server too.
  await page.reload();
  await expect(editor).toHaveValue('# Ada Lovelace\n\nThe wording that worked.');
});
