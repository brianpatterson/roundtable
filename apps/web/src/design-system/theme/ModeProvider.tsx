import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

export const MODES = ['system', 'light', 'dark'] as const;

export type Mode = (typeof MODES)[number];

const STORAGE_KEY = 'roundtable.mode';

/** Where the Mode was kept before Themes had a name of their own (ADR-0099). */
const LEGACY_KEY = 'roundtable.theme';

const isMode = (value: string | null): value is Mode => MODES.some((mode) => mode === value);

/**
 * Reads the stored Mode, moving it from the legacy key first. Idempotent, so StrictMode's second
 * call finds the move done. Storage can be missing or throw (private windows, blocked site data):
 * then the system decides.
 */
function readMode(): Mode {
  try {
    const storage = window.localStorage;
    const legacy = storage.getItem(LEGACY_KEY);
    const stored = storage.getItem(STORAGE_KEY);

    if (legacy === null) return isMode(stored) ? stored : 'system';

    const moved = stored === null && isMode(legacy) ? legacy : null;

    if (moved) storage.setItem(STORAGE_KEY, moved);

    storage.removeItem(LEGACY_KEY);

    const mode = moved ?? stored;

    return isMode(mode) ? mode : 'system';
  } catch {
    return 'system';
  }
}

function writeMode(mode: Mode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Not remembered across visits, but the Mode still applies for this one.
  }
}

interface ModeContextValue {
  readonly mode: Mode;
  readonly setMode: (mode: Mode) => void;
}

const ModeContext = createContext<ModeContextValue | null>(null);

/**
 * Applies the Mode: `data-mode` on <html> selects the tokens' color scheme. "system" removes the
 * attribute, so the operating system's light or dark setting decides.
 */
export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState(readMode);

  useLayoutEffect(() => {
    const root = document.documentElement;

    if (mode === 'system') delete root.dataset.mode;
    else root.dataset.mode = mode;
  }, [mode]);

  function setMode(next: Mode) {
    setModeState(next);
    writeMode(next);
  }

  return <ModeContext.Provider value={{ mode, setMode }}>{children}</ModeContext.Provider>;
}

export function useMode(): ModeContextValue {
  const mode = useContext(ModeContext);

  if (!mode) throw new Error('useMode must be used inside a ModeProvider');

  return mode;
}
