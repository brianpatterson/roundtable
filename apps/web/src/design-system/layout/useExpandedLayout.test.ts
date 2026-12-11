import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useExpandedLayout } from './useExpandedLayout';

/**
 * Stands in for the browser's `matchMedia` until `vi.unstubAllGlobals()` (jsdom has none): one
 * media query list that, like the browser's, tells only the listeners of its `change` event when
 * the window crosses the width. `resize` widens (true) or narrows (false) the window;
 * `listening` is how many listeners the query still has.
 */
const fakeWindow = (wide: boolean) => {
  const query = new EventTarget();
  let matches = wide;
  const listeners = new Set<EventListenerOrEventListenerObject>();

  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return matches;
    },
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change') listeners.add(listener);
      query.addEventListener(type, listener);
    },
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change') listeners.delete(listener);
      query.removeEventListener(type, listener);
    },
  }));

  return {
    resize: (toWide: boolean) =>
      act(() => {
        matches = toWide;
        query.dispatchEvent(new Event('change'));
      }),
    listening: () => listeners.size,
  };
};

describe('useExpandedLayout', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the window as it widens and narrows', () => {
    const browser = fakeWindow(false);
    const { result } = renderHook(() => useExpandedLayout());

    expect(result.current).toBe(false);

    browser.resize(true);
    expect(result.current).toBe(true);

    browser.resize(false);
    expect(result.current).toBe(false);
  });

  it('stops listening to the window once unmounted', () => {
    const browser = fakeWindow(true);
    const { unmount } = renderHook(() => useExpandedLayout());

    expect(browser.listening()).toBe(1);

    unmount();
    expect(browser.listening()).toBe(0);
  });
});
