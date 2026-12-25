import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Fork } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { api } from '../../shared/api';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { documentQueryKey } from './queries';
import { useLatestText, type LatestTextSource } from './useDraft';

// The text that will be sent, through `useLatestText`, against the in-memory API.
const fake = setUpFakeApi();

const FORK_KEY = ['applications', 'test', 'forks', 'resume'] as const;

function setUp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  const mount = (source: LatestTextSource) => renderHook(() => useLatestText(source), { wrapper });

  return { queryClient, mount };
}

/** A saved Application's resume Fork of `text`. */
const seedFork = (text: string) => {
  const persona = fake.seedPersona();
  const version = fake.seedVersion(persona.id, 'resume', 'v1');
  const application = fake.seedApplication({ status: 'saved', personaId: persona.id });
  const fork = fake.seedFork(application.id, 'resume', version.id, text);

  const source: LatestTextSource = {
    of: 'fork',
    applicationId: application.id,
    kind: 'resume',
    queryKey: FORK_KEY,
    read: () => api.getFork(application.id, 'resume'),
  };

  return { fork, source };
};

const focusWindow = () =>
  act(() => {
    fireEvent.focus(window);
  });

describe('useLatestText', () => {
  it('answers loading, then the Fork’s text, which it writes to the Fork’s cache entry', async () => {
    const { queryClient, mount } = setUp();
    const { fork, source } = seedFork('Engineer');
    const hook = mount(source);

    expect(hook.result.current).toEqual({ state: 'loading' });

    await waitFor(() => expect(hook.result.current).toEqual({ state: 'ready', text: 'Engineer' }));
    expect(queryClient.getQueryData(FORK_KEY)).toMatchObject({ id: fork.id, revision: 1 });
  });

  it('answers loading until its own first read, whatever the cache holds', async () => {
    const { queryClient, mount } = setUp();
    const { fork, source } = seedFork('Engineer');

    queryClient.setQueryData(FORK_KEY, { ...fork, text: 'cached' });

    const release = fake.hold('applications.getFork');
    const hook = mount(source);

    expect(hook.result.current).toEqual({ state: 'loading' });

    release();

    await waitFor(() => expect(hook.result.current).toEqual({ state: 'ready', text: 'Engineer' }));
  });

  it('reads a Persona’s draft into the Document’s cache entry', async () => {
    const { queryClient, mount } = setUp();
    const persona = fake.seedPersona();

    fake.seedDocument(persona.id, 'resume', 'Draft text');

    const hook = mount({ of: 'draft', personaId: persona.id, kind: 'resume' });

    await waitFor(() =>
      expect(hook.result.current).toEqual({ state: 'ready', text: 'Draft text' }),
    );
    expect(queryClient.getQueryData(documentQueryKey(persona.id, 'resume'))).toMatchObject({
      text: 'Draft text',
    });
  });

  it('fails when the Fork is gone', async () => {
    const { mount } = setUp();
    const { source } = seedFork('Engineer');

    fake.on('applications.getFork', () => Response.json({ _tag: 'ForkNotFound' }, { status: 404 }));

    const hook = mount(source);

    await waitFor(() => expect(hook.result.current.state).toBe('failed'));
  });

  it('reads again on focus, keeping the last text meanwhile, then answering the new one', async () => {
    const { mount } = setUp();
    const { fork, source } = seedFork('Engineer');
    const hook = mount(source);

    await waitFor(() => expect(hook.result.current).toEqual({ state: 'ready', text: 'Engineer' }));

    fake.seedFork(fork.applicationId, 'resume', fork.versionId, 'Senior engineer');

    const release = fake.hold('applications.getFork');

    focusWindow();

    await waitFor(() => expect(fake.received('applications.getFork')).toHaveLength(2));
    expect(hook.result.current).toEqual({ state: 'ready', text: 'Engineer' });

    release();

    await waitFor(() =>
      expect(hook.result.current).toEqual({ state: 'ready', text: 'Senior engineer' }),
    );
  });

  it('answers failed when a later read fails', async () => {
    const { mount } = setUp();
    const { source } = seedFork('Engineer');
    const hook = mount(source);

    await waitFor(() => expect(hook.result.current.state).toBe('ready'));

    fake.on('applications.getFork', serverError);
    focusWindow();

    await waitFor(() => expect(hook.result.current.state).toBe('failed'));
  });

  it('drops an answer older than the revision the cache holds, for the text held', async () => {
    const { queryClient, mount } = setUp();
    const { fork, source } = seedFork('Engineer');
    const hook = mount(source);

    await waitFor(() => expect(hook.result.current.state).toBe('ready'));

    // A write landed meanwhile (an Accept), then a read answers from before it.
    const held: Fork = { ...fork, text: 'Senior engineer', revision: 5 };

    queryClient.setQueryData(FORK_KEY, held);
    fake.on('applications.getFork', () => Response.json({ ...fork, text: 'Old', revision: 4 }));
    focusWindow();

    await waitFor(() =>
      expect(hook.result.current).toEqual({ state: 'ready', text: 'Senior engineer' }),
    );
    expect(queryClient.getQueryData(FORK_KEY)).toMatchObject({
      revision: 5,
      text: 'Senior engineer',
    });
  });

  it('takes a new Fork’s answer over a later revision of a discarded one the cache holds', async () => {
    const { queryClient, mount } = setUp();
    const { fork, source } = seedFork('Engineer');

    // The cache holds a Fork from before a discard; the one tailored since starts at revision 1.
    queryClient.setQueryData(FORK_KEY, { ...fork, id: 'discarded', text: 'Old', revision: 5 });

    const hook = mount(source);

    await waitFor(() => expect(hook.result.current).toEqual({ state: 'ready', text: 'Engineer' }));
    expect(queryClient.getQueryData(FORK_KEY)).toMatchObject({ id: fork.id, revision: 1 });
  });
});
