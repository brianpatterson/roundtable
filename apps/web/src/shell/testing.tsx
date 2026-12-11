import { render } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, vi } from 'vitest';

/**
 * Registers the hooks every shell test file that mounts the app needs: before each test it caches
 * Corporate as the Theme, as the fake API's Corporate account leaves it, so the first render is
 * already Corporate's Frame and words; after each test it puts back what the app changes outside
 * React (the URL, the Mode, the Theme and local storage); and after the file it waits for Better
 * Auth's session store to let go of `window`. A test of another Theme seeds the cache itself.
 */
export function resetAppBetweenTests() {
  beforeEach(() => {
    window.localStorage.setItem('roundtable.look', 'corporate');
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
    window.localStorage.clear();
    delete document.documentElement.dataset.mode;
    delete document.documentElement.dataset.theme;
  });

  // Better Auth's session store unsubscribes from `window` a second after the last test unmounts
  // it. Wait for that here, or it runs after jsdom has torn the window down and throws.
  afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));
}

/**
 * The whole app for one shell test file, mounted as main.tsx mounts it: the real `Providers`
 * around `App`, with fresh modules for each test. Returns `renderApp`. Resets the app between
 * tests with `resetAppBetweenTests`.
 */
export function setUpApp() {
  resetAppBetweenTests();

  /**
   * Opens the app at `path`, as typing it in the address bar (or reloading it) would. Returns the
   * query client, so the test can look inside the cache.
   */
  return async (path: string) => {
    // Stryker disable next-line StringLiteral: replaceState's title is ignored by browsers and jsdom
    window.history.replaceState(null, '', path);
    // Better Auth keeps the session in a store created with the client, which outlives a test
    // (it stays subscribed for a second after unmount). Fresh modules give each test a new one.
    vi.resetModules();
    const { App } = await import('./App');
    const { Providers, createQueryClient } = await import('./Providers');
    const designSystem = await import('../design-system');
    const snackbars = designSystem.createSnackbars();
    const queryClient = createQueryClient(snackbars);

    render(
      <Providers snackbars={snackbars} queryClient={queryClient}>
        <App />
      </Providers>,
    );

    return queryClient;
  };
}
