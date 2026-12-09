import { expect, test as setup } from '@playwright/test';
import { AUTH_STATE } from './paths';
import { signUp } from './support';

// Signs up through the real form and the real confirmation email, once per run, and saves the
// session for every other test. The database is fresh each run, so the address is always new.
setup('sign up, confirm the email, and choose Corporate', async ({ page }) => {
  const email = `browser-${Date.now()}@example.com`;
  const account = page.getByRole('button', { name: 'Account, Browser Test' });

  await signUp(page, { name: 'Browser Test', email });

  // Each test account's Theme is Corporate (ADR-0100), so the pages under test don't change with
  // the default: set through the same endpoint the account menu calls. `theme.spec.ts` signs up an
  // account of its own to see the default, Fantasy.
  const chosen = await page.request.put('/api/me/theme', { data: { theme: 'corporate' } });

  expect(chosen.status()).toBe(200);

  // Reloaded, the session says Corporate and the shell caches it, so the saved storage starts
  // every test in Corporate's Frame from the first paint.
  await page.reload();
  await expect(account).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'corporate');
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem('roundtable.look')))
    .toBe('corporate');

  await page.context().storageState({ path: AUTH_STATE });
});
