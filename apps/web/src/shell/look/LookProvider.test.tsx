import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { useEffect, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEMES, useTheme, type Theme } from '../../design-system';
import { CorporateFrame } from '../frames/CorporateFrame';
import { CorporateSignedOutFrame } from '../frames/CorporateSignedOutFrame';
import { FantasyFrame } from '../frames/FantasyFrame';
import { FantasySignedOutFrame } from '../frames/FantasySignedOutFrame';
import { FANTASY_LANGUAGE } from '../i18n';
import { LookProvider, useLook, useSessionLook, type CurrentLook } from './LookProvider';
import { LOOKS } from './looks';

declare global {
  // React's switch for its act() warnings, which Testing Library turns on.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The Look without the app around it: no sign-in, no router. A probe shows what a Frame would
// (which Theme's Frame it was told to render, and a word Fantasy renames), so a test can compare
// that with the tokens on <html> at every point the browser could paint.

const CACHE = 'roundtable.look';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
});

/** Which Theme's Frames `look` says to render; `null` if they aren't one Theme's pair. */
const framesOf = (look: CurrentLook): Theme | null => {
  const pairs: Record<Theme, readonly [ComponentType<never>, ComponentType<never>]> = {
    fantasy: [FantasyFrame, FantasySignedOutFrame],
    corporate: [CorporateFrame, CorporateSignedOutFrame],
  };

  return (
    THEMES.find(
      (theme) => pairs[theme][0] === look.Frame && pairs[theme][1] === look.SignedOutFrame,
    ) ?? null
  );
};

/** The word for the Applications page in each Theme's language. */
const APPLICATIONS: Record<Theme, string> = { fantasy: 'Quests', corporate: 'Applications' };

interface Shown {
  readonly frames: Theme | null;
  readonly words: string;
}

/** What a Frame would show: which Theme's Frames, and in which words. Records every render. */
function Probe({ look, renders }: { readonly look: CurrentLook; readonly renders?: Shown[] }) {
  const { t } = useTranslation('shell');
  const shown = { frames: framesOf(look), words: t('nav.applications') };

  renders?.push(shown);

  return (
    <p data-testid="probe" data-frames={shown.frames ?? ''}>
      {shown.words}
    </p>
  );
}

function SignedOut({ renders }: { readonly renders?: Shown[] }) {
  return <Probe look={useLook()} renders={renders} />;
}

function SignedIn({ session }: { readonly session: string | null }) {
  return <Probe look={useSessionLook(session)} />;
}

interface Painted {
  readonly tokens: string | undefined;
  readonly frames: string | undefined;
  readonly words: string | null | undefined;
  readonly session: string | undefined;
}

/**
 * Records what the browser would paint: the document at the end of each task that changed it,
 * which is when a MutationObserver hears of the change. Stop it before reading `painted`.
 */
const watchPaints = () => {
  const painted: Painted[] = [];

  const observer = new MutationObserver(() => {
    const probe = document.querySelector<HTMLElement>('[data-testid="probe"]');

    painted.push({
      tokens: document.documentElement.dataset.theme,
      frames: probe?.dataset.frames,
      words: probe?.textContent,
      session: probe?.closest<HTMLElement>('[data-session]')?.dataset.session,
    });
  });

  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });

  return { painted, stop: () => observer.disconnect() };
};

/** Records every write of `data-theme` on <html>; call the result to stop and read them. */
const watchThemeWrites = () => {
  const observer = new MutationObserver(() => {});

  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });

  return () => {
    const records = observer.takeRecords();

    observer.disconnect();

    return records.map((record) =>
      document.documentElement.getAttribute(record.attributeName ?? ''),
    );
  };
};

/** Every paint shows one Theme: its tokens, its Frames and its words. */
const expectOneThemePerPaint = (painted: readonly Painted[]) => {
  const mixed = painted.filter(
    (paint) =>
      paint.frames !== undefined &&
      !THEMES.some(
        (theme) =>
          paint.tokens === theme && paint.frames === theme && paint.words === APPLICATIONS[theme],
      ),
  );

  expect(mixed).toEqual([]);
};

/**
 * Runs `change` outside `act`, which would run every effect before anything could look: React
 * renders it on its own, as it does a session's answer. Waits until `settled` holds.
 */
const outsideAct = async (change: () => void, settled: () => void) => {
  const actEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;

  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  try {
    change();
    await waitFor(settled);
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  }
};

describe('each Theme’s Look', () => {
  it.each(THEMES)('pairs %s with its own Frames', (theme) => {
    expect(framesOf({ theme, ...LOOKS[theme] })).toBe(theme);
  });

  it('puts Fantasy’s words in its language variant, and Corporate’s in English', () => {
    expect(LOOKS.fantasy.language).toBe(FANTASY_LANGUAGE);
    expect(LOOKS.corporate.language).toBe('en');
  });

  it('gives each Theme its own icon in the account menu', () => {
    expect(new Set(THEMES.map((theme) => LOOKS[theme].icon)).size).toBe(THEMES.length);
  });
});

describe('the first render', () => {
  it.each([
    ['fantasy', 'fantasy'],
    ['corporate', 'corporate'],
    // No cached Theme, or one this build doesn't have: the default, Fantasy.
    [null, 'fantasy'],
    ['gothic', 'fantasy'],
  ] as const)(
    'is in the cached %j’s Look, words included, from the first render on',
    (cached, theme) => {
      if (cached !== null) window.localStorage.setItem(CACHE, cached);

      const writes = watchThemeWrites();
      const renders: Shown[] = [];

      render(
        <LookProvider>
          <SignedOut renders={renders} />
        </LookProvider>,
      );

      // i18next starts in English (`shell/i18n.ts`): even so, nothing renders in it first.
      expect(renders.length).toBeGreaterThan(0);
      expect(renders).toEqual(renders.map(() => ({ frames: theme, words: APPLICATIONS[theme] })));
      expect(i18next.language).toBe(LOOKS[theme].language);
      expect(writes()).toEqual([theme]);
    },
  );

  it('is in the default Theme’s Look when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    const renders: Shown[] = [];

    render(
      <LookProvider>
        <SignedOut renders={renders} />
      </LookProvider>,
    );

    expect(renders[0]).toEqual({ frames: 'fantasy', words: 'Quests' });
    expect(document.documentElement.dataset.theme).toBe('fantasy');
  });
});

describe('the session’s Theme', () => {
  /** Signed in with a session whose Theme the test can change, as a refetch would. */
  const renderSignedIn = (initial: string | null) => {
    let setSession: (theme: string | null) => void = () => {};

    function Session() {
      const [session, set] = useState(initial);

      useEffect(() => {
        setSession = set;
      }, []);

      return (
        <div data-session={String(session)}>
          <SignedIn session={session} />
        </div>
      );
    }

    render(
      <LookProvider>
        <Session />
      </LookProvider>,
    );

    return (theme: string | null) => setSession(theme);
  };

  it.each(THEMES)('applies and caches %s when the session has it', (theme) => {
    window.localStorage.setItem(CACHE, theme === 'fantasy' ? 'corporate' : 'fantasy');
    renderSignedIn(theme);

    expect(document.documentElement.dataset.theme).toBe(theme);
    expect(window.localStorage.getItem(CACHE)).toBe(theme);
    expect(screen.getByTestId('probe').dataset.frames).toBe(theme);
    expect(screen.getByTestId('probe').textContent).toBe(APPLICATIONS[theme]);
  });

  it.each([null, 'gothic'])(
    'forgets the cached Theme, and shows the default, when the session has %j',
    (theme) => {
      window.localStorage.setItem(CACHE, 'corporate');
      renderSignedIn(theme);

      expect(window.localStorage.getItem(CACHE)).toBeNull();
      expect(document.documentElement.dataset.theme).toBe('fantasy');
      expect(screen.getByTestId('probe').textContent).toBe('Quests');
    },
  );

  it('changes nothing on screen when the session’s Theme is the cached one', () => {
    window.localStorage.setItem(CACHE, 'corporate');

    const writes = watchThemeWrites();

    renderSignedIn('corporate');

    expect(writes()).toEqual(['corporate']);
  });

  it('paints the session’s new Theme in the paint that shows the new session, in one Theme', async () => {
    window.localStorage.setItem(CACHE, 'corporate');

    const setSession = renderSignedIn('corporate');
    const { painted, stop } = watchPaints();

    try {
      await outsideAct(
        () => setSession('fantasy'),
        () => expect(screen.getByTestId('probe').textContent).toBe('Quests'),
      );
    } finally {
      stop();
    }

    expectOneThemePerPaint(painted);
    // Never the new session in the old Theme: the Theme applies before the browser paints.
    expect(
      painted.filter((paint) => paint.session === 'fantasy' && paint.tokens !== 'fantasy'),
    ).toEqual([]);
    expect(window.localStorage.getItem(CACHE)).toBe('fantasy');
  });

  it('keeps the Theme as it is once nothing gives a session', () => {
    window.localStorage.setItem(CACHE, 'fantasy');

    const { rerender } = render(
      <LookProvider>
        <SignedIn session="corporate" />
      </LookProvider>,
    );

    // Signed out: the signed-in shell is gone, and the signed-out pages read the Look as it is.
    rerender(
      <LookProvider>
        <SignedOut />
      </LookProvider>,
    );

    expect(document.documentElement.dataset.theme).toBe('corporate');
    expect(window.localStorage.getItem(CACHE)).toBe('corporate');
    expect(screen.getByTestId('probe').dataset.frames).toBe('corporate');
  });
});

describe('a change of Theme', () => {
  it('changes the tokens, the Frame and the words in the one paint', async () => {
    window.localStorage.setItem(CACHE, 'corporate');

    let setTheme: (theme: string) => void = () => {};

    // The language when each Theme's passive effects run, which may be after the browser paints.
    const languageAfterCommit: string[] = [];

    // Rendered before the probe, so its passive effect runs before any of the probe's.
    function ThemeHandle() {
      const theme = useTheme();

      useEffect(() => {
        setTheme = theme.setTheme;
      }, [theme.setTheme]);
      useEffect(() => {
        languageAfterCommit.push(i18next.language);
      }, [theme.theme]);

      return null;
    }

    render(
      <LookProvider>
        <ThemeHandle />
        <SignedOut />
      </LookProvider>,
    );

    const { painted, stop } = watchPaints();

    try {
      await outsideAct(
        () => setTheme('fantasy'),
        () => expect(screen.getByTestId('probe').textContent).toBe('Quests'),
      );
    } finally {
      stop();
    }

    // Already Fantasy's by the commit's passive effects: changed in a layout effect, before the
    // browser could paint the new Frame.
    expect(languageAfterCommit).toEqual(['en', FANTASY_LANGUAGE]);
    expect(painted.length).toBeGreaterThan(0);
    expectOneThemePerPaint(painted);
  });
});
