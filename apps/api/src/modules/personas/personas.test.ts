import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { Effect, Exit, Layer, Schema } from 'effect';
import {
  Archetype,
  ArchetypeNotFound,
  LosesOwnItems,
  MAX_PERSONA_ARCHETYPES,
  MAX_PERSONA_SKILLS,
  Persona,
  PersonaNotFound,
  SkillArchived,
  SkillNode,
  SkillNotFound,
  TooManyPersonaSkills,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { users } from '../identity/index.js';
import { Archetypes } from './archetypes.js';
import { ARCHETYPE_FILES } from './archetypes/index.js';
import { Personas } from './index.js';
import { personaArchetypes, personaHiddenSkills, personaSkills, skills } from './schema.js';

const t = setupTestApp();
let cookie: string;
let userId: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({
    cookie,
    user: { id: userId },
  } = await signUp(t));
});

afterAll(() => t.close());

// Responses as they arrive on the wire: dates are still ISO 8601 strings.
type PersonaJson = typeof Persona.Encoded;

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

const create = (name: Json, as = cookie, archetypeIds?: Json) =>
  request(
    'POST',
    '/api/personas',
    archetypeIds === undefined ? { name } : { name, archetypeIds },
    as,
  );

async function created(name: string, archetypeIds?: readonly string[], as = cookie) {
  const res = await create(name, as, archetypeIds === undefined ? undefined : [...archetypeIds]);

  expect(res.statusCode).toBe(201);

  return res.json<PersonaJson>();
}

/** The `index`th of `items`; the test fails if there isn't one. */
function nth<A>(items: readonly A[], index: number): A {
  const item = items[index];

  if (item === undefined) throw new Error(`no item at ${index}`);

  return item;
}

// The real files, picked by position, never by a name the owner may edit.
const FIRST = nth(ARCHETYPE_FILES.archetypes, 0);
const SECOND = nth(ARCHETYPE_FILES.archetypes, 1);

/** The file's Skill `id`. */
const fileSkill = (id: string) => {
  const found = ARCHETYPE_FILES.skills.find((each) => each.id === id);

  if (found === undefined) throw new Error(`no Skill ${id} in the files`);

  return found;
};

/** A Skill of `archetype`'s that `other` doesn't hold, and its first subskill. */
const onlyIn = (archetype: typeof FIRST, other: typeof FIRST) => {
  const id = archetype.skillIds.find((each) => !other.skillIds.includes(each)) ?? '';

  return { skill: fileSkill(id), subskill: nth(fileSkill(id).subskills, 0) };
};

const setArchetypes = (id: string, payload: Json, as = cookie) =>
  request('PUT', `/api/personas/${id}/archetypes`, payload, as);

const hide = (id: string, skillId: string, payload: Json = {}, as = cookie) =>
  request('PUT', `/api/personas/${id}/hidden-skills/${skillId}`, payload, as);

const show = (id: string, skillId: string, as = cookie) =>
  request('DELETE', `/api/personas/${id}/hidden-skills/${skillId}`, undefined, as);

const tree = async (as = cookie) => {
  const res = await request('GET', '/api/skills/tree', undefined, as);

  return Schema.decodeUnknownSync(Schema.Array(SkillNode))(res.json());
};

const patch = (id: string, payload: Json, as = cookie) =>
  request('PATCH', `/api/personas/${id}`, payload, as);

const addSkill = (id: string, skillId: string, as = cookie) =>
  request('POST', `/api/personas/${id}/skills`, { skillId }, as);

const removeSkill = (id: string, skillId: string, as = cookie) =>
  request('DELETE', `/api/personas/${id}/skills/${skillId}`, undefined, as);

/** A Skill of the user's, through the skill library's own endpoint. */
async function skill(name: string, as = cookie) {
  const res = await request('POST', '/api/skills', { name }, as);

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

const archiveSkill = (id: string) => request('PATCH', `/api/skills/${id}`, { archived: true });

/** An error response, decoded as the typed client decodes it. */
const decodedError = (res: InjectResponse) =>
  Schema.decodeUnknownSync(
    Schema.Union([
      PersonaNotFound,
      TooManyPersonaSkills,
      SkillArchived,
      SkillNotFound,
      ArchetypeNotFound,
      LosesOwnItems,
    ]),
  )(res.json());

const expectError = (res: InjectResponse, status: number, error: Schema.Top) => {
  expect(res.statusCode).toBe(status);
  expect(Schema.is(error)(decodedError(res))).toBe(true);
};

const list = async (as = cookie) =>
  (await request('GET', '/api/personas', undefined, as)).json<PersonaJson[]>();

// The Library rules a Persona shares with Skills (names, the limit, archiving, another user's) are
// in library.test.ts. These are what a Persona answers with beyond them: its Skills.
describe('a Persona as the Library answers it', () => {
  it('lists each with its Skills', async () => {
    const sql = await skill('SQL');
    const backend = await created('Backend engineer');
    await created('data engineer');

    await addSkill(backend.id, sql);

    const personaList = await list();

    expect(personaList.map((p) => p.skillIds)).toEqual([[sql], []]);
    expect(() => Schema.decodeSync(Schema.Array(Persona))(personaList)).not.toThrow();
  });

  it('answers a change with its Skills', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    await addSkill(persona.id, sql);

    expect((await patch(persona.id, { name: 'Backend' })).json<PersonaJson>().skillIds).toEqual([
      sql,
    ]);
  });
});

describe('a Persona’s Skills', () => {
  it('adds an active Skill of the user’s: 200 with the Persona', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    const res = await addSkill(persona.id, sql);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ...persona,
      skillIds: [sql],
      allSkills: [{ id: sql, inherited: false, subskillIds: [] }],
    });
    expect((await list())[0]?.skillIds).toEqual([sql]);
  });

  it('adds a Skill it has already as a no-op', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    await addSkill(persona.id, sql);

    const res = await addSkill(persona.id, sql);

    expect(res.statusCode).toBe(200);
    expect(res.json<PersonaJson>().skillIds).toEqual([sql]);
  });

  it('refuses an archived Skill it doesn’t have: 409 SkillArchived', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    await archiveSkill(sql);

    const res = await addSkill(persona.id, sql);

    expect(res.statusCode).toBe(409);
    expect(Schema.is(SkillArchived)(decodedError(res))).toBe(true);
    expect((await list())[0]?.skillIds).toEqual([]);
  });

  it('refuses a subskill, archived or not: 404 SkillNotFound, and removing one is a no-op', async () => {
    const persona = await created('Backend engineer');
    const design = await skill('System design');
    const subskill = await request('POST', '/api/skills', { name: 'Caching', parentId: design });
    const caching = subskill.json<{ id: string }>().id;
    const archived = await request('POST', '/api/skills', { name: 'Queues', parentId: design });
    const queues = archived.json<{ id: string }>().id;

    await archiveSkill(queues);

    for (const res of [await addSkill(persona.id, caching), await addSkill(persona.id, queues)]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(SkillNotFound)(decodedError(res))).toBe(true);
    }

    const removed = await removeSkill(persona.id, caching);

    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual(persona);
    expect((await list())[0]?.skillIds).toEqual([]);
  });

  it('keeps an archived Skill it has, and adding it again changes nothing', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    await addSkill(persona.id, sql);
    await archiveSkill(sql);

    expect((await list())[0]?.skillIds).toEqual([sql]);

    const again = await addSkill(persona.id, sql);

    expect(again.statusCode).toBe(200);
    expect(again.json<PersonaJson>().skillIds).toEqual([sql]);
  });

  it(`refuses a Skill past ${MAX_PERSONA_SKILLS}: 400 TooManyPersonaSkills`, async () => {
    const persona = await created('Backend engineer');

    const library = await t.db
      .insert(skills)
      .values(Array.from({ length: MAX_PERSONA_SKILLS + 1 }, (_, i) => ({ userId, name: `S${i}` })))
      .returning({ id: skills.id });

    await t.db
      .insert(personaSkills)
      .values(
        library
          .slice(0, MAX_PERSONA_SKILLS)
          .map(({ id }) => ({ personaId: persona.id, skillId: id })),
      );

    const last = library[MAX_PERSONA_SKILLS]?.id ?? '';

    const res = await addSkill(persona.id, last);

    expect(res.statusCode).toBe(400);
    expect(Schema.is(TooManyPersonaSkills)(decodedError(res))).toBe(true);
    expect((await list())[0]?.skillIds).toHaveLength(MAX_PERSONA_SKILLS);
  });

  it('adds only one of two Skills sent at once at the limit, and both of one Skill once', async () => {
    const persona = await created('Backend engineer');

    const library = await t.db
      .insert(skills)
      .values(Array.from({ length: MAX_PERSONA_SKILLS + 1 }, (_, i) => ({ userId, name: `S${i}` })))
      .returning({ id: skills.id });

    const ids = library.map(({ id }) => id);

    const same = await Promise.all([
      addSkill(persona.id, ids[0] ?? ''),
      addSkill(persona.id, ids[0] ?? ''),
    ]);

    expect(same.map((res) => res.statusCode)).toEqual([200, 200]);

    await t.db
      .insert(personaSkills)
      .values(
        ids.slice(1, MAX_PERSONA_SKILLS - 1).map((skillId) => ({ personaId: persona.id, skillId })),
      );

    const results = await Promise.all([
      addSkill(persona.id, ids[MAX_PERSONA_SKILLS - 1] ?? ''),
      addSkill(persona.id, ids[MAX_PERSONA_SKILLS] ?? ''),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 400]);
  });

  it('lists skillIds in Skill name order, ignoring case', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');
    const algorithms = await skill('algorithms');
    const behavioral = await skill('Behavioral stories');

    await addSkill(persona.id, sql);
    await addSkill(persona.id, algorithms);

    const res = await addSkill(persona.id, behavioral);

    expect(res.json<PersonaJson>().skillIds).toEqual([algorithms, behavioral, sql]);

    // Renaming a Skill reorders it.
    await request('PATCH', `/api/skills/${sql}`, { name: 'Architecture' });

    expect((await list())[0]?.skillIds).toEqual([algorithms, sql, behavioral]);
  });

  it('removes a Skill: 200 with the Persona without it', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');
    const algorithms = await skill('Algorithms');

    await addSkill(persona.id, sql);
    await addSkill(persona.id, algorithms);

    const res = await removeSkill(persona.id, sql);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ...persona,
      skillIds: [algorithms],
      allSkills: [{ id: algorithms, inherited: false, subskillIds: [] }],
    });
  });

  it('removes a Skill it doesn’t have as a no-op', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    const res = await removeSkill(persona.id, sql);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(persona);
  });

  it('adds and removes Skills on an archived Persona, and renames it', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    await patch(persona.id, { archived: true });

    expect((await addSkill(persona.id, sql)).json<PersonaJson>().skillIds).toEqual([sql]);
    expect((await removeSkill(persona.id, sql)).json<PersonaJson>().skillIds).toEqual([]);

    const renamed = await patch(persona.id, { name: 'Backend' });

    expect(renamed.statusCode).toBe(200);
    expect(renamed.json<PersonaJson>()).toMatchObject({
      name: 'Backend',
      archivedAt: expect.any(String),
    });
  });

  it('answers 404 PersonaNotFound for another user’s Persona, and leaves it alone', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    await addSkill(persona.id, sql);

    const other = await signUp(t);
    const theirs = await skill('SQL', other.cookie);

    for (const res of [
      await addSkill(persona.id, theirs, other.cookie),
      await removeSkill(persona.id, theirs, other.cookie),
      await removeSkill(persona.id, sql, other.cookie),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(PersonaNotFound)(decodedError(res))).toBe(true);
    }

    expect((await list())[0]?.skillIds).toEqual([sql]);
  });

  it('answers 404 SkillNotFound for another user’s Skill on the user’s Persona', async () => {
    const persona = await created('Backend engineer');
    const other = await signUp(t);
    const theirs = await skill('SQL', other.cookie);

    for (const res of [await addSkill(persona.id, theirs), await removeSkill(persona.id, theirs)]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(SkillNotFound)(decodedError(res))).toBe(true);
    }

    expect((await list())[0]?.skillIds).toEqual([]);
  });

  it('answers 404 for a Skill or Persona that doesn’t exist', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    expect((await addSkill(persona.id, crypto.randomUUID())).statusCode).toBe(404);
    expect((await addSkill(crypto.randomUUID(), sql)).statusCode).toBe(404);
    expect((await removeSkill(crypto.randomUUID(), sql)).statusCode).toBe(404);
  });

  it('answers 400 for a malformed id', async () => {
    const persona = await created('Backend engineer');
    const sql = await skill('SQL');

    expect((await addSkill('not-a-uuid', sql)).statusCode).toBe(400);
    expect((await addSkill(persona.id, 'not-a-uuid')).statusCode).toBe(400);
    expect((await removeSkill('not-a-uuid', sql)).statusCode).toBe(400);
    expect((await removeSkill(persona.id, 'not-a-uuid')).statusCode).toBe(400);
  });
});

describe('the Archetypes', () => {
  it('are listed in the files’ order, each with its Skills and whether it’s retired', async () => {
    const res = await request('GET', '/api/archetypes');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(
      ARCHETYPE_FILES.archetypes.map((archetype) => ({
        id: archetype.id,
        name: archetype.name,
        skillIds: archetype.skillIds,
        retired: archetype.retired === true,
      })),
    );
    expect(() => Schema.decodeUnknownSync(Schema.Array(Archetype))(res.json())).not.toThrow();
  });
});

describe('a Persona based on Archetypes', () => {
  it('is based on those it’s created with, in the files’ order, and has their Skills', async () => {
    const res = await create('Engineer', cookie, [SECOND.id.toUpperCase(), FIRST.id, SECOND.id]);

    expect(res.statusCode).toBe(201);

    const persona = res.json<PersonaJson>();
    const inherited = [...new Set([...FIRST.skillIds, ...SECOND.skillIds])];

    expect(persona.archetypeIds).toEqual([FIRST.id, SECOND.id]);
    expect(persona.hiddenSkillIds).toEqual([]);
    expect(persona.skillIds).toEqual([]);
    expect(persona.allSkills?.map((each) => each.id).sort()).toEqual(inherited.toSorted());
    expect(persona.allSkills).toContainEqual({
      id: nth(FIRST.skillIds, 0),
      inherited: true,
      subskillIds: fileSkill(nth(FIRST.skillIds, 0))
        .subskills.filter((sub) => sub.retired !== true)
        .map((sub) => sub.id),
    });
    expect(() => Schema.decodeUnknownSync(Persona)(persona)).not.toThrow();
  });

  it('lists the Skills it has by name, its own beside inherited ones, and its own as skillIds', async () => {
    const persona = await created('Engineer', [FIRST.id]);
    const sql = await skill('SQL');

    const res = await addSkill(persona.id, sql);
    const all = res.json<PersonaJson>().allSkills ?? [];

    const names = new Map([
      ...ARCHETYPE_FILES.skills.map((each) => [each.id, each.name] as const),
      [sql, 'SQL'],
    ]);

    expect(res.json<PersonaJson>().skillIds).toEqual([sql]);
    expect(all).toContainEqual({ id: sql, inherited: false, subskillIds: [] });
    expect(all.map((each) => names.get(each.id))).toEqual(
      all
        .map((each) => names.get(each.id) ?? '')
        .toSorted((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)),
    );
  });

  it('starts based on none, as Personas from before did', async () => {
    const persona = await created('Engineer');

    expect(persona).toMatchObject({ archetypeIds: [], hiddenSkillIds: [], allSkills: [] });
  });

  it('refuses an id that isn’t an Archetype: 404 ArchetypeNotFound, creating nothing', async () => {
    expectError(await create('Engineer', cookie, [crypto.randomUUID()]), 404, ArchetypeNotFound);
    expect(await list()).toEqual([]);
  });

  it(`takes at most ${MAX_PERSONA_ARCHETYPES} different ids, a repeated one counting once`, async () => {
    const many = Array.from({ length: MAX_PERSONA_ARCHETYPES + 1 }, () => crypto.randomUUID());

    expect((await create('Many', cookie, many)).statusCode).toBe(400);
    expect((await create('Bad', cookie, ['not-a-uuid'])).statusCode).toBe(400);
    expect(
      (
        await create(
          'Repeated',
          cookie,
          Array.from({ length: 30 }, () => FIRST.id),
        )
      ).statusCode,
    ).toBe(201);
  });

  it('replaces its whole set with PUT, and clears it with none', async () => {
    const persona = await created('Engineer', [FIRST.id]);

    const replaced = await setArchetypes(persona.id, { archetypeIds: [SECOND.id] });

    expect(replaced.statusCode).toBe(200);
    expect(replaced.json<PersonaJson>().archetypeIds).toEqual([SECOND.id]);

    const cleared = await setArchetypes(persona.id, { archetypeIds: [] });

    expect(cleared.json<PersonaJson>()).toMatchObject({ archetypeIds: [], allSkills: [] });
  });

  it('refuses an unknown id on PUT, changing nothing', async () => {
    const persona = await created('Engineer', [FIRST.id]);

    expectError(
      await setArchetypes(persona.id, { archetypeIds: [SECOND.id, crypto.randomUUID()] }),
      404,
      ArchetypeNotFound,
    );
    expect((await list())[0]?.archetypeIds).toEqual([FIRST.id]);
  });

  it('makes the files’ Skills available in the tree, which holds them all anyway', async () => {
    const { skill: only } = onlyIn(FIRST, SECOND);
    const before = await tree();

    expect(before.filter((node) => node.inherited)).toHaveLength(ARCHETYPE_FILES.skills.length);
    expect(before.find((node) => node.id === only.id)).toMatchObject({
      name: only.name,
      inherited: true,
      available: false,
      archivedAt: null,
      interviewTypes: only.interviewTypes,
    });

    await created('Engineer', [FIRST.id]);

    expect((await tree()).find((node) => node.id === only.id)?.available).toBe(true);
  });

  it('refuses an inherited Skill as one of the user’s own: 404 SkillNotFound', async () => {
    const persona = await created('Engineer', [FIRST.id]);

    expectError(await addSkill(persona.id, nth(FIRST.skillIds, 0)), 404, SkillNotFound);
  });
});

describe('hiding what a Persona inherits', () => {
  it('hides a Skill and a subskill with PUT and shows them with DELETE, answering the Persona', async () => {
    const { skill: only, subskill } = onlyIn(FIRST, SECOND);
    const persona = await created('Engineer', [FIRST.id]);

    const hiddenSub = await hide(persona.id, subskill.id);

    expect(hiddenSub.statusCode).toBe(200);
    expect(hiddenSub.json<PersonaJson>().hiddenSkillIds).toEqual([subskill.id]);
    expect(
      hiddenSub.json<PersonaJson>().allSkills?.find((each) => each.id === only.id)?.subskillIds,
    ).not.toContain(subskill.id);

    const hidden = await hide(persona.id, only.id, { confirmed: false });

    expect(hidden.json<PersonaJson>().hiddenSkillIds).toEqual([only.id]);
    expect(hidden.json<PersonaJson>().allSkills?.map((each) => each.id)).not.toContain(only.id);
    expect((await tree()).find((node) => node.id === only.id)?.available).toBe(false);

    const shown = await show(persona.id, only.id);

    expect(shown.statusCode).toBe(200);
    expect(shown.json<PersonaJson>().hiddenSkillIds).toEqual([subskill.id]);
  });

  it('refuses an id it doesn’t inherit, and the user’s own Skill: 404 SkillNotFound', async () => {
    const { skill: other } = onlyIn(SECOND, FIRST);
    const persona = await created('Engineer', [FIRST.id]);
    const sql = await skill('SQL');

    for (const id of [other.id, sql, crypto.randomUUID()]) {
      expectError(await hide(persona.id, id), 404, SkillNotFound);
    }

    expect(await t.db.select().from(personaHiddenSkills)).toEqual([]);
  });

  it('shows an id it doesn’t hide as a no-op, whoever’s it is', async () => {
    const persona = await created('Engineer', [FIRST.id]);
    const theirs = await skill('SQL', (await signUp(t)).cookie);

    for (const id of [theirs, crypto.randomUUID()]) {
      const res = await show(persona.id, id);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(persona);
    }
  });

  it('answers 400 for a malformed id', async () => {
    const persona = await created('Engineer', [FIRST.id]);

    expect((await hide(persona.id, 'not-a-uuid')).statusCode).toBe(400);
    expect((await show(persona.id, 'not-a-uuid')).statusCode).toBe(400);
    expect((await hide('not-a-uuid', nth(FIRST.skillIds, 0))).statusCode).toBe(400);
  });
});

describe('losing the user’s own subskills', () => {
  it('is LosesOwnItems (409) with their names, changing nothing, until it’s confirmed', async () => {
    const { skill: only } = onlyIn(FIRST, SECOND);
    const persona = await created('Engineer', [FIRST.id]);
    const sub = await request('POST', '/api/skills', { name: 'Mine', parentId: only.id });

    expect(sub.statusCode).toBe(201);

    const mine = sub.json<{ id: string }>().id;

    for (const res of [
      await hide(persona.id, only.id),
      await setArchetypes(persona.id, { archetypeIds: [SECOND.id] }),
    ]) {
      expectError(res, 409, LosesOwnItems);
      expect(res.json()).toMatchObject({ subskills: [{ id: mine, name: 'Mine' }], exercises: [] });
    }

    expect((await list())[0]).toMatchObject({ archetypeIds: [FIRST.id], hiddenSkillIds: [] });

    const confirmed = await setArchetypes(persona.id, {
      archetypeIds: [SECOND.id],
      confirmed: true,
    });

    expect(confirmed.statusCode).toBe(200);

    const node = (await tree()).find((each) => each.id === only.id);

    expect(node?.subskills.find((each) => each.id === mine)?.available).toBe(false);
  });
});

describe('another user’s Persona and Skills', () => {
  it('is PersonaNotFound on every new endpoint, and stays as it was', async () => {
    const persona = await created('Engineer', [FIRST.id]);
    const other = await signUp(t);
    const skillId = nth(FIRST.skillIds, 0);

    await hide(persona.id, skillId);

    for (const res of [
      await setArchetypes(persona.id, { archetypeIds: [] }, other.cookie),
      await hide(persona.id, nth(FIRST.skillIds, 1), {}, other.cookie),
      await show(persona.id, skillId, other.cookie),
    ]) {
      expectError(res, 404, PersonaNotFound);
    }

    expect((await list())[0]).toMatchObject({
      archetypeIds: [FIRST.id],
      hiddenSkillIds: [skillId],
    });
  });

  it('can’t be hidden as one of the user’s, and their Personas make nothing available to me', async () => {
    const other = await signUp(t);
    const theirs = await skill('Theirs', other.cookie);

    await created('Theirs', [FIRST.id], other.cookie);

    const mine = await created('Mine', [SECOND.id]);
    const { skill: only } = onlyIn(FIRST, SECOND);

    expectError(await hide(mine.id, theirs), 404, SkillNotFound);
    expect(await t.db.select().from(personaHiddenSkills)).toEqual([]);

    const myTree = await tree();

    expect(myTree.find((node) => node.id === only.id)?.available).toBe(false);
    expect(myTree.some((node) => node.id === theirs)).toBe(false);
    expect(mine.allSkills?.some((each) => each.id === theirs || each.id === only.id)).toBe(false);
  });
});

describe('what a Persona can’t do', () => {
  it('goes with its Skill links, Archetypes and hides when the account is deleted', async () => {
    const persona = await created('Backend engineer', [FIRST.id]);

    await addSkill(persona.id, await skill('SQL'));
    await hide(persona.id, nth(FIRST.skillIds, 0));

    await t.db.delete(users).where(eq(users.id, userId));

    for (const table of [personaSkills, personaArchetypes, personaHiddenSkills]) {
      expect(
        await t.db
          .select()
          .from(table)
          .where(inArray(table.personaId, [persona.id])),
      ).toEqual([]);
    }
  });
});

describe('without a session', () => {
  const id = crypto.randomUUID();
  const skillId = crypto.randomUUID();

  it.each([
    ['POST', `/api/personas/${id}/skills`, { skillId }],
    ['DELETE', `/api/personas/${id}/skills/${skillId}`, undefined],
    ['GET', '/api/archetypes', undefined],
    ['PUT', `/api/personas/${id}/archetypes`, { archetypeIds: [] }],
    ['PUT', `/api/personas/${id}/hidden-skills/${skillId}`, {}],
    ['DELETE', `/api/personas/${id}/hidden-skills/${skillId}`, undefined],
  ] as const)('%s %s answers 401', async (method, url, payload) => {
    expect((await t.inject({ method, url, payload })).statusCode).toBe(401);
  });
});

// What another module uses to check a Persona id before storing it (ADR-0044 rule 1).
describe('Personas.findOwned', () => {
  const findOwned = (owner: string, id: string) =>
    Effect.runPromiseExit(
      Personas.use((service) => service.findOwned(owner, id)).pipe(
        Effect.provide(
          Personas.layer.pipe(
            Layer.provide(Archetypes.layer(ARCHETYPE_FILES)),
            Layer.provide(Database.layer(env.DATABASE_URL)),
          ),
        ),
      ),
    );

  it('finds the user’s Persona, archived or not, as its own row alone', async () => {
    const active = await created('Backend engineer', [FIRST.id]);
    const archived = await created('Mobile');
    const sql = await skill('SQL');

    await patch(archived.id, { archived: true });
    await addSkill(active.id, sql);

    const found = await findOwned(userId, active.id);
    const foundArchived = await findOwned(userId, archived.id);

    expect(Exit.isSuccess(found) && found.value).toEqual({
      id: active.id,
      name: active.name,
      archivedAt: null,
      createdAt: new Date(active.createdAt),
    });
    expect(Exit.isSuccess(foundArchived) && foundArchived.value.archivedAt).toBeInstanceOf(Date);
  });
});
