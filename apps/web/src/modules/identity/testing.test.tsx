import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { AuthGate } from './AuthGate';
import { createSession, SessionContext, useSessionState } from './session';
import { fakeSource } from './testing';

// The fixture identity's tests start from: by default, a fake source holds Ada signed in, with
// no read running and nothing left to load, the way the app sees a session that has settled.

/** Identity's session over the default fake source. */
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <SessionContext.Provider value={createSession(fakeSource().source)}>
      {children}
    </SessionContext.Provider>
  </QueryClientProvider>
);

describe('fakeSource', () => {
  it('starts as a settled session with Ada signed in', () => {
    const { result } = renderHook(() => useSessionState(), { wrapper });

    expect(result.current).toEqual({
      account: { sessionId: 'session-1', name: 'Ada', email: 'ada@example.com', theme: null },
      pending: false,
      reading: false,
      failed: false,
    });
  });

  it('lets AuthGate show the signed-in view, with Ada’s name and email', () => {
    render(
      <AuthGate>
        {({ userName, userEmail }) => (
          <>
            <p>Signed in as {userName}</p>
            <p>Email {userEmail}</p>
          </>
        )}
      </AuthGate>,
      { wrapper },
    );

    expect(screen.getByText('Signed in as Ada')).toBeDefined();
    expect(screen.getByText('Email ada@example.com')).toBeDefined();
    expect(screen.queryByText('Loading…')).toBeNull();
  });
});
