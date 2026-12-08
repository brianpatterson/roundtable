// Sentry keeps one client per process: an app capturing errorEvents takes every event, so the
// test helpers allow one such app open at a time and say so when a second one starts.
import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { setupTestApp } from './helpers.js';

describe('apps capturing errorEvents', () => {
  it('refuses a second one while the first is open, and allows it once that one closes', async () => {
    const first = setupTestApp({ errorEvents: [] });

    try {
      expect(() => setupTestApp({ errorEvents: [] })).toThrow(/still open/);
    } finally {
      await first.close();
    }

    const second = setupTestApp({ errorEvents: [] });

    await second.close();
  });

  it('lets apps without errorEvents open alongside one', async () => {
    const events: ErrorEvent[] = [];
    const capturing = setupTestApp({ errorEvents: events });
    const plain = setupTestApp();

    await plain.close();
    await capturing.close();
  });
});
