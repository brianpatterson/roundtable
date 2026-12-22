import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Document } from '@roundtable/contract';
import { describe, expect, it, vi } from 'vitest';
import type { Draft, DraftState } from './draft';
import { DraftEditor } from './DraftEditor';

// The editor on its own, over a Draft that records what it's told: DocumentPage's and ForkPage's
// tests cover it over the real Draft and the in-memory API.
const STATE: DraftState = { text: 'Ada Lovelace', status: undefined, changedElsewhere: true };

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

const renderEditor = (draft: DocumentDraft, state: DraftState = STATE) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DraftEditor draft={draft} state={state} name="Resume" nameInSentence="resume" />
    </QueryClientProvider>,
  );

const field = () => screen.getByRole('textbox', { name: 'Resume' });

describe('DraftEditor: while the Draft is writing', () => {
  it('takes no typing and turns Reload off, leaving Download PDF on', async () => {
    const draft = fakeDraft();

    renderEditor(draft, { ...STATE, writing: true });
    await userEvent.type(field(), '!');

    expect(field()).toHaveProperty('readOnly', true);
    expect(field()).toHaveProperty('value', 'Ada Lovelace');
    expect(draft.edit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Download PDF' })).toHaveProperty('disabled', false);
  });

  it('is editable, with Reload on, otherwise', async () => {
    const draft = fakeDraft();

    renderEditor(draft);
    await userEvent.type(field(), '!');

    expect(field()).toHaveProperty('readOnly', false);
    expect(draft.edit).toHaveBeenCalledWith('Ada Lovelace!');
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveProperty('disabled', false);
  });
});
