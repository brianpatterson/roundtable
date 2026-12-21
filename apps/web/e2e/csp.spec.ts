// Covers: shell
import { test } from './support';

// The fixture in support.ts fails a test whose page the Content-Security-Policy refused something
// on. `test.fail()` proves it: this test passes only if the fixture fails it.
test('fails a test whose page breaks the Content-Security-Policy', async ({ page }) => {
  test.fail();

  // about:blank has no policy: the app's page, served by `vite preview`, has the Caddyfile's.
  await page.goto('/');
  // An inline script, which `default-src 'self'` refuses (there's no `script-src 'unsafe-inline'`).
  await page.evaluate(() => {
    const script = document.createElement('script');

    script.textContent = 'document.title = "ran";';
    document.body.append(script);
  });
});
