// Covers: applications, personas
import type { APIResponse } from '@playwright/test';
import { Schema } from 'effect';
import { INTERVIEW_TYPES } from '@roundtable/contract';
import { en } from '../src/modules/applications/en';
import { checkLooks, expect, signUp, test } from './support';

const DAY = 24 * 60 * 60_000;

/** What the test reads of anything the API answers with an id: an Application, a Persona. */
const WithId = Schema.Struct({ id: Schema.String });

/** What the test reads of the Archetypes. */
const Archetypes = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    skillIds: Schema.Array(Schema.String),
    retired: Schema.Boolean,
  }),
);

/** What the test reads of the Skill tree: the contract's `SkillNode`s, in part. */
const Tree = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    inherited: Schema.Boolean,
    available: Schema.Boolean,
    interviewTypes: Schema.Array(Schema.String),
  }),
);

/** What the test reads of a Round. */
const Rounds = Schema.Array(Schema.Struct({ skillIds: Schema.Array(Schema.String) }));

/** An answer's JSON, read as `schema`, once its status is `status`. */
async function body<S extends Schema.Top & { readonly DecodingServices: never }>(
  response: APIResponse,
  status: number,
  schema: S,
): Promise<S['Type']> {
  expect(response.status(), await response.text()).toBe(status);

  return Schema.decodeUnknownSync(schema)(await response.json());
}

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

test.describe('a Round’s Skills', () => {
  // Basing a Persona on an Archetype and hiding one of its Skills change what every later attempt
  // would see, so this signs up an account of its own, as skill-pages.spec.ts does.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('Add round picks the Persona’s one Skill for the type; Edit round keeps one no longer available', async ({
    page,
  }, testInfo) => {
    await signUp(page, {
      name: 'Rounds Test',
      email: `round-skills-${testInfo.project.name}-${testInfo.retry}-${Date.now()}@example.com`,
    });

    // A Persona based on an Archetype, through the API, so it inherits Skills the files say which
    // Interview types test.
    const archetypes = await body(await page.request.get('/api/archetypes'), 200, Archetypes);
    const archetype = archetypes.find((each) => !each.retired && each.skillIds.length >= 2);

    if (!archetype) throw new Error('No Archetype has two Skills');

    const { id: personaId } = await body(
      await page.request.post('/api/personas', {
        data: { name: 'Backend engineer', archetypeIds: [archetype.id] },
      }),
      201,
      WithId,
    );

    const tree = await body(await page.request.get('/api/skills/tree'), 200, Tree);
    const own = tree.filter((node) => node.inherited && node.available);

    // An Interview type that tests exactly one of the Persona's Skills.
    const type = INTERVIEW_TYPES.find(
      (each) => own.filter((node) => node.interviewTypes.includes(each)).length === 1,
    );

    const skill = own.find((node) => type !== undefined && node.interviewTypes.includes(type));

    if (!type || !skill) throw new Error('No Interview type tests exactly one of its Skills');

    const typeLabel = en.interviewType[type];
    const roundName = `${typeLabel} 1`;

    const { id } = await body(
      await page.request.post('/api/applications', {
        data: {
          company: 'Vandelay',
          jobTitle: 'Backend Engineer',
          status: 'interviewing',
          personaId,
        },
      }),
      201,
      WithId,
    );

    await page.goto(`/applications/${id}`);

    // Add round, beside the Rounds heading (the Next step offers one too). Fantasy calls a Round a
    // trial.
    const rounds = page.getByRole('region', { name: /^(Rounds|Trials)$/ });
    const addDialog = page.getByRole('dialog', { name: /^Add a (round|trial)$/ });
    const skills = addDialog.getByRole('group', { name: 'Skills it tests' });

    const openAdd = async () => {
      await rounds.getByRole('button', { name: /^Add (round|trial)$/ }).click();
      await addDialog.getByRole('combobox', { name: 'Interview type' }).click();
      await page.getByRole('option', { name: typeLabel, exact: true }).click();
      await expect(
        skills
          .getByRole('group', { name: `Backend engineer: ${typeLabel}` })
          .getByRole('checkbox', { name: skill.name, exact: true }),
      ).toBeChecked();
    };

    await openAdd();
    await checkLooks(page, testInfo, 'add-round-skill-picker', openAdd);
    // The Theme checkLooks showed last stays, so names match either.
    await addDialog.getByRole('button', { name: /^Add (round|trial)$/ }).click();
    await expect(addDialog).toBeHidden();

    // The open Round lists it, linked to its page.
    const shown = page.getByRole('list', { name: 'Skills it tests' });

    await expect(shown.getByRole('link')).toHaveText([skill.name]);
    await checkLooks(page, testInfo, 'round-with-skills');
    await shown.getByRole('link', { name: skill.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/skills/${skill.id}$`));
    await expect(
      page.getByRole('heading', { name: skill.name, level: 2, exact: true }),
    ).toBeFocused();

    // The Persona hides it, so it's no longer available: Edit round still lists it, ticked and
    // marked.
    await body(
      await page.request.put(`/api/personas/${personaId}/hidden-skills/${skill.id}`, {
        data: { confirmed: true },
      }),
      200,
      WithId,
    );

    await page.goto(`/applications/${id}`);

    const editDialog = page.getByRole('dialog', { name: `Edit ${roundName}` });
    const marked = `${skill.name} (not available)`;

    const unavailable = editDialog
      .getByRole('group', { name: 'No longer available' })
      .getByRole('checkbox', { name: marked });

    const longName = 'Frontend system design';
    const longBox = editDialog.getByRole('checkbox', { name: longName, exact: true });
    const longToggle = editDialog.getByRole('button', { name: `Subskills of ${longName}` });

    const openEdit = async () => {
      await page
        .getByRole('button', { name: new RegExp(`^Edit (round|trial) ${roundName}$`) })
        .click();
      await expect(unavailable).toBeChecked();

      // A long name wraps at phone width; its Subskills toggle stays beside the box, never under
      // it. In every Theme, and in its own font: a fallback may be narrow enough not to wrap.
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await expect
        .poll(async () => {
          const [left, right] = [await longBox.boundingBox(), await longToggle.boundingBox()];

          if (left === null || right === null) return false;

          return right.y < left.y + left.height && left.y < right.y + right.height;
        })
        .toBe(true);
    };

    await openEdit();
    await checkLooks(page, testInfo, 'edit-round-unavailable-skill', openEdit);

    // Saving another change keeps it; focus goes back to Edit round.
    await editDialog.getByRole('combobox', { name: 'Interview type' }).click();
    await page.getByRole('option', { name: 'Other', exact: true }).click();
    await editDialog.getByRole('button', { name: 'Save' }).click();
    await expect(editDialog).toBeHidden();

    const editOther = page.getByRole('button', { name: /^Edit (round|trial) Other 1$/ });

    await expect(editOther).toBeFocused();
    await expect(shown.getByRole('link')).toHaveText([marked]);

    const [saved] = await body(
      await page.request.get(`/api/applications/${id}/rounds`),
      200,
      Rounds,
    );

    expect(saved?.skillIds).toEqual([skill.id]);

    // And it can be unticked.
    await editOther.click();

    const otherDialog = page.getByRole('dialog', { name: 'Edit Other 1' });

    await otherDialog.getByRole('checkbox', { name: marked }).click();
    await otherDialog.getByRole('button', { name: 'Save' }).click();
    await expect(otherDialog).toBeHidden();
    await expect(shown).toHaveCount(0);
  });
});
