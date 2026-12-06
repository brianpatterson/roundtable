import { render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterAll, afterEach, vi } from 'vitest';
import type { RoutesProps } from './router';

type DesignSystem = typeof import('../design-system');

interface AppOptions {
  readonly routes?: (designSystem: DesignSystem) => ComponentType<RoutesProps>;
}

/**
 * The whole app for one shell test file, mounted as main.tsx mounts it: the real `Providers`
 * around `App`, with fresh modules for each test. Returns `renderApp`. After each test it puts back
 * what the app changes outside React: the URL, the Mode, the Theme and local storage.
 */
export function setUpApp() {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    window.localStorage.clear();
    delete document.documentElement.dataset.mode;
    delete document.documentElement.dataset.theme;
  });

  // Better Auth's session store unsubscribes from `window` a second after the last test unmounts
  // it. Wait for that here, or it runs after jsdom has torn the window down and throws.
  afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));

  /**
   * Opens the app at `path`, as typing it in the address bar (or reloading it) would. Returns the
   * query client, so the test can look inside the cache. `routes`, given this render's fresh design
   * system (a component from the test's own import wouldn't share its contexts), builds stand-in
   * pages for the Frame in place of the router's.
   */
  return async (path: string, { routes }: AppOptions = {}) => {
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
        <App routes={routes?.(designSystem)} />
      </Providers>,
    );

    return queryClient;
  };
}
