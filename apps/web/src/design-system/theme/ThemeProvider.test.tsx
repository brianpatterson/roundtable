import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, useTheme } from './ThemeProvider';

/** Stands in for the shell, which sets the Theme the session holds. */
function ThemeSetter() {
  const { theme, setTheme } = useTheme();

  return (
    <>
      <p>Theme: {theme}</p>
      <button type="button" onClick={() => setTheme('corporate')}>
        corporate
      </button>
      <button type="button" onClick={() => setTheme(null)}>
        none
      </button>
      <button type="button" onClick={() => setTheme('fantasy')}>
        fantasy
      </button>
    </>
  );
}

function renderTheme() {
  return render(
    <ThemeProvider>
      <ThemeSetter />
    </ThemeProvider>,
  );
}

async function pick(label: string) {
  await userEvent.click(screen.getByRole('button', { name: label }));
}

describe('ThemeProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.theme;
  });

  it('always sets data-theme, to the default without a cached Theme', () => {
    renderTheme();

    expect(screen.getByText('Theme: corporate')).toBeDefined();
    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('starts from the cached Theme', () => {
    window.localStorage.setItem('roundtable.look', 'corporate');
    renderTheme();

    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it.each(['dark', 'fantasy', 'garbage'])(
    'starts from the default for a cached %s, and leaves the cache as it is',
    (cached) => {
      window.localStorage.setItem('roundtable.look', cached);
      renderTheme();

      expect(screen.getByText('Theme: corporate')).toBeDefined();
      expect(document.documentElement.dataset.theme).toBe('corporate');
      expect(window.localStorage.getItem('roundtable.look')).toBe(cached);
    },
  );

  it('caches a Theme it has', async () => {
    renderTheme();
    await pick('corporate');

    expect(document.documentElement.dataset.theme).toBe('corporate');
    expect(window.localStorage.getItem('roundtable.look')).toBe('corporate');
  });

  it.each(['none', 'fantasy'])('forgets the cache for %s', async (label) => {
    window.localStorage.setItem('roundtable.look', 'corporate');
    renderTheme();
    await pick(label);

    expect(document.documentElement.dataset.theme).toBe('corporate');
    expect(window.localStorage.getItem('roundtable.look')).toBeNull();
  });

  it('keeps setTheme the same across renders', () => {
    const seen = new Set<unknown>();

    function Capture() {
      seen.add(useTheme().setTheme);

      return null;
    }

    const view = render(
      <ThemeProvider>
        <Capture />
      </ThemeProvider>,
    );

    view.rerender(
      <ThemeProvider>
        <Capture />
      </ThemeProvider>,
    );

    expect(seen.size).toBe(1);
  });

  it('uses the default, and nothing throws, when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderTheme();

    expect(document.documentElement.dataset.theme).toBe('corporate');

    await pick('corporate');
    await pick('none');

    expect(document.documentElement.dataset.theme).toBe('corporate');
  });

  it('throws outside a ThemeProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => render(<ThemeSetter />)).toThrow('useTheme must be used inside a ThemeProvider');
  });
});
