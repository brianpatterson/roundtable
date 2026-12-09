// Covers: shell
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, openNavigation, showTheme } from './support';

// Fantasy's Frame (ADR-0112) where it moves and where it floats: the Scenes under reduced motion,
// and the dock over the page panel's bottom edge. The shared account is Corporate, so each test
// shows Fantasy the way the screenshot helpers do.

/**
 * The most animations running at once inside the Scene, sampled every frame for `ms`: its
 * crossfade, its zoom and its candlelight are all CSS animations or transitions there.
 */
const sceneMotion = (page: Page, ms: number) =>
  page.evaluate(
    (duration) =>
      new Promise<number>((resolve) => {
        const end = performance.now() + duration;
        let most = 0;

        const sample = () => {
          const running = document.getAnimations().filter((animation) => {
            const target =
              animation.effect instanceof KeyframeEffect ? animation.effect.target : null;

            return animation.playState === 'running' && target?.closest('[data-scene]') != null;
          });

          most = Math.max(most, running.length);

          if (performance.now() < end) requestAnimationFrame(sample);
          else resolve(most);
        };

        sample();
      }),
    ms,
  );

test('under reduced motion the Scenes neither flicker, crossfade nor zoom', async ({
  page,
}, testInfo) => {
  const company = `Motionless ${testInfo.project.name} ${testInfo.retry}`;

  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Engineer', status: 'applied' },
  });

  expect(created.status()).toBe(201);
  await page.goto('/');
  await showTheme(page, 'fantasy');

  const scene = page.locator('[data-scene]');

  // With motion allowed the candlelight flickers, so the sampling sees what it looks for.
  await expect(scene).toHaveAttribute('data-scene', 'round-table');
  expect(await sceneMotion(page, 300)).toBeGreaterThan(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await sceneMotion(page, 300)).toBe(0);

  // A change of Scene, then of zoom: each an instant change, no crossfade or scaling.
  const toApplications = sceneMotion(page, 1500);

  await (await openNavigation(page)).getByRole('link', { name: 'Quests' }).click();
  await expect(scene).toHaveAttribute('data-scene', 'map-room');
  expect(await toApplications).toBe(0);

  const toApplication = sceneMotion(page, 1500);

  await page.getByRole('link', { name: company, exact: true }).click();
  await expect(scene).toHaveAttribute('data-zoom', 'true');
  expect(await toApplication).toBe(0);
});

test('a control tabbed to at the page panel’s bottom edge scrolls clear of the dock', async ({
  page,
}, testInfo) => {
  // An Application page long enough to scroll inside its panel: a Round with Prep tasks.
  const created = await page.request.post('/api/applications', {
    data: {
      company: `Docked ${testInfo.project.name} ${testInfo.retry}`,
      jobTitle: 'Engineer',
      status: 'interviewing',
    },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  for (const interviewType of ['coding', 'system_design']) {
    const round = await page.request.post(`/api/applications/${id}/rounds`, {
      data: { interviewType },
    });

    expect(round.status()).toBe(201);

    // SAFETY: a 201 from POST …/rounds is the contract's Round, which has an id.
    const { id: roundId } = (await round.json()) as { id: string };

    for (const title of ['Practise one', 'Practise two', 'Practise three']) {
      const task = await page.request.post(`/api/applications/${id}/rounds/${roundId}/prep-tasks`, {
        data: { title },
      });

      expect(task.status()).toBe(201);
    }
  }

  // A short window, so the panel's bottom edge falls among the page's controls.
  const viewport = page.viewportSize();

  await page.setViewportSize({ width: viewport?.width ?? 1280, height: 480 });
  await page.goto(`/applications/${id}`);
  await showTheme(page, 'fantasy');

  const dock = page.getByRole('contentinfo');
  const main = page.getByRole('main');

  await expect(dock.getByRole('button', { name: 'New quest' })).toBeVisible();

  const dockTop = (await dock.boundingBox())?.y;

  if (dockTop === undefined) throw new Error('The dock isn’t shown');

  // Every control in the page panel, in Tab order: each one focused ends above the dock.
  await main.getByRole('heading', { level: 2 }).first().focus();

  let scrolled = false;

  for (let step = 0; step < 100; step++) {
    await page.keyboard.press('Tab');

    const focused = page.locator(':focus');

    if (!(await main.evaluate((panel) => panel.contains(document.activeElement)))) break;

    const box = await focused.boundingBox();

    expect(box, 'a focused control is on screen').not.toBeNull();
    expect(
      (box?.y ?? 0) + (box?.height ?? 0),
      `${await focused.evaluate((element) => element.outerHTML.slice(0, 80))} ends above the dock`,
    ).toBeLessThanOrEqual(dockTop);

    scrolled ||= await main.evaluate((panel) =>
      [...panel.querySelectorAll('*')].some((element) => element.scrollTop > 0),
    );
  }

  // The panel had to scroll, so the last controls were at its bottom edge, under the dock.
  expect(scrolled).toBe(true);
  await expect(dock.getByRole('button', { name: 'New quest' })).toBeFocused();
});

test('after a scan in every Theme, a page shown in Fantasy is back in Fantasy', async ({
  page,
}) => {
  await page.goto('/');
  await showTheme(page, 'fantasy');
  await expectAccessible(page);

  // Put back from the rewritten session read, not the account's own Corporate.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'fantasy');
  await expect(
    page.getByRole('contentinfo').getByRole('button', { name: 'New quest' }),
  ).toBeVisible();
});
