import { readFile } from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { Theme } from '@roundtable/contract';
import { API_LOG, SCREENSHOTS_DIR } from './paths';

/**
 * Screenshots the page in the light and the dark theme, full length, for the reviewer (ADR-0065):
 * `screenshots/<project>/<name>-<theme>.png`, in the CI artifact and attached to the report.
 * They aren't compared with anything; a person or the reviewer looks at them.
 */
export async function screenshotThemes(page: Page, testInfo: TestInfo, name: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });

    const file = path.join(SCREENSHOTS_DIR, testInfo.project.name, `${name}-${colorScheme}.png`);

    await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
    await testInfo.attach(`${name}-${colorScheme}`, { path: file, contentType: 'image/png' });
  }

  await page.emulateMedia({ colorScheme: null });
}

/**
 * Fails on any WCAG 2.2 A or AA violation axe finds on the page as it is now, in the light and
 * the dark theme (contrast differs between them).
 */
export async function expectAccessible(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await test.step(`axe, ${colorScheme} theme`, () => expectAccessibleNow(page));
  }

  await page.emulateMedia({ colorScheme: null });
}

async function expectAccessibleNow(page: Page) {
  // Mid fade-in, text is translucent and axe reports it as low contrast (a dialog opening).
  // An endless animation (a spinner) never finishes, so it doesn't count. Before the fade-in
  // starts, Base UI holds the popup at opacity 0 with `data-starting-style` and nothing is
  // running yet, so wait for that to go too.
  await page.waitForFunction(
    () =>
      document.querySelector('[data-starting-style]') === null &&
      document
        .getAnimations()
        .every(
          (animation) =>
            animation.playState !== 'running' ||
            animation.effect?.getTiming().iterations === Infinity,
        ),
  );

  // Base UI's focus guards are empty aria-hidden spans that send focus back into an open popup.
  // axe excuses them (aria-hidden-focus) only when it decides a modal is open, by finding one
  // fixed element under five sample points of the window; the Select's backdrop has a hole over
  // its trigger, so a trigger on a sample point made a correct page fail (#558).
  const results = await new AxeBuilder({ page })
    .exclude('[data-base-ui-focus-guard]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();

  expect(
    results.violations.map(({ id, help, nodes }) => ({
      id,
      help,
      targets: nodes.map((node) => node.target.join(' ')),
    })),
  ).toEqual([]);
}

/** Narrower than this, the navigation drawer is modal: the phone project. Keep it equal to `useExpandedLayout.ts`'s. */
const EXPANDED_WIDTH = 840;

const navigationIsModal = (page: Page) => (page.viewportSize()?.width ?? 0) < EXPANDED_WIDTH;

/**
 * The navigation ("Pages"), ready to use: on a phone it's a modal drawer, so this opens it from
 * the top bar first. Follow one of its links, or close it with `closeNavigation`.
 */
export async function openNavigation(page: Page) {
  if (navigationIsModal(page)) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(page.getByRole('dialog', { name: 'Pages' })).toBeVisible();
  }

  return page.getByRole('navigation', { name: 'Pages' });
}

/** Closes the navigation if it's a modal drawer (a phone), so the page takes clicks again. */
export async function closeNavigation(page: Page) {
  if (!navigationIsModal(page)) return;

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Pages' })).toBeHidden();
}

/**
 * The confirmation link the API "sent" to `email`. With no Resend key the API logs each email
 * instead (one JSON line from Pino), so the test reads the link from the log, as a developer does.
 */
export async function confirmationLink(email: string): Promise<string> {
  const latestLink = async () =>
    (await readFile(API_LOG, 'utf8'))
      .split('\n')
      .filter((line) => line.includes(email))
      .map((line) => /https?:\/\/\S+verify-email\S+/.exec(line)?.[0])
      .findLast((match) => match !== undefined);

  await expect
    .poll(latestLink, { message: `no confirmation email to ${email} in ${API_LOG}` })
    .toBeDefined();

  const link = await latestLink();

  if (link === undefined) throw new Error(`the confirmation email to ${email} disappeared`);

  // A JSON string ends at the first quote or escaped newline after the URL.
  return link.replace(/(\\n|").*$/, '');
}

/**
 * Signs up through the real form and the real confirmation email, which signs the new account in
 * (autoSignInAfterVerification). The database is fresh each run, so `email` only needs to be new
 * within it. A new account has no Theme of its own: the default's.
 */
export async function signUp(page: Page, { name, email }: { name: string; email: string }) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('browser-test-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText(`Check ${email} for a link`)).toBeVisible();

  await page.goto(await confirmationLink(email));
  await expect(page.getByRole('button', { name: `Account, ${name}` })).toBeVisible();
}

/**
 * Opens a signed-out page with `theme` as the cached Theme, as the last account seen in this
 * browser left it: the signed-out pages show it, as they would that account's.
 */
export async function cacheTheme(page: Page, theme: Theme) {
  await page.addInitScript((cached) => {
    window.localStorage.setItem('roundtable.look', cached);
  }, theme);
}
