import { readFileSync } from 'node:fs';
import path from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Tests run behind UTC, so a date shown in UTC instead of the user's time zone is hours or a day
// off and fails a test (a Round's start, a due date); their late-November dates are UTC−8. Set
// here, before any worker starts: assigning TZ inside a worker thread (Stryker's runner) doesn't
// change the process's time zone, and `test.env` is applied too late for it.
if (process.env.VITEST) process.env.TZ = 'America/Los_Angeles';

// A font file is never inlined as a `data:` URL, however small: the CSP has no `font-src`, so
// `default-src 'self'` refuses it. The browser tests run under the CSP (below), so they would see
// one too. Anything else keeps Vite's default limit (`undefined`).
const FONT = /\.(?:woff2?|ttf|otf)$/i;

export const neverInlineFonts = (file: string): false | undefined =>
  FONT.test(file) ? false : undefined;

const CADDYFILE = path.join(import.meta.dirname, 'Caddyfile');

const CSP_LINE = /^[ \t]*Content-Security-Policy[ \t]+(.*?)[ \t]*$/gm;

/**
 * The Content-Security-Policy production sends: the value of the Caddyfile's one
 * `Content-Security-Policy` header line, its one home. `vite preview`, which the browser tests
 * serve the build with, sends it too (ADR-0126), so a page or library the policy refuses fails
 * there rather than in production. Throws, naming the Caddyfile, unless there is exactly one such
 * line with a quoted value: the tests never run without the policy.
 */
export function cspFromCaddyfile(caddyfile: string): string {
  const lines = [...caddyfile.matchAll(CSP_LINE)];

  if (lines.length !== 1) {
    throw new Error(
      `apps/web/Caddyfile must have one Content-Security-Policy header line, and has ${lines.length}`,
    );
  }

  const quoted = /^"([^"]+)"$/.exec(lines[0]?.[1] ?? '');

  if (!quoted?.[1]) {
    throw new Error("apps/web/Caddyfile's Content-Security-Policy line has no quoted value");
  }

  return quoted[1];
}

export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: neverInlineFonts },
  server: {
    port: 5173,
    // `vite preview` uses the same proxy. The browser tests point it at their own API (ADR-0065).
    // The Connector's paths are the API's too, at the root (ADR-0097), as the Caddyfile routes them.
    proxy: {
      '/api': process.env.API_URL ?? 'http://localhost:3001',
      '/mcp': process.env.API_URL ?? 'http://localhost:3001',
      '/.well-known/oauth-': process.env.API_URL ?? 'http://localhost:3001',
    },
  },
  // Only `preview` sends the policy: Vite's dev client needs inline scripts. `preview.headers`
  // falls back to `server.headers`, so `server` sets none.
  preview: {
    headers: { 'Content-Security-Policy': cspFromCaddyfile(readFileSync(CADDYFILE, 'utf8')) },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    // The browser tests run under Playwright (`pnpm test:browser`), not Vitest.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    // The app is built with mammoth's browser files (its package's `browser` field), which read the
    // `arrayBuffer` Import passes; Node's, which a test would get, read only a path or a Buffer.
    // Its prebuilt browser bundle is the same code.
    alias: [{ find: /^mammoth$/, replacement: 'mammoth/mammoth.browser.js' }],
    // Vitest replaces CSS with stubs; let `?raw` imports through, so a test can read a stylesheet.
    css: { include: [/\.css\?raw$/] },
  },
});
