import { describe, expect, it } from 'vitest';
import config, { neverInlineFonts } from '../vite.config';

describe('the build', () => {
  // The CSP refuses a `data:` font, and the browser tests run without the CSP, so only this test
  // would see a font inlined by a later edit of vite.config.ts.
  it('decides what to inline with neverInlineFonts', () => {
    expect(config.build?.assetsInlineLimit).toBe(neverInlineFonts);
  });

  it.each(['/assets/alegreya-latin-wght-normal.woff2', 'a.woff', 'a.ttf', 'a.otf'])(
    'never inlines the font %s, however small',
    (file) => {
      expect(neverInlineFonts(file)).toBe(false);
    },
  );

  it('leaves every other asset to Vite’s default limit', () => {
    expect(neverInlineFonts('/assets/roundel.svg')).toBeUndefined();
  });
});
