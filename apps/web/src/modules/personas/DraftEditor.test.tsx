import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Document } from '@roundtable/contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUpFakeApi } from '../../shared/testing/fake-api';
import { freshModules } from '../../shared/testing/fresh-modules';
import type { Draft, DraftState } from './draft';
import { loadHtmlToMarkdown } from './html-to-markdown';

// Inside AuthGate, as in the app (Export names its files with the account's name): the session
// and the Paper size are the in-memory API's, signed in as Ada.
setUpFakeApi();

const modules = freshModules(async () => ({
  ...(await import('./DraftEditor')),
  ...(await import('../identity')),
  ...(await import('../../design-system')),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

// What a chunk's `import()` does in a tab open across a deploy: the old chunk is gone.
const chunkGone = () =>
  Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

// The editor on its own, over a Draft that records what it's told: DocumentPage's and ForkPage's
// tests cover it over the real Draft and the in-memory API.
const STATE: DraftState = { text: 'Ada Lovelace', status: undefined, changedElsewhere: true };

// The server is changing the text (a Suggestion accepted, an Import).
const WRITING: DraftState = { ...STATE, writing: true };

type DocumentDraft = Draft<Document>;

const fakeDraft = () =>
  ({
    getState: () => STATE,
    subscribe: () => () => {},
    edit: vi.fn<DocumentDraft['edit']>(),
    flush: vi.fn<DocumentDraft['flush']>(),
    saveNow: vi.fn<DocumentDraft['saveNow']>(async () => true),
    hasUnsavedChanges: () => false,
    reload: vi.fn<DocumentDraft['reload']>(async () => {}),
    write: async () => ({ outcome: 'unsaved' as const }),
    discard: vi.fn<DocumentDraft['discard']>(),
  }) satisfies DocumentDraft;

const renderEditor = async (
  draft: DocumentDraft,
  state: DraftState = STATE,
  htmlToMarkdown = loadHtmlToMarkdown,
) => {
  // Turndown loaded once, so a paste's conversion settles within a test.
  await loadHtmlToMarkdown();

  const { AuthGate, DraftEditor, SnackbarProvider, createSnackbars } = modules();
  const snackbars = createSnackbars();
  const queryClient = new QueryClient();

  const editor = (editorState: DraftState) => (
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>
          {() => (
            <DraftEditor
              draft={draft}
              state={editorState}
              kind="resume"
              name="Resume"
              nameInSentence="resume"
              htmlToMarkdown={htmlToMarkdown}
            />
          )}
        </AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>
  );

  const { rerender } = render(editor(state));

  // Signed in: the editor shows.
  await screen.findByRole('textbox', { name: 'Resume' });

  /** Renders the same editor again, its Draft in another state. */
  return (nextState: DraftState) => rerender(editor(nextState));
};

// Every pending promise callback runs before a timer's.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Resume' });

/** Pastes `data` into the editor at its end; answers whether the browser's paste still happens. */
const paste = (data: Record<string, string>) => {
  field().setSelectionRange(field().value.length, field().value.length);

  return fireEvent.paste(field(), {
    clipboardData: { getData: (type: string) => data[type] ?? '' },
  });
};

const WORD_HTML =
  '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
  '<p class="MsoNormal" style="mso-margin-top-alt:auto">Experience<o:p></o:p></p></body></html>';

const LIST_HTML = '<h2>Experience</h2><ul><li>Led a team</li></ul>';

describe('DraftEditor: while the Draft is writing', () => {
  it('takes no typing and turns Reload off, leaving Export on', async () => {
    const draft = fakeDraft();

    await renderEditor(draft, WRITING);
    await userEvent.type(field(), '!');

    expect(field()).toHaveProperty('readOnly', true);
    expect(field()).toHaveProperty('value', 'Ada Lovelace');
    expect(draft.edit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Export' })).toHaveProperty('disabled', false);
  });

  it('is editable, with Reload on, otherwise', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);
    await userEvent.type(field(), '!');

    expect(field()).toHaveProperty('readOnly', false);
    expect(draft.edit).toHaveBeenCalledWith('Ada Lovelace!');
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveProperty('disabled', false);
  });
});

describe('DraftEditor: paste', () => {
  it('converts Word’s HTML to Markdown, in place of the browser’s paste', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);

    expect(paste({ 'text/html': WORD_HTML, 'text/plain': 'Experience' })).toBe(false);
    await waitFor(() => expect(draft.edit).toHaveBeenCalledWith('Ada LovelaceExperience'));
  });

  it('converts headings and bullets', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);
    paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience\nLed a team' });

    await waitFor(() =>
      expect(draft.edit).toHaveBeenCalledWith(
        expect.stringMatching(/^Ada Lovelace## Experience\n\n- +Led a team$/),
      ),
    );
  });

  it('leaves plain text, and HTML without structure, to the browser', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);

    expect(paste({ 'text/plain': '# Heading' })).toBe(true);
    expect(
      paste({
        'text/html': '<pre><span style="color: red"># Heading</span></pre>',
        'text/plain': '# Heading',
      }),
    ).toBe(true);
    await Promise.resolve();
    expect(draft.edit).not.toHaveBeenCalled();
  });

  it('leaves a Shift+paste to the browser, and converts the next paste', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);
    fireEvent.keyDown(field(), { key: 'V', code: 'KeyV', shiftKey: true, ctrlKey: true });

    expect(paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience' })).toBe(true);
    expect(paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience' })).toBe(false);
  });

  it('forgets a Shift+V once another key goes down or up', async () => {
    await renderEditor(fakeDraft());
    fireEvent.keyDown(field(), { key: 'V', code: 'KeyV', shiftKey: true });
    fireEvent.keyUp(field(), { key: 'V', code: 'KeyV', shiftKey: true });

    expect(paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience' })).toBe(false);
  });

  it('pastes nothing while read-only, leaving the paste to the read-only textarea', async () => {
    const draft = fakeDraft();

    await renderEditor(draft, WRITING);

    expect(paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience' })).toBe(true);
    await settle();
    expect(draft.edit).not.toHaveBeenCalled();
  });

  it('inserts nothing when the editor turns read-only while turndown loads', async () => {
    const draft = fakeDraft();
    const convert = await loadHtmlToMarkdown();
    let loaded = (_convert: (html: string) => string) => {};

    const loading = new Promise<(html: string) => string>((resolve) => {
      loaded = resolve;
    });

    const rerender = await renderEditor(draft, STATE, () => loading);

    expect(paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience' })).toBe(false);
    rerender(WRITING);
    loaded(convert);
    await settle();

    expect(draft.edit).not.toHaveBeenCalled();
  });

  it('inserts nothing past 50,000 characters, and says so', async () => {
    const draft = fakeDraft();

    await renderEditor(draft, { ...STATE, text: 'x'.repeat(49_990) });
    paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience\nLed a team' });

    // The snackbar announces itself as an alert, beside the page's.
    await waitFor(() =>
      expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(
        'This would make the text longer than 50,000 characters.',
      ),
    );
    expect(draft.edit).not.toHaveBeenCalled();
  });

  it('inserts the plain text when turndown won’t load', async () => {
    const draft = fakeDraft();

    await renderEditor(draft, { ...STATE, changedElsewhere: false }, chunkGone);
    paste({ 'text/html': LIST_HTML, 'text/plain': 'Experience\nLed a team' });

    await waitFor(() =>
      expect(draft.edit).toHaveBeenCalledWith('Ada LovelaceExperience\nLed a team'),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('DraftEditor: the formatting bar', () => {
  const bar = () => screen.getByRole('toolbar', { name: 'Formatting' });

  it('sits above the editor, its buttons named', async () => {
    await renderEditor(fakeDraft());

    expect(bar().compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Section' }).getAttribute('title')).toBe(
      'Section heading',
    );
    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('title')).toBe(
      'Bold (Ctrl+B)',
    );
    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-keyshortcuts')).toBe(
      'Control+B',
    );
  });

  it('makes the caret’s line a Section, ending with focus in the editor', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);
    field().setSelectionRange(3, 3);
    await userEvent.click(screen.getByRole('button', { name: 'Section' }));

    expect(draft.edit).toHaveBeenCalledWith('## Ada Lovelace');
    expect(document.activeElement).toBe(field());
  });

  it('is disabled while the editor is read-only', async () => {
    const draft = fakeDraft();

    await renderEditor(draft, WRITING);
    await userEvent.click(screen.getByRole('button', { name: 'Bold' }));

    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-disabled')).toBe('true');
    expect(draft.edit).not.toHaveBeenCalled();
  });

  it('is disabled while the draft is locked, the editor still taking typing', async () => {
    const draft = fakeDraft();

    await renderEditor(draft, { ...STATE, locked: new Error('locked') });
    await userEvent.click(screen.getByRole('button', { name: 'Numbered list' }));

    expect(
      screen.getByRole('button', { name: 'Numbered list' }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(draft.edit).not.toHaveBeenCalled();

    await userEvent.type(field(), '!');
    expect(draft.edit).toHaveBeenCalledWith('Ada Lovelace!');
  });

  it('shows ⌘ shortcuts on a Mac, and ⌘B wraps the selection, its default prevented', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');

    const draft = fakeDraft();

    await renderEditor(draft);
    field().focus();
    field().setSelectionRange(4, 12);

    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('title')).toBe('Bold (⌘B)');
    expect(fireEvent.keyDown(field(), { key: 'b', code: 'KeyB', metaKey: true })).toBe(false);
    expect(draft.edit).toHaveBeenCalledWith('Ada **Lovelace**');
  });

  it('italicizes with Ctrl+I elsewhere, and leaves other shortcuts alone', async () => {
    const draft = fakeDraft();

    await renderEditor(draft);
    field().focus();
    field().setSelectionRange(0, 3);

    expect(fireEvent.keyDown(field(), { key: 'i', code: 'KeyI', ctrlKey: true })).toBe(false);
    expect(draft.edit).toHaveBeenCalledWith('*Ada* Lovelace');
    expect(fireEvent.keyDown(field(), { key: 'b', code: 'KeyB', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(field(), { key: 'c', code: 'KeyC', ctrlKey: true })).toBe(true);
  });
});
