import i18next from 'i18next';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { ThemeProvider, toTheme, useTheme, type Theme } from '../../design-system';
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
 * Every part of the Look follows one Theme, so no paint shows one Theme's tokens with another's
 * words or Frame:
 *
 * - The Theme changes only through `useSessionLook`, whose layout effect sets it. An update made
 *   in a layout effect is synchronous: React renders it, runs its effects, and flushes the passive
 *   ones too, before the browser paints.
 * - The tokens (`data-theme`) and the words change in that update's layout effects. Components that
 *   read words subscribe to i18next in a passive effect (react-i18next's `useSyncExternalStore`),
 *   so a Frame mounted in that update finds the new language when it subscribes, and re-renders
 *   in it, still before the paint. A `setTheme` from an event or a passive effect would let the
 *   browser paint before that flush: don't call the design system's `setTheme` anywhere else.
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
 * The signed-in app's Look: the session's Theme's, as the session holds it (`null`, or one this
 * build doesn't have, is the default). It applies that Theme and caches it for the next visit's
 * first paint, on sign-in and whenever the session's Theme changes, in a layout effect, so the
 * first paint after the session changes is already in its tokens and words. Its Frame is the
 * session's from the first render, so a cached Theme that differs never mounts its Frame. Signing
 * out leaves the Theme as it is.
 */
export function useSessionLook(sessionTheme: string | null): CurrentLook {
  const { setTheme } = useTheme();
  const theme = toTheme(sessionTheme);

  useLayoutEffect(() => {
    setTheme(sessionTheme);
  }, [sessionTheme, setTheme]);

  return { theme, ...LOOKS[theme] };
}
