// Covers: applications, personas
import type { Page } from '@playwright/test';
import { checkLooks, expect, test } from './support';

const MS_PER_DAY = 86_400_000;

/** Adds an application through the API with the signed-in user's cookies, as the pages would. */
async function addApplication(page: Page, company: string, status: 'saved' | 'interviewing') {
  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Engineer', status },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  return ((await created.json()) as { id: string }).id;
}

test('takes a saved Application from no Persona to applied', async ({ page }, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's (the database is
  // reset per run, not per attempt, and every test shares one user).
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Stepper ${suffix}`;
  const company = `Tyrell ${suffix}`;
  const persona = await page.request.post('/api/personas', { data: { name: personaName } });

  expect(persona.status()).toBe(201);

  const id = await addApplication(page, company, 'saved');

  await page.goto(`/applications/${id}`);

  const heading = page.getByRole('heading', { name: company });
  const step = page.getByRole('region', { name: 'Next step' });
  const status = page.getByRole('button', { name: /^Status: / });

  await expect(status).toHaveText('Status: Saved');
  await expect(step.getByRole('combobox', { name: 'Persona' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await checkLooks(page, testInfo, 'application-saved');

  // Pick a Persona, whose resume isn't written yet.
  await step.getByRole('combobox', { name: 'Persona' }).click();
  await page.getByRole('option', { name: personaName, exact: true }).click();
  await expect(step.getByText('Your persona has no resume yet.')).toBeVisible();
  await expect(heading).toBeFocused();

  // Write it.
  await step.getByRole('link', { name: 'Write your resume' }).click();
  await page.getByRole('textbox', { name: 'Resume' }).fill('# Ada Lovelace');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await page.goto(`/applications/${id}`);

  // Send it as it is.
  await step.getByRole('button', { name: 'Submit without tailoring' }).click();
  await expect(step.getByRole('button', { name: 'I applied' })).toBeVisible();
  await expect(heading).toBeFocused();

  await step.getByRole('button', { name: 'I applied' }).click();
  await expect(status).toHaveText('Status: Applied');
  await expect(step.getByRole('button', { name: 'Add round' })).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByRole('region', { name: 'Resume' }).getByRole('listitem')).toHaveText([
    `Resume v1 · ${personaName}`,
  ]);
});

test('records an Application sent on an earlier day', async ({ page }, testInfo) => {
  const company = `Weyland ${testInfo.project.name} ${testInfo.retry}`;
  const id = await addApplication(page, company, 'saved');

  await page.goto(`/applications/${id}`);

  const step = page.getByRole('region', { name: 'Next step' });
  const dialog = page.getByRole('dialog', { name: 'When did you apply?' });
  const day = dialog.getByLabel('Applied on');

  await expect(step.getByText('Loading…')).toHaveCount(0);
  await step.getByRole('button', { name: 'I already applied' }).click();

  // The field's own error, not the browser's.
  await day.fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Enter the day you applied.')).toBeVisible();

  const earlier = new Date(Date.now() - 30 * MS_PER_DAY).toISOString().slice(0, 10);

  await day.fill(earlier);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  // As the browser writes that day.
  const shown = await page.evaluate(
    (date) => new Date(`${date}T12:00`).toLocaleDateString(),
    earlier,
  );

  await expect(page.getByText(`Applied ${shown}`)).toBeVisible();
  await expect(page.getByRole('heading', { name: company })).toBeFocused();
});

test('rates a finished Round, prepares for the next, and closes from the status menu', async ({
  page,
}, testInfo) => {
  const company = `Cyberdyne ${testInfo.project.name} ${testInfo.retry}`;
  const id = await addApplication(page, company, 'interviewing');

  for (const [interviewType, days] of [
    ['recruiter_screen', -1],
    ['coding', 2],
  ] as const) {
    const round = await page.request.post(`/api/applications/${id}/rounds`, {
      data: {
        interviewType,
        startsAt: new Date(Date.now() + days * MS_PER_DAY).toISOString(),
        durationMinutes: 45,
      },
    });

    expect(round.status()).toBe(201);
  }

  await page.goto(`/applications/${id}`);

  const heading = page.getByRole('heading', { name: company });
  const step = page.getByRole('region', { name: 'Next step' });
  const prep = page.getByRole('region', { name: 'Coding 1 prep' });

  await expect(step.getByText('How did Recruiter screen 1 go?')).toBeVisible();
  await expect(step.getByText(/^Next: Coding 1, /)).toBeVisible();
  await checkLooks(page, testInfo, 'application-interviewing');

  // The next Round's Prep, further down the page.
  await step.getByRole('link', { name: 'Go to its prep' }).click();
  await expect(prep).toBeFocused();
  await expect(prep).toBeInViewport();

  await step.getByRole('button', { name: 'Rate Recruiter screen 1' }).click();

  const rating = page.getByRole('alertdialog', { name: /Recruiter screen 1/ });

  await rating.getByRole('textbox').fill('Went well');
  await rating.getByRole('button', { name: 'Save' }).click();
  await expect(rating).toBeHidden();
  await expect(heading).toBeFocused();

  await step.getByRole('button', { name: 'Prepare for Coding 1' }).click();
  await expect(prep).toBeFocused();
  await expect(prep).toBeInViewport();

  // Closed from the menu: no step is left.
  const status = page.getByRole('button', { name: /^Status: / });

  await status.click();
  await page.getByRole('menuitemradio', { name: 'Rejected' }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(status).toHaveText('Status: Rejected');
  await expect(step).toHaveCount(0);
  await checkLooks(page, testInfo, 'application-closed');
});
