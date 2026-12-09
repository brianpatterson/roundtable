// The first paint's look (UX rework step 5): before React runs, the page is painted from the bare
// `:root` tokens, Corporate's. Loaded with a blocking <script src> in index.html's <head> (the CSP
// allows no inline script), this sets `data-theme` and `data-mode` on <html> from the cache first,
// as ThemeProvider and ModeProvider will, so nothing changes when they do.
//
// It can't import the design system, so it holds its own copies of the Theme names, the default,
// and both storage keys; `src/design-system/theme/look.test.tsx` runs it against `THEMES`,
// `DEFAULT_THEME` and the providers' own storage, so the copies can't drift. Plain script, no
// module: a module is deferred, and would run after the first paint.
(() => {
  'use strict';

  // design-system/theme/themes.ts's THEMES and DEFAULT_THEME.
  const THEMES = ['fantasy', 'corporate'];
  const DEFAULT_THEME = 'fantasy';
  // The Modes that set `data-mode`; `system` leaves it off, so the operating system decides.
  const MODES = ['light', 'dark'];

  let theme = DEFAULT_THEME;
  let mode = null;

  try {
    const storage = window.localStorage;
    // ThemeProvider's key. A Theme this build doesn't know is the default, as `toTheme` makes it.
    const cachedTheme = storage.getItem('roundtable.look');
    // ModeProvider's key. Not its legacy `roundtable.theme`: ModeProvider moves that one when React
    // runs, so a Mode still kept there changes at most once, then.
    const cachedMode = storage.getItem('roundtable.mode');

    if (THEMES.includes(cachedTheme)) theme = cachedTheme;

    if (MODES.includes(cachedMode)) mode = cachedMode;
  } catch {
    // Site data blocked, or some private windows: the default Theme, and the system's Mode, as the
    // providers fall back.
    theme = DEFAULT_THEME;
    mode = null;
  }

  const root = document.documentElement;

  root.dataset.theme = theme;

  if (mode !== null) root.dataset.mode = mode;
})();
