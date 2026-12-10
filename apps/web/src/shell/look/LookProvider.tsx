import i18next from 'i18next';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { ThemeProvider, useTheme, type Theme } from '../../design-system';
import { LOOKS, type Look } from './looks';

/** The Look on screen, and the Theme it is. */
export interface CurrentLook extends Look {
  readonly theme: Theme;
}

/**
 * Shows one Theme's Look at a time (ADR-0112): its tokens, through the design system's
 * `ThemeProvider` (`data-theme`, and the cache the next visit's first paint reads), and its words,
 * which change in the same paint. Callers read the Frame to render from `useLook()`. Until a
 * session gives its Theme (`useSessionLook`), that is the cached Theme, or the default.
 *
 * Every part of the Look follows the one Theme the `ThemeProvider` holds, so no paint shows one
 * Theme's tokens with another's words or Frame:
 *
 * - The tokens and the Frame change in the commit that changes the Theme.
 * - The words change in a layout effect of that commit, before the browser paints. The components
 *   that read them subscribe through react-i18next's `useSyncExternalStore`, so the language change
 *   re-renders them synchronously, the new Frame's included.
 * - The first render waits for the words: until i18next is in the Theme's language, nothing below
 *   renders, and the layout effect that switches it renders the children before the first paint.
 *   So `shell/i18n.ts` needn't know the Theme, and no child paints in the wrong words first.
 */
export function LookProvider({ children }: { readonly children: ReactNode }) {
  return (
    <ThemeProvider>
      <InTheLooksLanguage>{children}</InTheLooksLanguage>
    </ThemeProvider>
  );
}

function InTheLooksLanguage({ children }: { readonly children: ReactNode }) {
  const { language } = useLook();
  const [ready, setReady] = useState(() => i18next.language === language);

  useLayoutEffect(() => {
    if (i18next.language === language) return;

    // The catalogs are bundled, so i18next has switched, and calls back, before this returns.
    void i18next.changeLanguage(language, () => setReady(true));
  }, [language]);

  return ready ? children : null;
}

/** The Look on screen: the Frames to render for the Theme there is now. */
export function useLook(): CurrentLook {
  const { theme } = useTheme();

  return { theme, ...LOOKS[theme] };
}

/**
 * The signed-in app's Look: applies the session's Theme, as the session holds it (`null`, or one
 * this build doesn't have, is the default), and caches it for the next visit's first paint. It
 * applies on sign-in and whenever the session's Theme changes, in a layout effect, so the first
 * paint after the session changes is already in its Theme. Signing out leaves the Theme as it is.
 */
export function useSessionLook(sessionTheme: string | null): CurrentLook {
  const { setTheme } = useTheme();

  useLayoutEffect(() => {
    setTheme(sessionTheme);
  }, [sessionTheme, setTheme]);

  return useLook();
}
