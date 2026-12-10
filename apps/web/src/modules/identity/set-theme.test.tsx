import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createSession, SessionContext } from './session';
import { useSetTheme } from './set-theme';
import { ada, fakeSource } from './testing';

// The Theme choice through identity's hook: the PUT goes to the in-memory API, and the session it
// reads back is a fake source the test drives, so each way the session can settle is one test.
const fake = setUpFakeApi();

/** Holds `PUT /api/me/theme` until the test lets it answer. */
const holdSetTheme = () => {
  let answer: () => void = () => {};

  const answered = new Promise<undefined>((resolve) => {
    answer = () => resolve(undefined);
  });

  fake.on('me.setTheme', () => answered);

  return () => answer();
};

/** `useSetTheme` over a fake session, with the query client it shares between mounts. */
function setUp() {
  const session = fakeSource();
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <SessionContext.Provider value={createSession(session.source)}>
        {children}
      </SessionContext.Provider>
    </QueryClientProvider>
  );

  const mount = () => renderHook(() => useSetTheme(), { wrapper });

  /** The change's outcome, once it's over. */
  const outcome = async () => {
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    return queryClient.getMutationCache().getAll()[0]?.state.status;
  };

  return { session, mount, outcome };
}

describe('useSetTheme', () => {
  it('stays pending, across a menu closed and opened again, until the session holds the Theme', async () => {
    const release = holdSetTheme();
    const { session, mount, outcome } = setUp();
    const menu = mount();

    act(() => menu.result.current.setTheme('fantasy'));
    await waitFor(() => expect(menu.result.current.pending).toBe('fantasy'));

    // The menu closes: its items unmount. Opened again, new ones see the change still running.
    menu.unmount();
    const again = mount();

    expect(again.result.current.pending).toBe('fantasy');

    release();
    await waitFor(() => expect(session.reads).toHaveLength(1));
    expect(fake.received('me.setTheme')).toEqual([{ theme: 'fantasy' }]);
    // Stored, but the session isn't read back yet: still pending.
    expect(again.result.current.pending).toBe('fantasy');

    act(() => {
      session.land({ account: { ...ada, theme: 'fantasy' } });
      session.reads[0]?.();
    });

    expect(await outcome()).toBe('success');
    expect(again.result.current.pending).toBeNull();
  });

  it('fails when the session read back doesn’t hold the Theme', async () => {
    const { session, mount, outcome } = setUp();
    const menu = mount();

    act(() => menu.result.current.setTheme('fantasy'));
    await waitFor(() => expect(session.reads).toHaveLength(1));
    act(() => {
      session.land({ failed: true });
      session.reads[0]?.();
    });

    expect(await outcome()).toBe('error');
    expect(menu.result.current.pending).toBeNull();
  });

  it('succeeds when the session ended meanwhile: AuthGate shows sign-in, there is nothing to report', async () => {
    const { session, mount, outcome } = setUp();
    const menu = mount();

    act(() => menu.result.current.setTheme('fantasy'));
    await waitFor(() => expect(session.reads).toHaveLength(1));
    act(() => {
      session.land({ account: null });
      session.reads[0]?.();
    });

    expect(await outcome()).toBe('success');
  });

  it('fails, without reading the session, when the server refuses the Theme', async () => {
    fake.on('me.setTheme', serverError);
    const { session, mount, outcome } = setUp();
    const menu = mount();

    act(() => menu.result.current.setTheme('fantasy'));

    expect(await outcome()).toBe('error');
    expect(session.reads).toHaveLength(0);
  });
});
