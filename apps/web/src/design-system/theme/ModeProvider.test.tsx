import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODES, ModeProvider, useMode } from './ModeProvider';

/** The shell's account menu offers these choices; here, a button for each. */
function ModeButtons() {
  const { mode, setMode } = useMode();

  return MODES.map((option) => (
    <button
      key={option}
      type="button"
      aria-pressed={option === mode}
      onClick={() => setMode(option)}
    >
      {option}
    </button>
  ));
}

function renderModeSelect() {
  render(
    <ModeProvider>
      <ModeButtons />
    </ModeProvider>,
  );
}

async function pick(label: string) {
  await userEvent.click(screen.getByRole('button', { name: label }));
}

const pressed = (label: string) =>
  screen.getByRole('button', { name: label }).getAttribute('aria-pressed');

describe('ModeProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.mode;
  });

  it('follows the system until the viewer picks a Mode', () => {
    renderModeSelect();

    expect(pressed('system')).toBe('true');
    expect(document.documentElement.dataset.mode).toBeUndefined();
  });

  it('applies and remembers a picked Mode', async () => {
    renderModeSelect();
    await pick('dark');

    expect(pressed('dark')).toBe('true');
    expect(document.documentElement.dataset.mode).toBe('dark');
    expect(window.localStorage.getItem('roundtable.mode')).toBe('dark');
  });

  it('removes data-mode when the viewer goes back to the system', async () => {
    window.localStorage.setItem('roundtable.mode', 'light');
    renderModeSelect();

    expect(document.documentElement.dataset.mode).toBe('light');

    await pick('system');

    expect(document.documentElement.dataset.mode).toBeUndefined();
    expect(window.localStorage.getItem('roundtable.mode')).toBe('system');
  });

  it('follows the system for a stored value it does not know', () => {
    window.localStorage.setItem('roundtable.mode', 'sepia');
    renderModeSelect();

    expect(pressed('system')).toBe('true');
    expect(document.documentElement.dataset.mode).toBeUndefined();
  });

  describe('moving the Mode from where it was kept before', () => {
    it.each(['system', 'light', 'dark'])('moves %s and uses it', (mode) => {
      window.localStorage.setItem('roundtable.theme', mode);
      renderModeSelect();

      expect(pressed(mode)).toBe('true');
      expect(window.localStorage.getItem('roundtable.mode')).toBe(mode);
      expect(window.localStorage.getItem('roundtable.theme')).toBeNull();
    });

    it('removes a value it does not know', () => {
      window.localStorage.setItem('roundtable.theme', 'sepia');
      renderModeSelect();

      expect(pressed('system')).toBe('true');
      expect(window.localStorage.getItem('roundtable.mode')).toBeNull();
      expect(window.localStorage.getItem('roundtable.theme')).toBeNull();
    });

    it('keeps the Mode already stored when both are there', () => {
      window.localStorage.setItem('roundtable.theme', 'dark');
      window.localStorage.setItem('roundtable.mode', 'light');
      renderModeSelect();

      expect(pressed('light')).toBe('true');
      expect(window.localStorage.getItem('roundtable.mode')).toBe('light');
      expect(window.localStorage.getItem('roundtable.theme')).toBeNull();
    });

    it('keeps even a stored Mode it does not know, and follows the system', () => {
      window.localStorage.setItem('roundtable.theme', 'dark');
      window.localStorage.setItem('roundtable.mode', 'sepia');
      renderModeSelect();

      expect(pressed('system')).toBe('true');
      expect(window.localStorage.getItem('roundtable.mode')).toBe('sepia');
      expect(window.localStorage.getItem('roundtable.theme')).toBeNull();
    });
  });

  it('follows the system, and applies a picked Mode, when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderModeSelect();

    expect(pressed('system')).toBe('true');

    await pick('dark');

    expect(pressed('dark')).toBe('true');
    expect(document.documentElement.dataset.mode).toBe('dark');
  });

  it('throws outside a ModeProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => render(<ModeButtons />)).toThrow('useMode must be used inside a ModeProvider');
  });
});
