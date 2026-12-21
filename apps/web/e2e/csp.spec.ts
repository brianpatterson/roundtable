// Covers: shell
import { expect, test, watchContentSecurityPolicy } from './support';

/** An inline script, which `default-src 'self'` refuses (there's no `script-src 'unsafe-inline'`). */
function injectInlineScript(): void {
  const script = document.createElement('script');

  script.textContent = 'document.title = "ran";';
  document.body.append(script);
}

// support.ts's automatic fixture fails a test whose page breaks the policy. `test.fail()` proves
// it: this test passes only if something fails it, and reports an unexpected pass if the fixture
// stops failing tests. The test below shows what the fixture reads.
test('fails a test whose page breaks the Content-Security-Policy', async ({ page }) => {
  test.fail();

  await page.goto('/');
  await page.evaluate(injectInlineScript);
});

// What the fixture fails a test on, read in a context of this test's own: the fixture watches
// only the `context` fixture, so this test can check the refusal itself rather than fail.
test('reads what the Content-Security-Policy refuses, naming the directive', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const violations = await watchContentSecurityPolicy(context);
  const page = await context.newPage();

  // about:blank has no policy: the app's page, served by `vite preview`, has the Caddyfile's.
  await page.goto('/');
  await page.evaluate(injectInlineScript);

  expect(await violations()).toEqual([
    expect.objectContaining({ directive: 'script-src-elem', blocked: 'inline' }),
  ]);
  await expect(page).not.toHaveTitle('ran');
  await context.close();
});
