import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { setUpFakeApi } from '../../shared/testing/fake-api';

const fake = setUpFakeApi();

// Better Auth's session store unsubscribes from `window` a second after the last test unmounts
// it. Wait for that here, or it runs after jsdom has torn the window down and throws.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));

/**
 * The hook in a cache of its own, the way a menu of the shell calls it. Better Auth's client
 * captures `fetch` when it's created, so it's imported fresh, once the fake API is in place.
 */
const renderSetTheme = async () => {
  vi.resetModules();
  const { useSetTheme } = await import('./set-theme');
  const queryClient = new QueryClient();

  const wrapper = ({ children }: { readonly children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);

  return renderHook(() => useSetTheme(), { wrapper });
};

describe('useSetTheme', () => {
  it('fails with an error naming the Theme when the session read back doesn’t hold it', async () => {
    // The server answers as if it stored the Theme, but the session still holds the old one.
    fake.on('me.setTheme', () => Response.json({ theme: 'fantasy' }));
    const { result } = await renderSetTheme();
    const failures: Error[] = [];

    act(() => {
      result.current.setTheme('fantasy', { onError: (error) => failures.push(error) });
    });

    await waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]).toMatchObject({
      name: 'ThemeNotInSession',
      message: "The session read back doesn't hold the Theme fantasy",
    });
  });
});
