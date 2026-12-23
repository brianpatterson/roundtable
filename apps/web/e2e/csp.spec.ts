// Covers: shell
import { expect, test } from './support';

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

// What the fixture fails a test on. Each test below takes what it reported, so it can check it
// rather than fail for it.
const INLINE_SCRIPT = expect.objectContaining({ directive: 'script-src-elem', blocked: 'inline' });

test('reads what the Content-Security-Policy refuses, naming the directive', async ({
  page,
  contentSecurityPolicy,
}) => {
  // about:blank has no policy: the app's page, served by `vite preview`, has the Caddyfile's.
  await page.goto('/');
  await page.evaluate(injectInlineScript);

  expect(await contentSecurityPolicy.take()).toEqual({
    refusals: [INLINE_SCRIPT],
    unwatchedWorkers: [],
  });
  await expect(page).not.toHaveTitle('ran');
});

test('hears a refusal in a context the test made itself', async ({
  browser,
  contentSecurityPolicy,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('/');
  await page.evaluate(injectInlineScript);

  expect(await contentSecurityPolicy.take()).toEqual({
    refusals: [INLINE_SCRIPT],
    unwatchedWorkers: [],
  });
  await context.close();
});

test('names a worker a page starts, whose refusals it can’t hear', async ({
  page,
  contentSecurityPolicy,
}) => {
  await page.goto('/');

  const started = page.waitForEvent('worker');

  // Any script of the app's own: only that it runs as a worker matters.
  await page.evaluate(() => {
    void new Worker('/look.js');
  });
  await started;

  expect(await contentSecurityPolicy.take()).toEqual({
    refusals: [],
    unwatchedWorkers: [expect.stringMatching(/\/look\.js$/)],
  });
});

test('names a service worker a page registers', async ({
  context,
  page,
  contentSecurityPolicy,
}) => {
  await page.goto('/');

  const started = context.waitForEvent('serviceworker');

  // look.js needs a document, so registering it fails, but only once its worker has started.
  await page.evaluate(() => navigator.serviceWorker.register('/look.js').catch(() => {}));
  await started;

  expect(await contentSecurityPolicy.take()).toEqual({
    refusals: [],
    unwatchedWorkers: [expect.stringMatching(/\/look\.js$/)],
  });
});

test('leaves alone a context the test closes at once', async ({
  browser,
  contentSecurityPolicy,
}) => {
  const context = await browser.newContext();

  await context.close();

  expect(await contentSecurityPolicy.take()).toEqual({ refusals: [], unwatchedWorkers: [] });
});
