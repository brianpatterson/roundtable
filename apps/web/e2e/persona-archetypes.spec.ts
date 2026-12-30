// Covers: personas
import type { APIResponse, Page } from '@playwright/test';
import { Schema } from 'effect';
import { checkLooks, expect, signUp, test } from './support';

// A Persona based on an Archetype (ADR-0138): the New persona dialog's boxes, the names the page
// asks about, and hiding. Matching a Skill and basing a Persona on an Archetype change what every
// later attempt would see, so this test signs up an account of its own, as skill-pages.spec.ts does.
test.use({ storageState: { cookies: [], origins: [] } });

/** What the test reads of the Archetypes. */
const Archetypes = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    skillIds: Schema.Array(Schema.String),
    retired: Schema.Boolean,
  }),
);

/** What the test reads of the Skill tree: the contract's `SkillNode`s, in part. */
const Tree = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    subskills: Schema.Array(Schema.Struct({ name: Schema.String, inherited: Schema.Boolean })),
  }),
);

const WithId = Schema.Struct({ id: Schema.String });

/** An answer's JSON, read as `schema`, once its status is `status`. */
async function body<S extends Schema.Top & { readonly DecodingServices: never }>(
  response: APIResponse,
  status: number,
  schema: S,
): Promise<S['Type']> {
  expect(response.status(), await response.text()).toBe(status);

  return Schema.decodeUnknownSync(schema)(await response.json());
}

/** Whether focus is on something other than the page's body: it wasn't lost with what had it. */
const focusKept = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);

test('bases a Persona on an Archetype, matches a Skill of the same name, and hides a subskill', async ({
  page,
}, testInfo) => {
  await signUp(page, {
    name: 'Archetypes Test',
    email: `archetypes-${testInfo.project.name}-${testInfo.retry}-${Date.now()}@example.com`,
  });

  // An Archetype with two Skills, one of them with inherited subskills to hide.
  const archetypes = await body(await page.request.get('/api/archetypes'), 200, Archetypes);
  const tree = await body(await page.request.get('/api/skills/tree'), 200, Tree);

  const held = (archetype: (typeof archetypes)[number]) =>
    tree.filter((node) => archetype.skillIds.includes(node.id));

  const archetype = archetypes.find((each) => !each.retired && held(each).length >= 2);

  if (!archetype) throw new Error('No Archetype has two Skills');

  const withSubskills = held(archetype).find((node) => node.subskills.some((sub) => sub.inherited));
  const same = held(archetype).find((node) => node !== withSubskills);
  const subskill = withSubskills?.subskills.find((sub) => sub.inherited);

  if (!withSubskills || !same || !subskill) throw new Error('The Archetype gave too few Skills');

  // A Skill of my own with the name of one the Archetype holds.
  await body(await page.request.post('/api/skills', { data: { name: same.name } }), 201, WithId);

  // New persona, based on the Archetype.
  await page.goto('/personas');
  await page.getByRole('button', { name: 'New persona' }).click();

  const newPersona = page.getByRole('dialog', { name: 'New persona' });

  await newPersona.getByRole('textbox', { name: 'Persona name' }).fill('Frontend');
  await newPersona
    .getByRole('group', { name: 'Based on' })
    .getByRole('checkbox', { name: archetype.name })
    .click();
  await newPersona.getByRole('button', { name: 'Add persona' }).click();
  await expect(newPersona).toBeHidden();
  await expect(page).toHaveURL(/\/personas\/[0-9a-f-]{36}$/);

  // Its page asks about the name they share, once.
  const matching = page.getByRole('alertdialog', {
    name: `Is your “${same.name}” the same as “${same.name}”?`,
  });

  const settleNames = page.getByRole('button', { name: 'Settle names' });

  await expect(matching).toBeVisible();
  await expect(matching.getByRole('textbox', { name: 'New name for yours' })).toHaveValue(
    same.name,
  );

  // Each look reloads the page, which then only says so: its button asks again.
  const reopenMatching = async () => {
    await settleNames.click();
    await expect(matching).toBeVisible();
  };

  await checkLooks(page, testInfo, 'persona-matching-dialog', reopenMatching);

  // They're the same: nothing is left to settle.
  await matching.getByRole('button', { name: 'Same skill' }).click();
  await expect(matching).toBeHidden();
  await expect(settleNames).toHaveCount(0);

  const inherited = page.getByRole('list', { name: 'From its archetypes' });

  await expect(inherited.getByRole('link', { name: same.name, exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Based on' })).toBeVisible();
  await checkLooks(page, testInfo, 'persona-page-based-on');

  // Hide a subskill, from the keyboard: it moves to the closed Hidden section, and focus stays.
  const hide = inherited
    .getByRole('list', { name: `Subskills of ${withSubskills.name}`, exact: true })
    .getByRole('button', { name: `Hide ${subskill.name}`, exact: true });

  const hiddenToggle = page.getByRole('button', { name: 'Hidden (1)' });

  await hide.focus();
  await page.keyboard.press('Enter');
  await expect(hiddenToggle).toBeVisible();
  await expect(hide).toHaveCount(0);
  await focusKept(page);

  // Show it again, from the Hidden section.
  await expect(hiddenToggle).toHaveAttribute('aria-expanded', 'false');
  await hiddenToggle.click();

  const show = page.getByRole('button', {
    name: `Show ${withSubskills.name}: ${subskill.name}`,
    exact: true,
  });

  await show.focus();
  await page.keyboard.press('Enter');
  await expect(hiddenToggle).toHaveCount(0);
  await expect(hide).toBeVisible();
  await focusKept(page);

  // A subskill of my own under the Skill with subskills: hiding that Skill would lose it, so the
  // page asks first, naming it, and Cancel leaves the Skill as it was.
  await body(
    await page.request.post('/api/skills', {
      data: { name: 'My notes', parentId: withSubskills.id },
    }),
    201,
    WithId,
  );
  await page.reload();

  const hideSkill = inherited.getByRole('button', {
    name: `Hide ${withSubskills.name}`,
    exact: true,
  });

  const losing = page.getByRole('alertdialog', {
    name: 'Leave some of your own skills unavailable?',
  });

  const openLosing = async () => {
    await hideSkill.click();
    await expect(losing.getByRole('list', { name: 'Subskills' })).toHaveText('My notes');
  };

  await openLosing();
  await checkLooks(page, testInfo, 'loses-own-items-dialog', openLosing);
  await losing.getByRole('button', { name: 'Cancel' }).click();
  await expect(losing).toBeHidden();
  await expect(hideSkill).toBeVisible();
});
