import { describe, expect, it } from 'vitest';
import { resetAppBetweenTests } from './testing';

// The hooks `resetAppBetweenTests` registers, seen from the tests that run after them. Vitest runs
// a describe block's `afterAll` once its own tests are done, before the next test outside it, so
// the last test here sees what the file's end would.
let lastTestEndedAt = 0;

describe('resetAppBetweenTests', () => {
  resetAppBetweenTests();

  it('caches Corporate as the Theme before each test', () => {
    expect(window.localStorage.getItem('roundtable.look')).toBe('corporate');
  });

  it('leaves a URL, the Mode, the Theme and local storage behind', () => {
    window.history.replaceState(null, '', '/applications?status=applied');
    window.localStorage.setItem('roundtable.mode', 'dark');
    document.documentElement.dataset.mode = 'dark';
    document.documentElement.dataset.theme = 'fantasy';
    expect(window.location.pathname).toBe('/applications');
  });

  it('puts them back after each test', () => {
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(window.localStorage.getItem('roundtable.mode')).toBeNull();
    expect(document.documentElement.dataset.mode).toBeUndefined();
    expect(document.documentElement.dataset.theme).toBeUndefined();
    lastTestEndedAt = Date.now();
  });
});

it('waits a second after the last test, for Better Auth to let go of the window', () => {
  expect(Date.now() - lastTestEndedAt).toBeGreaterThanOrEqual(1000);
});
