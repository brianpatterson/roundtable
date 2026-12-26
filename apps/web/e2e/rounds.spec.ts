// Covers: applications
import { checkLooks, expect, test } from './support';

const DAY = 24 * 60 * 60_000;

test('opens the Rounds that need something now, and leaves the rest closed', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;

  // Added through the API with the signed-in user's cookies, as the pages would.
  const created = await page.request.post('/api/applications', {
    data: { company: `Vandelay ${suffix}`, jobTitle: 'Backend Engineer', status: 'interviewing' },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  const addRound = async (interviewType: string, days: number) => {
    const added = await page.request.post(`/api/applications/${id}/rounds`, {
      data: {
        interviewType,
        startsAt: new Date(Date.now() + days * DAY).toISOString(),
        durationMinutes: 45,
      },
    });

    expect(added.status()).toBe(201);

    // SAFETY: a 201 from POST …/rounds is the contract's Round, which has an id.
    return `/api/applications/${id}/rounds/${((await added.json()) as { id: string }).id}`;
  };

  // Adding each passes the finished ones before it, so Hiring manager's Outcome is put back after;
  // Coding hasn't happened, so adding System design leaves it pending (ADR-0133).
  const screen = await addRound('recruiter_screen', -9);
  const manager = await addRound('hiring_manager', -1);
  const coding = await addRound('coding', 2);
  const design = await addRound('system_design', 3);

  const put = async (url: string, data: Record<string, string | number>) =>
    expect((await page.request.put(url, { data })).status()).toBe(200);

  await put(`${screen}/rating`, { selfRating: 4 });
  await put(`${manager}/outcome`, { outcome: 'pending' });

  for (const title of ['Redo the LRU cache problem', 'Practise graph search']) {
    const added = await page.request.post(`${coding}/prep-tasks`, { data: { title } });

    expect(added.status()).toBe(201);
  }

  const tagged = await page.request.post(`${design}/tags`, { data: { tag: 'Kafka' } });

  expect(tagged.ok()).toBe(true);

  await page.goto(`/applications/${id}`);

  const toggle = (name: string) => page.getByRole('button', { name, exact: true });

  await expect(toggle('Recruiter screen 1')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle('Recruiter screen 1')).toHaveAccessibleDescription(/Self-rating: 4 of 5/);
  await expect(toggle('Hiring manager 1')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('group', { name: 'Hiring manager 1 outcome' })).toBeVisible();
  await expect(toggle('Coding 1')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('checkbox', { name: 'Practise graph search' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Coding 1 outcome' })).toBeHidden();
  await expect(toggle('System design 1')).toHaveAttribute('aria-expanded', 'false');
  // The latest first, so those still to come are above the finished ones.
  await expect(page.getByRole('heading', { level: 4, name: / 1$/ })).toHaveText([
    'System design 1',
    'Coding 1',
    'Hiring manager 1',
    'Recruiter screen 1',
  ]);
  await checkLooks(page, testInfo, 'rounds-open-and-closed');

  // Closed by hand, a Round is opened again, with its Prep, by the Next step's link.
  await toggle('Coding 1').click();

  const prep = page.getByRole('region', { name: 'Coding 1 prep, 0 of 2 done' });

  await expect(prep).toBeHidden();
  await page.getByRole('link', { name: 'Go to its prep' }).click();
  await expect(prep).toBeFocused();
  await expect(prep).toBeInViewport();
});
