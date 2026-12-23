// Covers: personas
import type { Page, TestInfo } from '@playwright/test';
import {
  Document,
  Header,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
import { checkLooks, expect, test } from './support';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A Word resume: a heading, bold, a bulleted list and a table, and a name in the page header. */
async function wordResume() {
  const cell = (text: string) => new TableCell({ children: [new Paragraph(text)] });

  const document = new Document({
    sections: [
      {
        headers: {
          default: new Header({ children: [new Paragraph('Header contact line')] }),
        },
        children: [
          new Paragraph({ text: 'Ada Lovelace', heading: HeadingLevel.HEADING_1 }),
          new Paragraph({ children: [new TextRun({ text: 'Analyst', bold: true })] }),
          new Paragraph({ text: 'Notes on the Engine', bullet: { level: 0 } }),
          new Paragraph({ text: 'First program', bullet: { level: 0 } }),
          new Table({
            rows: [
              new TableRow({ children: [cell('Skill'), cell('Years')] }),
              new TableRow({ children: [cell('Mathematics'), cell('20')] }),
            ],
          }),
        ],
      },
    ],
  });

  return { name: 'Resume.docx', mimeType: DOCX, buffer: await Packer.toBuffer(document) };
}

/** Opens a new Persona's resume, named for the project and retry so no attempt finds another's. */
async function openResume(page: Page, testInfo: TestInfo, prefix: string) {
  const personaName = `${prefix} ${testInfo.project.name} ${testInfo.retry}`;

  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const field = page.getByRole('textbox', { name: 'Persona name' });

  await field.fill(personaName);
  await field.press('Enter');
  await expect(page.getByRole('heading', { name: personaName, exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Documents' }).getByRole('link', { name: 'Resume' }).click();
  await expect(page.getByRole('heading', { name: `Resume · ${personaName}` })).toBeVisible();
}

/** Presses Enter on Import and gives the file picker `file`. */
async function importFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');

  await page.getByRole('button', { name: 'Import' }).press('Enter');
  await (await chooser).setFiles(file);
}

/** Where snackbars show; an error's is announced again, out of sight, as an alert. */
const snackbar = (page: Page) => page.getByRole('region', { name: 'Notifications' });

const notice = (page: Page) =>
  page.getByRole('status').filter({ hasText: /^Headers, footers and text boxes/ });

test('imports a Markdown file, then a Word file, keeping each previous draft as a Version', async ({
  page,
}, testInfo) => {
  await openResume(page, testInfo, 'Importer');

  const editor = page.getByRole('textbox', { name: 'Resume' });
  const preview = page.getByRole('region', { name: 'Preview' });
  const history = page.getByRole('list', { name: 'Versions' });

  await editor.fill('Typed first');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // A Markdown file, from the keyboard.
  await importFile(page, {
    name: 'resume.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# From Markdown\r\n\r\nPlain text.'),
  });
  await expect(editor).toHaveValue('# From Markdown\n\nPlain text.');
  await expect(
    page.getByText('Imported. Your previous draft is saved as Resume v1 – Before import.'),
  ).toBeVisible();
  await expect(history.getByRole('link')).toHaveText([/^v1 · Before import · /]);
  await expect(page.getByRole('button', { name: 'Import' })).toBeFocused();

  // A Word file: its structure comes through, its page header doesn't, and the page says so.
  await importFile(page, await wordResume());
  await expect(editor).toHaveValue(
    '# Ada Lovelace\n\n**Analyst**\n\n-   Notes on the Engine\n-   First program\n\n' +
      '| Skill | Years |\n| --- | --- |\n| Mathematics | 20 |',
  );
  await expect(preview.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible();
  await expect(preview.getByRole('table')).toBeVisible();
  await expect(page.getByText('Header contact line')).toHaveCount(0);
  await expect(notice(page)).toBeVisible();
  await expect(history.getByRole('link')).toHaveText([
    /^v2 · Before import · /,
    /^v1 · Before import · /,
  ]);

  // Each Theme is a reload away, which takes the notice with it: the Word file is imported again
  // (each time keeping the draft before it as one more Version).
  await checkLooks(page, testInfo, 'document-imported-docx', async () => {
    await importFile(page, await wordResume());
    await expect(notice(page)).toBeVisible();
  });

  await notice(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice(page)).toHaveCount(0);
});

test('refuses a PDF, saying which files it takes', async ({ page }, testInfo) => {
  await openResume(page, testInfo, 'Refused');

  const editor = page.getByRole('textbox', { name: 'Resume' });

  await editor.fill('Kept');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  await importFile(page, {
    name: 'resume.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
  });

  await expect(snackbar(page).getByText('Choose a .docx, .md or .txt file.')).toBeVisible();
  await expect(editor).toHaveValue('Kept');
});

test('leaves the draft as it was, editable, when the user has too many Versions', async ({
  page,
}, testInfo) => {
  await openResume(page, testInfo, 'Full');

  const editor = page.getByRole('textbox', { name: 'Resume' });

  await editor.fill('Kept');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // Making 500 Versions takes too long: the API's own answer stands in for it.
  await page.route('**/api/personas/*/documents/resume/import', (route) =>
    route.fulfill({ status: 400, json: { _tag: 'TooManyVersions' } }),
  );

  await importFile(page, {
    name: 'resume.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# New'),
  });

  await expect(
    snackbar(page).getByText(/^You can have at most 500 versions across all your documents\./),
  ).toBeVisible();
  await expect(editor).toHaveValue('Kept');
  await expect(editor).toBeEditable();
  await expect(page.getByRole('button', { name: 'Import' })).toBeFocused();
});
