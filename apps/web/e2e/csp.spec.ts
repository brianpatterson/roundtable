// Covers: shell
import { expect, test, watchContentSecurityPolicy } from './support';

// What support.ts's automatic fixture fails a test on, read in a context of this test's own: the
// fixture watches only the `context` fixture, so this test can check the refusal itself rather
// than fail.
test('reads what the Content-Security-Policy refuses, naming the directive', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const violations = await watchContentSecurityPolicy(context);
  const page = await context.newPage();

  // about:blank has no policy: the app's page, served by `vite preview`, has the Caddyfile's.
  await page.goto('/');
  // An inline script, which `default-src 'self'` refuses (there's no `script-src 'unsafe-inline'`).
  await page.evaluate(() => {
    const script = document.createElement('script');

    script.textContent = 'document.title = "ran";';
    document.body.append(script);
  });

  expect(await violations()).toEqual([
    expect.objectContaining({ directive: 'script-src-elem', blocked: 'inline' }),
  ]);
  await expect(page).not.toHaveTitle('ran');
  await context.close();
});
