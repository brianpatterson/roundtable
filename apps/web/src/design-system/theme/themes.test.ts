import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, THEMES, isAvailableTheme, toTheme } from './themes';

describe('themes', () => {
  it('has Fantasy and Corporate, in that order', () => {
    expect(THEMES).toEqual(['fantasy', 'corporate']);
  });

  it.each(['fantasy', 'corporate'])('knows %s', (theme) => {
    expect(isAvailableTheme(theme)).toBe(true);
    expect(toTheme(theme)).toBe(theme);
  });

  it.each([null, undefined, 'dark', 'Fantasy', ''])('gives the default Theme for %j', (value) => {
    expect(isAvailableTheme(value)).toBe(false);
    expect(toTheme(value)).toBe('fantasy');
  });

  it('defaults to Fantasy', () => {
    expect(DEFAULT_THEME).toBe('fantasy');
  });
});
