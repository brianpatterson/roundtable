import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Draft, DraftState } from './draft';
import { DraftEditor } from './DraftEditor';

// The editor on its own, over a Draft that records what it's told: DocumentPage's and ForkPage's
// tests cover it over the real Draft and the in-memory API.
const STATE: DraftState = { text: 'Ada Lovelace', status: undefined, changedElsewhere: true };

const fakeDraft = () =>
  ({
    getState: () => STATE,
    subscribe: () => () => {},
    edit: vi.fn<Draft['edit']>(),
    flush: vi.fn<Draft['flush']>(),
    saveNow: vi.fn<Draft['saveNow']>(async () => true),
    hasUnsavedChanges: () => false,
    reload: vi.fn<Draft['reload']>(async () => {}),
    discard: vi.fn<Draft['discard']>(),
  }) satisfies Draft;

const renderEditor = (draft: Draft, readOnly?: boolean) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DraftEditor
        draft={draft}
        state={STATE}
        name="Resume"
        nameInSentence="resume"
        readOnly={readOnly}
      />
    </QueryClientProvider>,
  );

const field = () => screen.getByRole('textbox', { name: 'Resume' });

describe('DraftEditor: readOnly', () => {
  it('takes no typing and turns Reload off, leaving Download PDF on', async () => {
    const draft = fakeDraft();

    renderEditor(draft, true);
    await userEvent.type(field(), '!');

    expect(field()).toHaveProperty('readOnly', true);
    expect(field()).toHaveProperty('value', 'Ada Lovelace');
    expect(draft.edit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Download PDF' })).toHaveProperty('disabled', false);
  });

  it('is editable, with Reload on, by default', async () => {
    const draft = fakeDraft();

    renderEditor(draft);
    await userEvent.type(field(), '!');

    expect(field()).toHaveProperty('readOnly', false);
    expect(draft.edit).toHaveBeenCalledWith('Ada Lovelace!');
    expect(screen.getByRole('button', { name: 'Reload' })).toHaveProperty('disabled', false);
  });
});
