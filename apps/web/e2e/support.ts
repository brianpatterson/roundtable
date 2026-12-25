import { readFile } from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { Schema } from 'effect';
// themes.ts itself, not the design system's index.ts: that pulls in React components and CSS,
// which Playwright's loader can't import. The one place outside the design system that does.
import { isAvailableTheme, THEMES, type Theme } from '../src/design-system/theme/themes';
import { API_LOG, SCREENSHOTS_DIR } from './paths';

/** What the page told us of one refusal by the Content-Security-Policy. */
const CspViolation = Schema.Struct({
  directive: Schema.String,
  blocked: Schema.String,
  source: Schema.String,
});

type CspViolation = typeof CspViolation.Type;

const decodeCspViolation = Schema.decodeUnknownSync(Schema.fromJsonString(CspViolation));

/** The binding each page reports a refusal through, as JSON. */
const REPORT_CSP_VIOLATION = 'roundtableReportCspViolation';

/** What the Content-Security-Policy refused, and the workers whose refusals nobody would hear. */
interface CspReport {
  readonly refusals: readonly CspViolation[];
  readonly unwatchedWorkers: readonly string[];
}

/** A test's watch over the Content-Security-Policy, in every context it uses. */
interface CspWatch {
  /**
   * What has been reported so far, which the test then answers for itself: only what's reported
   * after it fails the test at its end. It lets each open page run one more task first, since the
   * event is dispatched as a task and one from the last step can still be on its way.
   */
  readonly take: () => Promise<CspReport>;
}

/**
 * Watches `context`, and every context the test makes with `browser.newContext()` from here on.
 * A page's refusals are listened for from its next load. A worker's can't be: Chromium doesn't log
 * them, and a listener added once it runs misses what it did as it started. So a worker is reported
 * itself, by its URL, for whoever adds the first one to decide how it's watched.
 */
async function watchContentSecurityPolicy(browser: Browser, context: BrowserContext) {
  const contexts: BrowserContext[] = [];
  // Kept as the page sent them, and decoded when read: a report that doesn't decode then fails
  // the test, where an error in the binding would only reach the page, unheard.
  let reports: string[] = [];
  let workers: string[] = [];

  const watch = async (watched: BrowserContext) => {
    contexts.push(watched);
    watched.on('page', (page) => page.on('worker', (worker) => workers.push(worker.url())));
    watched.on('serviceworker', (worker) => workers.push(worker.url()));

    // Both sent at once, before anything the test asks of the context next.
    await Promise.all([
      watched.exposeBinding(REPORT_CSP_VIOLATION, (_source, json: string) => {
        reports.push(json);
      }),
      // A string, not a function: the browser runs it as it is, before any of the page's own.
      watched.addInitScript({
        content: `document.addEventListener('securitypolicyviolation', (event) => {
          window.${REPORT_CSP_VIOLATION}(JSON.stringify({
            directive: event.violatedDirective,
            blocked: event.blockedURI,
            source: event.sourceFile,
          }));
        });`,
      }),
    ]);
  };

  await watch(context);

  // Sent before the test has its new context, so before any page it opens there. One that fails is
  // kept for `take`, which then fails the test: a context nobody watches never passes for a clean one.
  const starting: Promise<void>[] = [];

  const onContext = (made: BrowserContext) => {
    let closed = false;

    made.on('close', () => {
      closed = true;
    });

    // One the test closed before its watch was ready has nothing left to hear.
    const started = watch(made).catch((error: Error) => {
      if (!closed) throw error;
    });

    started.catch(() => {});
    starting.push(started);
  };

  browser.on('context', onContext);

  const take = async (): Promise<CspReport> => {
    await Promise.all(starting);

    // A page still navigating throws ("Execution context was destroyed"); its old document's
    // pending tasks went with it, so there's nothing more to wait for.
    for (const page of contexts.flatMap((watched) => watched.pages())) {
      if (!page.isClosed()) {
        await page.evaluate(() => new Promise((done) => setTimeout(done))).catch(() => false);
      }
    }

    const taken = {
      refusals: reports.map((report) => decodeCspViolation(report)),
      unwatchedWorkers: workers,
    };

    reports = [];
    workers = [];

    return taken;
  };

  return { take, stop: () => browser.off('context', onContext) };
}

/**
 * Every browser test, run under the Content-Security-Policy production sends: `vite preview`
 * serves it from the Caddyfile (vite.config.ts), and an automatic fixture fails any test whose
 * pages report a `securitypolicyviolation`, naming each refusal, or start a worker, whose refusals
 * would go unheard. It covers the contexts a test makes itself too (csp.spec.ts tests all of it).
 * Specs import `test` and `expect` from here, never from `@playwright/test` (an Oxlint rule says
 * so), so none can leave it out.
 */
export const test = base.extend<{ contentSecurityPolicy: CspWatch }>({
  contentSecurityPolicy: [
    async ({ browser, context }, use) => {
      const { take, stop } = await watchContentSecurityPolicy(browser, context);

      await use({ take });
      stop();

      expect(
        await take(),
        "refused by production's Content-Security-Policy, or a worker nobody watches for it",
      ).toEqual({ refusals: [], unwatchedWorkers: [] });
    },
    { auto: true },
  ],
});

export { expect };

const MODES = ['light', 'dark'] as const;

/**
 * What each Theme in a pass of `inEveryLook` adds to the test's timeout. A pass reloads the page
 * for each Theme but the first and once more to put it back, so a test with many passes outgrew
 * Playwright's 30 seconds on CI's slower runners (#633, #642): each pass brings its own time
 * instead, and a test that adds one never needs `test.slow()`. A pass that scans and screenshots
 * (`checkLooks`), the slower kind, takes at most about 5 seconds on CI's phone: Personas, with
 * four, took 20 seconds in all. Two Themes give 8, and a hang still fails.
 */
const TIME_PER_THEME_MS = 4_000;

type Mode = (typeof MODES)[number];

/**
 * Puts back what a reload took away: the menu or dialog the test had open, with anything typed in
 * it. Called after every Theme switch with the Theme now showing, whose words may differ.
 */
export type Reopen = (theme: Theme) => Promise<void>;

/** The Better Auth session read, which carries the account's Theme (ADR-0103). */
const SESSION = '**/api/auth/get-session*';

/** A signed-in session read: its `user` gets the Theme. Signed out, Better Auth sends `null`. */
const isSignedIn = Schema.is(Schema.Struct({ user: Schema.Record(Schema.String, Schema.Unknown) }));

/** The Theme `showTheme` last made each page's session read hold, until it's put back. */
const shown = new WeakMap<Page, Theme>();

/** Where the shell caches the Theme, which look.js and the signed-out pages read (ADR-0099). */
const CACHED_THEME = 'roundtable.look';

/**
 * Shows the page in `theme`, as ADR-0112 says: the session read is rewritten to hold it (signed
 * in) and the cached Theme is seeded (signed out, and the first paint signed in), then the page
 * reloads. Never `data-theme` alone, which can't change the layout React renders, and never a
 * hook in the production bundle. Exported for the tests that need Fantasy itself.
 */
export async function showTheme(page: Page, theme: Theme) {
  await page.unroute(SESSION);
  await page.route(SESSION, async (route) => {
    const response = await route.fetch();
    const body: unknown = await response.json().catch(() => null);

    if (isSignedIn(body)) {
      await route.fulfill({ response, json: { ...body, user: { ...body.user, theme } } });
    } else {
      await route.fulfill({ response });
    }
  });
  shown.set(page, theme);
  await reloadIn(page, theme);
}

/**
 * Back to the Theme the test was in: the account's own, the session read as the server sends it,
 * or the one an earlier `showTheme` gave it, which the server doesn't hold.
 */
async function restoreTheme(page: Page, shownBefore: Theme | undefined, theme: Theme) {
  if (shownBefore !== undefined) {
    await showTheme(page, shownBefore);

    return;
  }

  await page.unroute(SESSION);
  shown.delete(page);
  await reloadIn(page, theme);
}

async function reloadIn(page: Page, theme: Theme) {
  await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [
    CACHED_THEME,
    theme,
  ] as const);
  // Idle: the session and the page's queries have answered, so it shows what it did before.
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

/** The Theme the page shows now, which the test started in. */
async function currentTheme(page: Page): Promise<Theme> {
  const theme = await page.locator('html').getAttribute('data-theme');

  if (!isAvailableTheme(theme)) throw new Error(`The page shows no Theme this build has: ${theme}`);

  return theme;
}

/**
 * Runs `look` on the page in every Theme × Mode (ADR-0099), the Theme it shows now first, then
 * puts that Theme back and reopens what was open, so the rest of the test runs as it began.
 */
async function inEveryLook(
  page: Page,
  reopen: Reopen | undefined,
  look: (theme: Theme, mode: Mode) => Promise<void>,
) {
  const info = base.info();

  // 0 is no timeout at all (`--timeout 0`, or `--debug`): leave it that way.
  if (info.timeout > 0) info.setTimeout(info.timeout + TIME_PER_THEME_MS * THEMES.length);

  const start = await currentTheme(page);
  const shownBefore = shown.get(page);
  const others = THEMES.filter((theme) => theme !== start);

  for (const theme of [start, ...others]) {
    if (theme !== start) {
      await showTheme(page, theme);
      await reopen?.(theme);
    }

    for (const mode of MODES) {
      await page.emulateMedia({ colorScheme: mode });
      await scenePainted(page);
      await look(theme, mode);
    }

    await page.emulateMedia({ colorScheme: null });
  }

  if (others.length > 0) {
    await restoreTheme(page, shownBefore, start);
    await reopen?.(start);
  }
}

/**
 * The Scene's current picture has loaded and decoded, so a screenshot or an axe run sees it. In
 * Mode `system` the night picture is a `<source>`, fetched only once the emulated scheme turns
 * dark, so this waits for the one the scheme picks, not just any.
 */
async function scenePainted(page: Page) {
  await page.waitForFunction(() => {
    const image = [...document.querySelectorAll<HTMLImageElement>('[data-scene] img')].at(-1);

    if (!image) return true;

    const source = image.parentElement?.querySelector('source');

    const picked =
      source && window.matchMedia(source.media).matches
        ? new URL(source.srcset, document.baseURI).href
        : image.src;

    return image.currentSrc === picked && image.complete && image.naturalWidth > 0;
  });
  await page.evaluate(() =>
    [...document.querySelectorAll<HTMLImageElement>('[data-scene] img')].at(-1)?.decode(),
  );
}

/**
 * Screenshots the page in every Theme and Mode, full length, for the reviewer (ADR-0065):
 * `screenshots/<project>/<name>-<theme>-<mode>.png`, in the CI artifact and attached to the
 * report. They aren't compared with anything; a person or the reviewer looks at them. A test with
 * a menu or dialog open passes `reopen`: each Theme is a reload away (ADR-0112).
 */
export async function screenshotThemes(
  page: Page,
  testInfo: TestInfo,
  name: string,
  reopen?: Reopen,
) {
  await inEveryLook(page, reopen, (theme, mode) =>
    screenshotLook(page, testInfo, name, theme, mode),
  );
}

/**
 * `screenshotThemes` and `expectAccessible` in one pass: each Theme is one reload instead of two,
 * and a pass is most of a browser test's time. Each look is screenshotted before axe runs, so a
 * look that fails axe is still in the artifact. Use it whenever a test does both on one state.
 */
export async function checkLooks(page: Page, testInfo: TestInfo, name: string, reopen?: Reopen) {
  await inEveryLook(page, reopen, async (theme, mode) => {
    await screenshotLook(page, testInfo, name, theme, mode);
    await base.step(`axe, ${theme} ${mode}`, () => expectAccessibleNow(page));
  });
}

/**
 * One look's screenshot, `screenshots/<project>/<name>-<theme>-<mode>.png`, attached to the
 * report. preferred-screenshots.sh and load-screenshots.sh rely on that path.
 */
async function screenshotLook(
  page: Page,
  testInfo: TestInfo,
  name: string,
  theme: Theme,
  mode: Mode,
) {
  const look = `${name}-${theme}-${mode}`;
  const file = path.join(SCREENSHOTS_DIR, testInfo.project.name, `${look}.png`);

  await screenshotWhole(page, file);
  await testInfo.attach(look, { path: file, contentType: 'image/png' });
}

/**
 * A full-page screenshot, even of a Frame whose page scrolls inside a panel (Fantasy's), which
 * `fullPage` alone would cut at the window: the viewport grows by what the panel hides, then
 * shrinks back (ADR-0112). Growing it scrolls the panel to its top, so the panel's scroll is put
 * back afterwards: what runs next (axe) sees the page as the test left it, popups placed against
 * their triggers where the test put them, not against a trigger now below the window.
 */
async function screenshotWhole(page: Page, file: string) {
  const viewport = page.viewportSize();

  // `tops` is null to read the panels, or what to scroll them back to, in the same order.
  const panels = (tops: number[] | null) =>
    page.evaluate((tops) => {
      const found = [...document.querySelectorAll('main, main *')].filter(
        (element) =>
          ['auto', 'scroll'].includes(getComputedStyle(element).overflowY) &&
          !(element instanceof HTMLTextAreaElement),
      );

      found.forEach((element, index) => {
        if (tops) element.scrollTop = tops[index] ?? 0;
      });

      return found.map((element) => ({
        hidden: element.scrollHeight - element.clientHeight,
        top: element.scrollTop,
      }));
    }, tops);

  const before = await panels(null);
  const hidden = Math.max(0, ...before.map((panel) => panel.hidden));

  if (viewport && hidden > 0) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height + hidden });
  }

  try {
    await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
  } finally {
    if (viewport && hidden > 0) {
      await page.setViewportSize(viewport);
      await panels(before.map((panel) => panel.top));
      // An open popup follows its trigger on the scroll event, in the next frame.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    }
  }
}

/**
 * Fails on any WCAG 2.2 A or AA violation axe finds on the page as it is now, in every Theme and
 * Mode (contrast and layout differ between them). A test with a menu or dialog open passes
 * `reopen`, as for `screenshotThemes`.
 */
export async function expectAccessible(page: Page, reopen?: Reopen) {
  await inEveryLook(page, reopen, (theme, mode) =>
    base.step(`axe, ${theme} ${mode}`, () => expectAccessibleNow(page)),
  );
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

/**
 * Opens More on an application's page, unless it's open already: the Persona, the job link, the Job
 * description and the cover letter. A reload closes it, so `checkLooks` reopens it with this.
 */
export async function openMore(page: Page) {
  const more = page.getByRole('button', { name: 'More', exact: true });

  if ((await more.getAttribute('aria-expanded')) === 'false') await more.click();

  await expect(more).toHaveAttribute('aria-expanded', 'true');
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
  await page.getByLabel('Password', { exact: true }).fill('browser-test-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText(`Check ${email} for a link`)).toBeVisible();

  await page.goto(await confirmationLink(email));
  await expect(page.getByRole('button', { name: `Account, ${name}` })).toBeVisible();
}

/**
 * Opens a signed-out page with `theme` as the cached Theme, as the last account seen in this
 * browser left it: the signed-out pages show it, as they would that account's. Only where nothing
 * is cached yet, so `showTheme`'s seed survives its reload.
 */
export async function cacheTheme(page: Page, theme: Theme) {
  await page.addInitScript(
    ([key, cached]) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, cached);
    },
    [CACHED_THEME, theme] as const,
  );
}
