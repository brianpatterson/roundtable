import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config, { cspFromCaddyfile, neverInlineFonts } from '../vite.config';

describe('the build', () => {
  // The CSP refuses a `data:` font. The browser tests would see one too, but only on a page that
  // shows that font; this test sees any inlined by a later edit of vite.config.ts.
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

describe('the preview’s Content-Security-Policy', () => {
  const caddyfile = readFileSync(path.join(import.meta.dirname, '../Caddyfile'), 'utf8');

  it('is the policy the Caddyfile sends in production', () => {
    const policy = cspFromCaddyfile(caddyfile);

    expect(policy).toMatch(/^default-src 'self'; /);
    expect(caddyfile).toContain(`Content-Security-Policy "${policy}"`);
    expect(config.preview?.headers).toEqual({ 'Content-Security-Policy': policy });
  });

  it('is sent by the preview only, never by the dev server', () => {
    expect(config.server?.headers).toBeUndefined();
  });

  it.each([
    ['no header line', 'header {\n\t-Server\n}', /has 0/],
    [
      'two header lines',
      'Content-Security-Policy "default-src \'self\'"\nContent-Security-Policy "img-src *"',
      /has 2/,
    ],
    ['an unquoted value', "Content-Security-Policy default-src 'self'", /no quoted value/],
    ['an empty value', 'Content-Security-Policy ""', /no quoted value/],
    [
      'text before its quotes',
      'Content-Security-Policy x "default-src \'self\'"',
      /no quoted value/,
    ],
    [
      'text after its quotes',
      'Content-Security-Policy "default-src \'self\'" x',
      /no quoted value/,
    ],
    [
      'its value wrapped onto the next line',
      'Content-Security-Policy\n"default-src \'self\'"',
      /has 0/,
    ],
  ])('refuses a Caddyfile with %s, naming it', (_, text, message) => {
    expect(() => cspFromCaddyfile(text)).toThrow(/apps\/web\/Caddyfile/);
    expect(() => cspFromCaddyfile(text)).toThrow(message);
  });

  it('reads a value set apart by several spaces or tabs', () => {
    expect(cspFromCaddyfile('Content-Security-Policy \t  "default-src \'self\'"')).toBe(
      "default-src 'self'",
    );
  });

  it('skips a commented-out line', () => {
    expect(
      cspFromCaddyfile(
        '# Content-Security-Policy "old"\n\t\tContent-Security-Policy "default-src \'self\'"',
      ),
    ).toBe("default-src 'self'");
  });
});
