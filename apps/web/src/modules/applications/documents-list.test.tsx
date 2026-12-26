import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Application } from '@roundtable/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import {
  useDocumentsCache,
  useDocumentsList,
  usePendingOnOpen,
  useReadPending,
} from './documents-list';

// The Documents list (ADR-0092) through its interface, against the in-memory API: which list the
// page may show for the Application as it is now, what it names, and the pending count a send reads.
const fake = setUpFakeApi();

beforeEach(() => {
  // Time runs on: which list is the newer one is told by when it was read.
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

type Subject = Pick<Application, 'id' | 'status' | 'personaId'>;

/** The list's hooks for `application`, which a test changes with `rerender`. */
function mount(application: Subject) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  return renderHook(
    (subject: Subject) => ({
      read: useDocumentsList(subject),
      cache: useDocumentsCache(subject.id),
      readPending: useReadPending(subject.id),
    }),
    { wrapper, initialProps: application },
  );
}

/** A saved Application made as a Persona whose resume is written. */
const seedSaved = () => {
  const persona = fake.seedPersona({ name: 'Backend' });

  fake.seedDocument(persona.id, 'resume', '# Ada');

  const application = fake.seedApplication({
    status: 'saved',
    appliedAt: null,
    personaId: persona.id,
  });

  return { persona, application };
};

/** The same, tailored: a resume Fork with 2 Suggestions waiting, a cover letter Fork with 1. */
const seedTailored = ({ coverLetterSuggestions = 1 } = {}) => {
  const seeded = seedSaved();
  const { persona, application } = seeded;
  const resume = fake.seedVersion(persona.id, 'resume', '# Ada');
  const coverLetter = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

  fake.seedFork(application.id, 'resume', resume.id, '# Ada, for Acme');
  fake.seedFork(application.id, 'cover-letter', coverLetter.id, 'Dear Acme,');
  fake.seedSuggestion(application.id, 'resume', { passage: 'Ada' });
  fake.seedSuggestion(application.id, 'resume', { passage: 'Acme' });

  for (let i = 0; i < coverLetterSuggestions; i += 1) {
    fake.seedSuggestion(application.id, 'cover-letter', { passage: 'Dear' });
  }

  return seeded;
};

const listReads = () =>
  fake.calls().filter(({ endpoint }) => endpoint === 'applications.listDocuments').length;

/** Lets the clock move on, so the next read is told apart from the last. */
const later = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));

describe('useDocumentsList', () => {
  it('answers loading, then the list with its resume, cover letter and pending count named', async () => {
    const { application } = seedTailored();
    const hook = mount(application);

    expect(hook.result.current.read).toEqual({ state: 'loading' });

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));

    const { read } = hook.result.current;

    if (read.state !== 'ready') throw new Error('Not ready');

    expect(read.data.documents.map((document) => document.kind)).toEqual([
      'resume',
      'cover-letter',
    ]);
    expect(read.data.resume).toMatchObject({ kind: 'resume', source: 'fork' });
    expect(read.data.coverLetter).toMatchObject({ kind: 'cover-letter', source: 'fork' });
    expect(read.data.pending).toBe(3);
  });

  it('names a draft and nothing written as they are, with nothing pending', async () => {
    const { application } = seedSaved();
    const hook = mount(application);

    await waitFor(() =>
      expect(hook.result.current.read).toMatchObject({
        state: 'ready',
        data: {
          resume: { kind: 'resume', source: 'draft' },
          coverLetter: { kind: 'cover-letter', source: 'none' },
          pending: 0,
        },
      }),
    );
  });

  it('answers failed when the list can’t be read', async () => {
    const { application } = seedSaved();

    fake.on('applications.listDocuments', serverError);

    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('failed'));
  });

  it('answers loading for a list that doesn’t fit the status, however long it’s settled', async () => {
    const { persona, application } = seedSaved();
    const sent = fake.seedVersion(persona.id, 'resume', '# Ada');

    // The API has it sent; the caller still has it saved.
    fake.changeApplication(application.id, { status: 'applied', sentResumeId: sent.id });

    const hook = mount(application);

    await waitFor(() => expect(listReads()).toBe(1));
    await later();

    expect(hook.result.current.read).toEqual({ state: 'loading' });
  });

  it('keeps a current list when reading it again fails', async () => {
    const { application } = seedSaved();
    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));
    fake.on('applications.listDocuments', serverError);
    await later();
    await act(() => hook.result.current.cache.refresh());

    expect(listReads()).toBe(2);
    expect(hook.result.current.read.state).toBe('ready');
  });

  it('answers loading after a move to applied until the list is read again, then what was sent', async () => {
    const { persona, application } = seedSaved();
    const sent = fake.seedVersion(persona.id, 'resume', '# Ada');
    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));

    // The list still holds the draft the saved Application would have sent.
    fake.changeApplication(application.id, { status: 'applied', sentResumeId: sent.id });
    hook.rerender({ ...application, status: 'applied' });
    expect(hook.result.current.read).toEqual({ state: 'loading' });

    const release = fake.hold('applications.listDocuments');

    await later();
    act(() => {
      void hook.result.current.cache.refresh();
    });
    expect(hook.result.current.read).toEqual({ state: 'loading' });

    release();
    await waitFor(() =>
      expect(hook.result.current.read).toMatchObject({
        state: 'ready',
        data: { resume: { source: 'version', version: { id: sent.id } } },
      }),
    );
  });

  it('answers loading after a move back to saved until the list is read again', async () => {
    const { persona, application } = seedSaved();
    const sent = fake.seedVersion(persona.id, 'resume', '# Ada');

    fake.changeApplication(application.id, { status: 'applied', sentResumeId: sent.id });

    const hook = mount({ ...application, status: 'applied' });

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));

    // The list still holds the Version it was sent with.
    fake.changeApplication(application.id, { status: 'saved' });
    hook.rerender(application);
    expect(hook.result.current.read).toEqual({ state: 'loading' });

    await later();
    await act(() => hook.result.current.cache.refresh());
    await waitFor(() =>
      expect(hook.result.current.read).toMatchObject({
        state: 'ready',
        data: { resume: { source: 'draft' } },
      }),
    );
  });

  it('answers loading after a change of status even when the old list fits the new one', async () => {
    const { application } = seedTailored();
    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));

    // A Fork fits either status, but its pending count is from before the send.
    hook.rerender({ ...application, status: 'applied' });
    expect(hook.result.current.read).toEqual({ state: 'loading' });
  });

  it('answers loading after a change of Persona until the list is read again', async () => {
    const { application } = seedSaved();
    const other = fake.seedPersona({ name: 'Frontend' });

    fake.seedDocument(other.id, 'cover-letter', 'Dear Acme,');

    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));

    fake.changeApplication(application.id, { personaId: other.id });
    hook.rerender({ ...application, personaId: other.id });
    expect(hook.result.current.read).toEqual({ state: 'loading' });

    await later();
    await act(() => hook.result.current.cache.refresh());
    await waitFor(() =>
      expect(hook.result.current.read).toMatchObject({
        state: 'ready',
        data: { resume: { source: 'none' }, coverLetter: { source: 'draft' } },
      }),
    );
  });

  it('answers failed when reading the list again after a change fails', async () => {
    const { application } = seedSaved();
    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));

    hook.rerender({ ...application, personaId: null });
    fake.on('applications.listDocuments', serverError);
    await later();
    await act(() => hook.result.current.cache.refresh());

    await waitFor(() => expect(hook.result.current.read.state).toBe('failed'));
  });

  it('marks a Fork as having nothing pending in the list it holds, until it’s read again', async () => {
    const { application } = seedTailored();
    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));
    act(() => hook.result.current.cache.clearPending('cover-letter'));

    await waitFor(() =>
      expect(hook.result.current.read).toMatchObject({ state: 'ready', data: { pending: 2 } }),
    );
    expect(listReads()).toBe(1);
  });
});

describe('useReadPending', () => {
  it('answers 3 for 2 on the resume’s Fork and 1 on the cover letter’s, from a fresh read', async () => {
    const { application } = seedTailored({ coverLetterSuggestions: 0 });
    const hook = mount(application);

    await waitFor(() =>
      expect(hook.result.current.read).toMatchObject({ state: 'ready', data: { pending: 2 } }),
    );
    // One more since the list was read: only a fresh read counts it.
    fake.seedSuggestion(application.id, 'cover-letter', { passage: 'Dear' });

    expect(await hook.result.current.readPending()).toBe(3);
    expect(listReads()).toBe(2);
  });

  it('answers null when the read fails', async () => {
    const { application } = seedTailored();
    const hook = mount(application);

    await waitFor(() => expect(hook.result.current.read.state).toBe('ready'));
    fake.on('applications.listDocuments', serverError);

    expect(await hook.result.current.readPending()).toBeNull();
  });
});

describe('usePendingOnOpen', () => {
  /** `usePendingOnOpen` mounted beside the list, as a dialog opens on the page. */
  function mountBoth(application: Subject) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const page = renderHook(() => useDocumentsList(application), { wrapper });
    const open = () => renderHook(() => usePendingOnOpen(application.id), { wrapper });

    return { page, open };
  }

  it('answers the cached count while it reads again, then the fresh one', async () => {
    const { application } = seedTailored();
    const { page, open } = mountBoth(application);

    await waitFor(() => expect(page.result.current.state).toBe('ready'));
    fake.seedSuggestion(application.id, 'resume', { passage: 'more' });

    const release = fake.hold('applications.listDocuments');
    const dialog = open();

    expect(dialog.result.current).toBe(3);

    release();
    await waitFor(() => expect(dialog.result.current).toBe(4));
    expect(listReads()).toBe(2);
  });

  it('answers undefined before any list is known, and null once the read fails', async () => {
    const { application } = seedTailored();

    fake.on('applications.listDocuments', serverError);

    const { open } = mountBoth(application);
    const dialog = open();

    expect(dialog.result.current).toBeUndefined();
    await waitFor(() => expect(dialog.result.current).toBeNull());
  });
});
