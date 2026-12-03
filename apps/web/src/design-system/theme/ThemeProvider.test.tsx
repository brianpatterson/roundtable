import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEME_PREFERENCES, ThemeProvider, useTheme } from './ThemeProvider';

/** The shell's account menu offers these choices; here, a button for each. */
function ThemeButtons() {
  const { preference, setPreference } = useTheme();

  return THEME_PREFERENCES.map((option) => (
    <button
      key={option}
      type="button"
      aria-pressed={option === preference}
      onClick={() => setPreference(option)}
    >
      {option}
    </button>
  ));
}

function renderThemeSelect() {
  render(
    <ThemeProvider>
      <ThemeButtons />
    </ThemeProvider>,
  );
}

async function pick(label: string) {
  await userEvent.click(screen.getByRole('button', { name: label }));
}

describe('ThemeProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it('follows the system until the viewer picks a theme', () => {
    renderThemeSelect();

    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('applies and remembers a picked theme', async () => {
    renderThemeSelect();
    await pick('dark');

    expect(screen.getByRole('button', { name: 'dark' }).getAttribute('aria-pressed')).toBe('true');

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('roundtable.theme')).toBe('dark');
  });

  it('starts from the remembered theme', () => {
    window.localStorage.setItem('roundtable.theme', 'light');
    renderThemeSelect();

    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('ignores a stored value it does not know', () => {
    window.localStorage.setItem('roundtable.theme', 'sepia');
    renderThemeSelect();

    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
