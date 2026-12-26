import { afterAll, beforeEach, vi } from 'vitest';

/**
 * For a test file that renders inside identity's `AuthGate` (a page that downloads a Document names
 * the file with the account's name): loads what `load` imports again before each test, from fresh
 * modules, and answers it. Better Auth's client reads the session as it loads, through the `fetch`
 * there is then, and keeps its store across tests, so the page, `AuthGate` and every provider whose
 * context they read (the design system's) come from `load`, after the in-memory API is in place:
 * call it after `setUpFakeApi()`. After the file, it waits for the session store to let go of
 * `window` (a second after the last test unmounts it), or it would run after jsdom is gone.
 */
export function freshModules<T>(load: () => Promise<T>): () => T {
  let loaded: { readonly modules: T } | undefined;

  beforeEach(async () => {
    vi.resetModules();
    loaded = { modules: await load() };
  });

  afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));

  return () => {
    if (!loaded) throw new Error('freshModules: read inside a test, after its beforeEach');

    return loaded.modules;
  };
}
