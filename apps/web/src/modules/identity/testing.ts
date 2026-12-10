import type { Account, SessionSource, SessionState } from './session';

// Stand-ins for identity's own tests: a session source the test drives, in place of Better Auth's.

// Stryker disable ObjectLiteral,StringLiteral: identity's tests read only an account's theme, and an unset one holds no Theme just as null does
export const ada: Account = {
  sessionId: 'session-1',
  name: 'Ada',
  email: 'ada@example.com',
  theme: null,
};

// Stryker restore ObjectLiteral,StringLiteral
export const signedIn: SessionState = {
  account: ada,
  // Stryker disable next-line BooleanLiteral: no test of a fake source reads pending: refetchUntil ignores it and useSetTheme never reads it
  pending: false,
  // Stryker disable next-line BooleanLiteral: a fake source is only read through refetchUntil, whose refetch marks a read running first either way
  reading: false,
  failed: false,
};

/**
 * A session source the test drives: each `refetch()` marks a read running and resolves only when
 * the test calls the function it pushed to `reads`, the way Better Auth's resolves for a read that
 * landed or was cancelled. `land` writes what a read answered and ends the reading.
 */
export function fakeSource(initial: SessionState = signedIn) {
  let state = initial;
  const listeners = new Set<() => void>();
  const reads: (() => void)[] = [];

  const set = (next: Partial<SessionState>) => {
    state = { ...state, ...next };

    for (const listener of [...listeners]) listener();
  };

  const source: SessionSource = {
    current: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    refetch: () => {
      set({ reading: true });

      return new Promise<void>((resolve) => reads.push(resolve));
    },
  };

  return {
    source,
    reads,
    listeners,
    /** The running read answers: the session is now `next`, and no read is running. */
    land: (next: Partial<SessionState>) => set({ ...next, reading: false }),
  };
}

/** Lets every promise that can settle now do so. */
export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
