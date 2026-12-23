import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import {
  prefetchPreferences,
  useAccountName,
  usePreferences,
  useSetPaperSize,
} from './preferences';
import { createSession, SessionContext, type SessionState } from './session';
import { fakeSource, signedIn } from './testing';

// The account's preferences through identity's hooks, against the in-memory API.
const fake = setUpFakeApi();

/** Holds `endpoint` until the test lets it answer. */
const hold = (endpoint: 'me.getPreferences' | 'me.updatePreferences') => {
  let answer: () => void = () => {};

  const answered = new Promise<undefined>((resolve) => {
    answer = () => resolve(undefined);
  });

  fake.on(endpoint, () => answered);

  return () => answer();
};

/** The hooks over one query client, shared between mounts, and a session the test sets. */
function setUp(session: SessionState = signedIn) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  const source = fakeSource(session).source;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <SessionContext.Provider value={createSession(source)}>{children}</SessionContext.Provider>
    </QueryClientProvider>
  );

  const mount = () =>
    renderHook(() => ({ ...usePreferences(), ...useSetPaperSize() }), { wrapper });

  /** The preferences query's data, as the cache holds it. */
  const cached = () => queryClient.getQueryData(['identity', 'preferences']);

  return { queryClient, wrapper, mount, cached };
}

describe('usePreferences', () => {
  it('assumes nothing while the read is pending, then answers the stored Paper size', async () => {
    fake.seedPaperSize('a4');
    const release = hold('me.getPreferences');
    const { mount } = setUp();
    const hook = mount();

    expect(hook.result.current).toMatchObject({ paperSize: undefined, error: null });

    release();

    await waitFor(() => expect(hook.result.current.paperSize).toBe('a4'));
    expect(hook.result.current.error).toBeNull();
  });

  it('answers Letter with the error when the read fails', async () => {
    fake.on('me.getPreferences', serverError);
    const { mount } = setUp();
    const hook = mount();

    await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    expect(hook.result.current.paperSize).toBe('letter');
  });

  it('answers a failed read’s Letter and error to what mounts later, without reading again', async () => {
    fake.on('me.getPreferences', serverError);
    const { mount } = setUp();
    const first = mount();

    await waitFor(() => expect(first.result.current.error).not.toBeNull());

    const later = mount();

    expect(later.result.current.paperSize).toBe('letter');
    expect(later.result.current.error).not.toBeNull();
    expect(fake.received('me.getPreferences')).toHaveLength(1);
  });

  it('answers straight away what a prefetch already read', async () => {
    fake.seedPaperSize('a4');
    const { queryClient, mount } = setUp();

    await prefetchPreferences(queryClient);
    const hook = mount();

    expect(hook.result.current.paperSize).toBe('a4');
  });
});

describe('useSetPaperSize', () => {
  it('stays pending, across a menu closed and opened again, and holds the answer only once stored', async () => {
    const { queryClient, mount, cached } = setUp();
    const menu = mount();

    await waitFor(() => expect(menu.result.current.paperSize).toBe('letter'));

    const release = hold('me.updatePreferences');

    act(() => menu.result.current.setPaperSize('a4'));
    await waitFor(() => expect(menu.result.current.pending).toBe('a4'));
    // Not optimistic: the query still holds what the server last said.
    expect(cached()).toEqual({ paperSize: 'letter' });

    menu.unmount();
    const again = mount();

    expect(again.result.current.pending).toBe('a4');
    expect(again.result.current.paperSize).toBe('letter');
    // Its own read of the preferences (stale, so read again on mount) lands before the PATCH does.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    const reads = fake.received('me.getPreferences').length;

    release();

    await waitFor(() => expect(again.result.current.pending).toBeNull());
    expect(again.result.current.paperSize).toBe('a4');
    expect(cached()).toEqual({ paperSize: 'a4' });
    expect(fake.received('me.updatePreferences')).toEqual([{ paperSize: 'a4' }]);
    // The answer went into the query: nothing was read again.
    expect(fake.received('me.getPreferences')).toHaveLength(reads);
  });

  it('keeps the size there was when the change fails, and asks for the snackbar', async () => {
    fake.on('me.updatePreferences', serverError);
    const { queryClient, mount, cached } = setUp();
    const menu = mount();

    await waitFor(() => expect(menu.result.current.paperSize).toBe('letter'));
    act(() => menu.result.current.setPaperSize('a4'));

    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    const [mutation] = queryClient.getMutationCache().getAll();

    expect(mutation?.state.status).toBe('error');
    expect(mutation?.meta).toEqual({ errorSnackbar: true });
    expect(menu.result.current.pending).toBeNull();
    expect(menu.result.current.paperSize).toBe('letter');
    expect(cached()).toEqual({ paperSize: 'letter' });
  });
});

describe('useAccountName', () => {
  it('answers the signed-in account’s name', () => {
    const { wrapper } = setUp();
    const hook = renderHook(() => useAccountName(), { wrapper });

    expect(hook.result.current).toBe('Ada');
  });

  it('throws, rather than answer "", where no one is signed in', () => {
    const { wrapper } = setUp({ ...signedIn, account: null });

    expect(() => renderHook(() => useAccountName(), { wrapper })).toThrow(
      'useAccountName needs a signed-in account',
    );
  });
});
