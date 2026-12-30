// Covers: personas
import type { APIResponse, Page } from '@playwright/test';
import { Schema } from 'effect';
import { checkLooks, expect, signUp, test } from './support';

// The Skills page and a Skill's page (ADR-0138's tree). Matching a Skill and basing a Persona on an
// Archetype change what every later attempt would see, so this test signs up an account of its own,
// as theme.spec.ts does, rather than sharing `auth.setup.ts`'s.
test.use({ storageState: { cookies: [], origins: [] } });

/** What the test reads of anything the API answers with an id: a Skill, a Persona. */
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
    subskills: Schema.Array(
      Schema.Struct({ inherited: Schema.Boolean, available: Schema.Boolean }),
    ),
  }),
);

/** An answer's JSON, read as `schema`, once its status is `status`. */
async function body<S extends Schema.Top & { readonly DecodingServices: never }>(
  response: APIResponse,
  status: number,
  schema: S,
): Promise<S['Type']> {
  expect(response.status(), await response.text()).toBe(status);

  return Schema.decodeUnknownSync(schema)(await response.json());
}

/** Adds a Skill of the user's own through the API, with the page's cookies, and answers its id. */
async function addSkill(page: Page, name: string) {
  const { id } = await body(
    await page.request.post('/api/skills', { data: { name } }),
    201,
    WithId,
  );

  return id;
}

test('lists Skills, and a Skill’s page shows inherited, own, matched and unavailable ones', async ({
  page,
}, testInfo) => {
  await signUp(page, {
    name: 'Skills Test',
    email: `skills-${testInfo.project.name}-${testInfo.retry}-${Date.now()}@example.com`,
  });

  // A Persona based on an Archetype, so it inherits Skills: through the API, to get here quickly
  // (persona-archetypes.spec.ts chooses one on the page).
  const archetypes = await body(await page.request.get('/api/archetypes'), 200, Archetypes);
  const archetype = archetypes.find((each) => !each.retired && each.skillIds.length >= 3);

  if (!archetype) throw new Error('No Archetype has three Skills');

  const { id: personaId } = await body(
    await page.request.post('/api/personas', {
      data: { name: 'Backend engineer', archetypeIds: [archetype.id] },
    }),
    201,
    WithId,
  );

  const tree = await body(await page.request.get('/api/skills/tree'), 200, Tree);
  const inherited = tree.filter((skill) => skill.inherited && skill.available);

  // One with an inherited subskill to match a subskill of the user's to; then any two others.
  const shown = inherited.find((skill) =>
    skill.subskills.some((sub) => sub.inherited && sub.available),
  );

  const [target, hidden] = inherited.filter((skill) => skill !== shown);

  if (!shown || !target || !hidden) throw new Error('The Archetype gave too few Skills');

  // The Persona hides one, which none then has: it's unavailable, still on its page.
  await body(
    await page.request.put(`/api/personas/${personaId}/hidden-skills/${hidden.id}`, {
      data: { confirmed: true },
    }),
    200,
    WithId,
  );

  // Skills of the user's own: one to match, and one archived.
  const scaling = await addSkill(page, 'Scaling');
  const leadership = await addSkill(page, 'Leadership');

  await body(
    await page.request.patch(`/api/skills/${leadership}`, { data: { archived: true } }),
    200,
    WithId,
  );

  // The Skills page: every available Skill, the archived one in a closed section.
  await page.goto('/skills');

  const skills = page.getByRole('list', { name: 'Skills' });
  const toggle = page.getByRole('button', { name: 'Archived (1)' });

  await expect(page.getByRole('heading', { name: 'Skills', level: 2 })).toBeVisible();
  await expect(skills.getByRole('link', { name: shown.name, exact: true })).toBeVisible();
  await expect(skills.getByRole('link', { name: 'Scaling' })).toBeVisible();
  await expect(page.getByRole('link', { name: hidden.name, exact: true })).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  const expand = async () => {
    await toggle.click();
    await expect(page.getByRole('link', { name: 'Leadership' })).toBeVisible();
  };

  await expand();
  await checkLooks(page, testInfo, 'skills-page-archived', expand);

  // New skill, from the keyboard: added, listed, and focus back on New skill.
  const newSkillButton = page.getByRole('button', { name: 'New skill' });
  const newSkill = page.getByRole('dialog', { name: 'New skill' });
  const nameField = newSkill.getByRole('textbox', { name: 'Skill name' });

  const openNewSkill = async () => {
    await newSkillButton.focus();
    await page.keyboard.press('Enter');
    await expect(nameField).toBeFocused();
  };

  await openNewSkill();
  await checkLooks(page, testInfo, 'new-skill-dialog', openNewSkill);
  await nameField.fill('Mentoring');
  await nameField.press('Enter');
  await expect(newSkill).toBeHidden();
  await expect(skills.getByRole('link', { name: 'Mentoring' })).toBeVisible();
  await expect(newSkillButton).toBeFocused();

  // An inherited Skill's page, from its link: its heading takes focus.
  await skills.getByRole('link', { name: shown.name, exact: true }).click();
  await expect(page).toHaveURL(/\/skills\/[0-9a-f-]{36}$/);

  const heading = page.getByRole('heading', { name: shown.name, level: 2, exact: true });

  await expect(heading).toBeFocused();
  await expect(page.getByRole('link', { name: 'Back to my skills' })).toBeVisible();

  // A subskill of the user's own, under it.
  await page.getByRole('button', { name: 'Add subskill' }).click();

  const newSubskill = page.getByRole('dialog', { name: `New subskill of ${shown.name}` });

  await newSubskill.getByRole('textbox', { name: 'Subskill name' }).fill('My notes');
  await newSubskill.getByRole('button', { name: 'Add subskill' }).click();
  await expect(newSubskill).toBeHidden();

  const subskills = page.getByRole('list', { name: 'Subskills' });

  await expect(subskills.getByRole('listitem').filter({ hasText: 'My notes' })).toBeVisible();
  await checkLooks(page, testInfo, 'skill-page-inherited-and-own');

  // "Same as…" for it, from the keyboard: Save sends focus to the heading, as its button goes.
  const sameAs = page.getByRole('button', { name: 'My notes: same as…' });
  const sameAsDialog = page.getByRole('alertdialog', { name: 'My notes: same as…' });

  const openSameAs = async () => {
    await sameAs.focus();
    await page.keyboard.press('Enter');
    await expect(sameAsDialog.getByRole('combobox', { name: 'Ready-made subskill' })).toBeVisible();
  };

  await openSameAs();
  await checkLooks(page, testInfo, 'same-as-dialog', openSameAs);
  await sameAsDialog.getByRole('button', { name: 'Save' }).click();
  await expect(sameAsDialog).toBeHidden();
  await expect(page.getByText('Same as your subskill “My notes”')).toBeVisible();
  await expect(sameAs).toHaveCount(0);
  await expect(heading).toBeFocused();

  // Undo, at once, from the keyboard: back as it was, and focus on the heading again.
  await page.getByRole('button', { name: 'Undo the match of My notes' }).focus();
  await page.keyboard.press('Enter');
  await expect(sameAs).toBeVisible();
  await expect(page.getByText('Same as your subskill “My notes”')).toHaveCount(0);
  await expect(heading).toBeFocused();

  // A Skill of the user's matched to an inherited one: its page shows it as that one.
  await page.goto(`/skills/${scaling}`);
  await expect(page.getByRole('heading', { name: 'Scaling', level: 2 })).toBeFocused();
  await page.getByRole('button', { name: 'Same as…' }).click();

  const matchDialog = page.getByRole('alertdialog', { name: 'Scaling: same as…' });

  await matchDialog.getByRole('combobox', { name: 'Ready-made skill' }).click();
  await page.getByRole('option', { name: target.name, exact: true }).click();
  await matchDialog.getByRole('button', { name: 'Save' }).click();
  await expect(matchDialog).toBeHidden();

  await expect(
    page.getByRole('heading', { name: target.name, level: 2, exact: true }),
  ).toBeFocused();
  await expect(page.getByText('Same as your skill “Scaling”')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rename' })).toHaveCount(0);
  await checkLooks(page, testInfo, 'skill-page-matched');

  // The Skill the Persona hides: none has it now, so it says so and takes nothing new.
  await page.goto(`/skills/${hidden.id}`);
  await expect(
    page.getByRole('heading', { name: hidden.name, level: 2, exact: true }),
  ).toBeVisible();
  await expect(page.getByText('None of your personas has this skill now.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add subskill' })).toHaveCount(0);
  await checkLooks(page, testInfo, 'skill-page-unavailable');
});
