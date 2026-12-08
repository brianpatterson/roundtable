import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import { DEFAULT_THEME, isAvailableTheme, toTheme, type Theme } from './themes';
import '../tokens/fonts.css';
import '../tokens/tokens.css';
import '../tokens/base.css';

/** The last Theme the account had, so the next visit paints in it before the session loads. */
const STORAGE_KEY = 'roundtable.look';

/**
 * The cached Theme, or the default when there is none, this build doesn't have it, or storage
 * can't be read. Exported for the shell, which picks the first render's words with it (ADR-0100).
 */
export function readTheme(): Theme {
  try {
    return toTheme(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/**
 * Caches a Theme the account chose, or forgets it when it chose none (or one this build doesn't
 * have), so a later change of the default reaches everyone who never chose (ADR-0099).
 */
function cacheTheme(value: string | null | undefined) {
  try {
    if (isAvailableTheme(value)) window.localStorage.setItem(STORAGE_KEY, value);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Not cached across visits, but the Theme still applies for this one.
  }
}

interface ThemeContextValue {
  readonly theme: Theme;
  readonly setTheme: (value: string | null | undefined) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Applies the Theme: `data-theme` on <html>, always set. Corporate's tokens are the bare `:root`
 * base (ADR-0110); another Theme overrides them under `:root[data-theme='…']`.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState(readTheme);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const setTheme = useCallback((value: string | null | undefined) => {
    setThemeState(toTheme(value));
    cacheTheme(value);
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const theme = useContext(ThemeContext);

  if (!theme) throw new Error('useTheme must be used inside a ThemeProvider');

  return theme;
}
