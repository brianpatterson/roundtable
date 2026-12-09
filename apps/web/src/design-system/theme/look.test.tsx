import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
// Read as text, never imported: `public/` is copied into the build as it is, so its test lives
// here rather than beside it, where production would serve it.
import lookScript from '../../../public/look.js?raw';
import { MODES, ModeProvider, useMode, type Mode } from './ModeProvider';
import { ThemeProvider, useTheme } from './ThemeProvider';
import { DEFAULT_THEME, THEMES, type Theme } from './themes';

// `public/look.js` sets the cached Theme and Mode on <html> before the first paint, from its own
// copies of the Theme names, the default and the storage keys. These pin each copy to its source.

/** What the script reads: its storage, or a getter that throws as blocked site data does. */
type FakeWindow = { readonly localStorage: Pick<Storage, 'getItem'> };

const root = document.documentElement;

/** Runs look.js as the page would, against `window`, on this document's <html>. */
const runLook = (window: FakeWindow) => {
  // The script is ours, read from the repository: running its text is the point.
  new Function('window', 'document', lookScript)(window, document);

  return { theme: root.dataset.theme, mode: root.dataset.mode };
};

/** A window whose storage holds `entries`. */
const withStorage = (entries: Record<string, string>): FakeWindow => ({
  localStorage: { getItem: (key) => entries[key] ?? null },
});

afterEach(() => {
  delete root.dataset.theme;
  delete root.dataset.mode;
  window.localStorage.clear();
});

describe('look.js', () => {
  it.each(THEMES)('sets the cached Theme, %s', (theme) => {
    expect(runLook(withStorage({ 'roundtable.look': theme })).theme).toBe(theme);
  });

  it('sets the default Theme, the same as DEFAULT_THEME, when none is cached', () => {
    expect(runLook(withStorage({})).theme).toBe(DEFAULT_THEME);
  });

  it.each(['gothic', 'Corporate', 'dark', ''])(
    'sets the default Theme for a cached %j it doesn’t know',
    (cached) => {
      expect(runLook(withStorage({ 'roundtable.look': cached })).theme).toBe(DEFAULT_THEME);
    },
  );

  it.each(['light', 'dark'])('sets the cached Mode, %s', (mode) => {
    expect(runLook(withStorage({ 'roundtable.mode': mode })).mode).toBe(mode);
  });

  it.each([
    ['none', {}],
    ['system', { 'roundtable.mode': 'system' }],
    ['an unknown Mode', { 'roundtable.mode': 'sepia' }],
    // ModeProvider's legacy key: React moves it, so it isn't read here.
    ['only the legacy key', { 'roundtable.theme': 'dark' }],
  ])('sets no Mode for %s', (_label, entries) => {
    expect(runLook(withStorage(entries)).mode).toBeUndefined();
  });

  it.each([
    [
      'reading the storage',
      {
        get localStorage(): Storage {
          throw new Error('blocked');
        },
      },
    ],
    [
      'reading a key',
      {
        localStorage: {
          getItem: (key: string): string | null => {
            if (key === 'roundtable.look') return 'corporate';

            throw new Error('blocked');
          },
        },
      },
    ],
  ])('sets the default Theme and no Mode when %s throws', (_label, window) => {
    expect(runLook(window)).toEqual({ theme: DEFAULT_THEME, mode: undefined });
  });

  // The storage keys: what the providers write, look.js reads back to the same <html>.
  it.each(THEMES.flatMap((theme) => MODES.map((mode) => [theme, mode] as const)))(
    'paints what ThemeProvider and ModeProvider stored: %s, %s',
    (theme: Theme, mode: Mode) => {
      let set: { theme: (value: string) => void; mode: (value: Mode) => void } | undefined;

      function Setter() {
        const { setTheme } = useTheme();
        const { setMode } = useMode();

        set = { theme: setTheme, mode: setMode };

        return null;
      }

      const view = render(
        <ModeProvider>
          <ThemeProvider>
            <Setter />
          </ThemeProvider>
        </ModeProvider>,
      );

      act(() => {
        set?.theme(theme);
        set?.mode(mode);
      });

      const providers = { theme: root.dataset.theme, mode: root.dataset.mode };

      view.unmount();
      delete root.dataset.theme;
      delete root.dataset.mode;

      expect(runLook(window)).toEqual(providers);
    },
  );
});
