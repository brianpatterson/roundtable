import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, isAvailableTheme, toTheme } from './themes';

describe('themes', () => {
  it('knows Corporate', () => {
    expect(isAvailableTheme('corporate')).toBe(true);
    expect(toTheme('corporate')).toBe('corporate');
  });

  it.each([null, undefined, 'fantasy', 'dark', ''])('gives the default Theme for %j', (value) => {
    expect(isAvailableTheme(value)).toBe(false);
    expect(toTheme(value)).toBe('corporate');
  });

  it('defaults to Corporate', () => {
    expect(DEFAULT_THEME).toBe('corporate');
  });
});
