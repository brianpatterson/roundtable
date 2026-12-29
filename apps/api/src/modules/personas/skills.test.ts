// What the skill library adds to the Library rules (library.test.ts): subskills, the Skill tree
// (ADR-0138) and `Skills.resolve`, through the endpoints and the service, on the real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Effect, Layer, Schema } from 'effect';
import {
  MAX_SKILLS,
  Skill,
  SkillAlreadyMatched,
  SkillArchived,
  SkillNameTaken,
  SkillNode,
  SkillNotFound,
  TooManySkills,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { users } from '../identity/index.js';
import { FIXTURE, IDS } from './archetype-fixture.js';
import { Archetypes } from './archetypes.js';
import { Skills } from './index.js';
import { skills } from './schema.js';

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

type SkillJson = typeof Skill.Encoded;

type NodeJson = typeof SkillNode.Encoded;

function request(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: Json, as = cookie) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

const create = (payload: Json, as = cookie) => request('POST', '/api/skills', payload, as);

/** A Skill of `as`'s, a subskill of `parentId` when it's given. */
async function created(name: string, parentId?: string, as = cookie) {
  const res = await create(parentId === undefined ? { name } : { name, parentId }, as);

  expect(res.statusCode).toBe(201);

  return res.json<SkillJson>();
}

const patch = (id: string, payload: Json, as = cookie) =>
  request('PATCH', `/api/skills/${id}`, payload, as);

const archive = (id: string) => patch(id, { archived: true });

const list = async (as = cookie) =>
  (await request('GET', '/api/skills', undefined, as)).json<SkillJson[]>();

const tree = async (as = cookie) => {
  const res = await request('GET', '/api/skills/tree', undefined, as);

  expect(res.statusCode).toBe(200);
  expect(() => Schema.decodeUnknownSync(Schema.Array(SkillNode))(res.json())).not.toThrow();

  return res.json<NodeJson[]>();
};

/** The tree's nodes of the user's own Skills, leaving out the files' (personas.test.ts). */
const ownTree = async (as = cookie) => (await tree(as)).filter((node) => !node.inherited);

/** An error response, decoded as the typed client decodes it. */
const decodedError = (res: InjectResponse) =>
  Schema.decodeUnknownSync(
    Schema.Union([SkillNotFound, SkillArchived, SkillNameTaken, TooManySkills]),
  )(res.json());

const expectError = (res: InjectResponse, status: number, error: Schema.Top) => {
  expect(res.statusCode).toBe(status);
  expect(Schema.is(error)(decodedError(res))).toBe(true);
};

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('a subskill', () => {
  it('is added under one of the user’s active top-level Skills', async () => {
    const parent = await created('System design');

    const res = await create({ name: 'Caching', parentId: parent.id });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      id: expect.any(String),
      name: 'Caching',
      parentId: parent.id,
      standsFor: null,
      archivedAt: null,
      createdAt: expect.any(String),
    });
    expect(() => Schema.decodeUnknownSync(Skill)(res.json())).not.toThrow();
  });

  it('is top-level when parentId is left out or null', async () => {
    expect((await created('System design')).parentId).toBeNull();
    expect((await create({ name: 'Algorithms', parentId: null })).json<SkillJson>().parentId).toBe(
      null,
    );
  });

  it('is listed with the user’s other Skills, by name, each with its parentId', async () => {
    const parent = await created('System design');
    const caching = await created('Caching', parent.id);

    expect(await list()).toEqual([caching, parent]);
  });

  it('refuses an archived parent: 409 SkillArchived, storing nothing', async () => {
    const parent = await created('System design');

    await archive(parent.id);

    expectError(await create({ name: 'Caching', parentId: parent.id }), 409, SkillArchived);
    expect(await list()).toHaveLength(1);
  });

  it.each([
    ['a subskill', async (subskill: SkillJson) => subskill.id],
    [
      'an archived subskill',
      async (subskill: SkillJson) => {
        await archive(subskill.id);

        return subskill.id;
      },
    ],
    ['an unknown Skill', async () => MISSING_ID],
    [
      'another user’s Skill',
      async () => (await created('Theirs', undefined, (await signUp(t)).cookie)).id,
    ],
  ])('refuses %s as the parent: 404 SkillNotFound, storing nothing', async (_case, parentOf) => {
    const parent = await created('System design');
    const parentId = await parentOf(await created('Caching', parent.id));

    expectError(await create({ name: 'Eviction', parentId }), 404, SkillNotFound);
    expect(await list()).toHaveLength(2);
  });

  it('answers a malformed parentId with 400', async () => {
    expect((await create({ name: 'Caching', parentId: 'not-a-uuid' })).statusCode).toBe(400);
  });

  it('checks the parent before the name, and the name before the limit', async () => {
    const parent = await created('System design');
    await created('Caching', parent.id);
    await archive(parent.id);

    // An archived parent, and a name taken under it: the parent decides.
    expectError(await create({ name: 'Caching', parentId: parent.id }), 409, SkillArchived);

    await patch(parent.id, { archived: false });
    await t.db
      .insert(skills)
      .values(Array.from({ length: MAX_SKILLS - 2 }, (_, i) => ({ userId, name: `Skill ${i}` })));

    // At the limit, and a name taken: the name decides.
    expectError(await create({ name: 'caching', parentId: parent.id }), 409, SkillNameTaken);
    expectError(await create({ name: 'Eviction', parentId: parent.id }), 400, TooManySkills);
    expect(await list()).toHaveLength(MAX_SKILLS);
  });

  it(`counts toward ${MAX_SKILLS} with top-level Skills, archived ones included`, async () => {
    const parent = await created('System design');

    await t.db.insert(skills).values(
      Array.from({ length: MAX_SKILLS - 2 }, (_, i) => ({
        userId,
        name: `Subskill ${i}`,
        parentId: parent.id,
        archivedAt: i % 2 === 0 ? new Date() : null,
      })),
    );

    expect((await create({ name: 'The last one' })).statusCode).toBe(201);
    expectError(await create({ name: 'One more', parentId: parent.id }), 400, TooManySkills);
    expectError(await create({ name: 'Top one more' }), 400, TooManySkills);
  });
});

describe('a subskill’s name', () => {
  it('can be another Skill’s subskill’s, or a top-level Skill’s', async () => {
    const design = await created('System design');
    const frontend = await created('Frontend');

    await created('Caching', design.id);

    expect((await create({ name: 'caching', parentId: frontend.id })).statusCode).toBe(201);
    expect((await create({ name: 'Caching' })).statusCode).toBe(201);
    expect((await create({ name: 'frontend', parentId: design.id })).statusCode).toBe(201);
  });

  it('is taken once under one Skill, ignoring case, archived ones included', async () => {
    const parent = await created('System design');
    const caching = await created('Caching', parent.id);

    const active = await create({ name: ' CACHING ', parentId: parent.id });

    expectError(active, 409, SkillNameTaken);
    expect(Schema.decodeUnknownSync(SkillNameTaken)(active.json()).archived).toBe(false);

    await archive(caching.id);

    const archived = await create({ name: 'caching', parentId: parent.id });

    expect(Schema.decodeUnknownSync(SkillNameTaken)(archived.json()).archived).toBe(true);
  });

  it('refuses a rename to a name taken in its own place, and allows one taken elsewhere', async () => {
    const design = await created('System design');
    const caching = await created('Caching', design.id);
    const queues = await created('Queues', design.id);
    const frontend = await created('Frontend');

    await created('Bundling', frontend.id);

    expectError(await patch(queues.id, { name: 'caching' }), 409, SkillNameTaken);
    expect((await patch(queues.id, { name: 'Bundling' })).statusCode).toBe(200);
    expect((await patch(caching.id, { name: 'System design' })).statusCode).toBe(200);
    // And a top-level Skill can take a subskill's name.
    expect((await patch(frontend.id, { name: 'Bundling' })).statusCode).toBe(200);
    expectError(await patch(frontend.id, { name: 'system design' }), 409, SkillNameTaken);
  });

  it('never stops a restore', async () => {
    const parent = await created('System design');
    const caching = await created('Caching', parent.id);

    await archive(caching.id);
    await archive(parent.id);

    expect((await patch(parent.id, { archived: false })).statusCode).toBe(200);
    expect((await patch(caching.id, { archived: false })).statusCode).toBe(200);
  });
});

describe('changing a Skill', () => {
  it('ignores a parentId in the body: a Skill never moves', async () => {
    const design = await created('System design');
    const frontend = await created('Frontend');
    const caching = await created('Caching', design.id);

    const moved = await patch(caching.id, { name: 'Cache', parentId: frontend.id });
    const toTop = await patch(caching.id, { archived: false, parentId: null });
    const under = await patch(frontend.id, { name: 'Frontend', parentId: design.id });

    expect(moved.statusCode).toBe(200);
    expect(moved.json<SkillJson>().parentId).toBe(design.id);
    expect(toTop.json<SkillJson>().parentId).toBe(design.id);
    expect(under.json<SkillJson>().parentId).toBeNull();
  });
});

describe('matching a Skill through PATCH', () => {
  /** Two Skills an Archetype holds, made available by a new Persona based on it. */
  async function inherited() {
    const archetypes = (await request('GET', '/api/archetypes')).json<
      { id: string; skillIds: string[]; retired: boolean }[]
    >();

    const archetype = archetypes.find((each) => !each.retired && each.skillIds.length >= 2);
    const [first, second] = archetype?.skillIds ?? [];

    if (archetype === undefined || first === undefined || second === undefined) {
      throw new Error('no Archetype with two Skills');
    }

    await request('POST', '/api/personas', { name: 'Engineer', archetypeIds: [archetype.id] });

    return [first, second] as const;
  }

  const decodedMatchError = (res: InjectResponse) =>
    Schema.decodeUnknownSync(Schema.Union([SkillNotFound, SkillArchived, SkillAlreadyMatched]))(
      res.json(),
    );

  it('takes standsFor alone, answers it, and lists it on each Skill', async () => {
    const [design] = await inherited();
    const mine = await created('Mine');
    const other = await created('Other');

    const matched = await patch(mine.id, { standsFor: design });

    expect(matched.statusCode).toBe(200);
    expect(matched.json<SkillJson>().standsFor).toBe(design);
    expect(
      Schema.decodeUnknownSync(Schema.Array(Skill))(await list()).map((each) => [
        each.id,
        each.standsFor,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [mine.id, design],
        [other.id, null],
      ]),
    );
    expect((await tree()).find((node) => node.id === design)?.otherId).toBe(mine.id);
    expect((await patch(mine.id, { standsFor: null })).json<SkillJson>().standsFor).toBeNull();
  });

  it('answers a second Skill for the same one with 409 SkillAlreadyMatched', async () => {
    const [design] = await inherited();
    const first = await created('First');
    const second = await created('Second');

    await patch(first.id, { standsFor: design });

    const res = await patch(second.id, { standsFor: design });

    expect(res.statusCode).toBe(409);
    expect(Schema.is(SkillAlreadyMatched)(decodedMatchError(res))).toBe(true);
  });

  it('answers an id that isn’t an inherited Skill with 404, and one not available with 409', async () => {
    const mine = await created('Mine');
    const other = await created('Other');
    const [design] = await inherited();

    expect((await patch(mine.id, { standsFor: other.id })).statusCode).toBe(404);
    expect((await patch(mine.id, { standsFor: MISSING_ID })).statusCode).toBe(404);

    // Another user has no Persona based on it.
    const them = await signUp(t);
    const theirs = await created('Theirs', undefined, them.cookie);
    const res = await patch(theirs.id, { standsFor: design }, them.cookie);

    expect(res.statusCode).toBe(409);
    expect(Schema.is(SkillArchived)(decodedMatchError(res))).toBe(true);
  });

  it('answers 400 for an empty body or a malformed standsFor', async () => {
    const mine = await created('Mine');

    expect((await patch(mine.id, {})).statusCode).toBe(400);
    expect((await patch(mine.id, { standsFor: 'not-a-uuid' })).statusCode).toBe(400);
  });

  it('answers another user’s Skill with 404, storing nothing', async () => {
    const [design] = await inherited();
    const mine = await created('Mine');
    const them = await signUp(t);

    expect((await patch(mine.id, { standsFor: design }, them.cookie)).statusCode).toBe(404);
    expect((await list()).find((each) => each.id === mine.id)?.standsFor).toBeNull();
  });
});

describe('the Skill tree', () => {
  it('answers the user’s Skills by name ignoring case, each with its subskills', async () => {
    const design = await created('System design');
    const algorithms = await created('algorithms');
    const queues = await created('queues', design.id);
    const caching = await created('Caching', design.id);

    expect(await ownTree()).toEqual([
      {
        id: algorithms.id,
        name: 'algorithms',
        inherited: false,
        available: true,
        archivedAt: null,
        interviewTypes: [],
        otherId: null,
        subskills: [],
      },
      {
        id: design.id,
        name: 'System design',
        inherited: false,
        available: true,
        archivedAt: null,
        interviewTypes: [],
        otherId: null,
        subskills: [
          {
            id: caching.id,
            name: 'Caching',
            inherited: false,
            available: true,
            archivedAt: null,
            otherId: null,
          },
          {
            id: queues.id,
            name: 'queues',
            inherited: false,
            available: true,
            archivedAt: null,
            otherId: null,
          },
        ],
      },
    ]);
  });

  it('holds unavailable ones too, each with its own archived date', async () => {
    const design = await created('System design');
    const caching = await created('Caching', design.id);
    const queues = await created('Queues', design.id);
    const algorithms = await created('Algorithms');
    const graphs = await created('Graphs', algorithms.id);

    await archive(queues.id);
    await archive(design.id);
    await archive(graphs.id);

    const [algorithmsNode, designNode] = await ownTree();

    expect(algorithmsNode).toMatchObject({ available: true, archivedAt: null });
    expect(algorithmsNode?.subskills).toMatchObject([
      { id: graphs.id, available: false, archivedAt: expect.any(String) },
    ]);
    expect(designNode).toMatchObject({ available: false, archivedAt: expect.any(String) });
    // A subskill under an archived Skill is unavailable, though its own date is null.
    expect(designNode?.subskills).toMatchObject([
      { id: caching.id, available: false, archivedAt: null },
      { id: queues.id, available: false, archivedAt: expect.any(String) },
    ]);
  });

  it('holds none of another user’s Skills or subskills', async () => {
    const parent = await created('System design');
    await created('Caching', parent.id);

    const other = await signUp(t);

    expect(await ownTree(other.cookie)).toEqual([]);
    expect(
      (await tree(other.cookie)).flatMap((node) => node.subskills).every((sub) => sub.inherited),
    ).toBe(true);
    expect(await list(other.cookie)).toEqual([]);
  });

  it('answers 401 without a session', async () => {
    expect((await t.inject({ method: 'GET', url: '/api/skills/tree' })).statusCode).toBe(401);
  });
});

describe('another user’s subskill', () => {
  it('is a 404 to change, and stays as it was', async () => {
    const parent = await created('System design');
    const caching = await created('Caching', parent.id);
    const other = await signUp(t);

    expectError(
      await patch(caching.id, { name: 'Mine now', archived: true }, other.cookie),
      404,
      SkillNotFound,
    );
    expect(await list()).toEqual([caching, parent]);
  });
});

// What other modules name Skills through (ADR-0138), with `checkNamedSkills` (skill-tree.test.ts).
describe('Skills.resolve', () => {
  const resolve = (owner: string, ids: readonly string[]) =>
    Effect.runPromise(
      Skills.use((service) => service.resolve(owner, ids)).pipe(
        Effect.provide(
          Skills.layer.pipe(
            Layer.provide(Archetypes.layer(FIXTURE)),
            Layer.provide(Database.layer(env.DATABASE_URL)),
          ),
        ),
      ),
    );

  it('answers each id in the user’s tree, with its node’s id, its Skill’s and whether it’s available', async () => {
    const design = await created('System design');
    const caching = await created('Caching', design.id);
    const archived = await created('Old');

    await archive(archived.id);

    const found = await resolve(userId, [design.id, caching.id.toUpperCase(), archived.id]);

    expect([...found]).toEqual([
      [design.id, { id: design.id, otherId: null, parentId: null, available: true }],
      [
        caching.id.toUpperCase(),
        { id: caching.id, otherId: null, parentId: design.id, available: true },
      ],
      [archived.id, { id: archived.id, otherId: null, parentId: null, available: false }],
    ]);
  });

  it('leaves out an id that isn’t in the user’s tree: missing, malformed or another user’s', async () => {
    const theirs = await created('Theirs', undefined, (await signUp(t)).cookie);

    const orphan = await t.db
      .insert(skills)
      .values({ userId, name: 'Orphan', parentId: MISSING_ID })
      .returning({ id: skills.id });

    const found = await resolve(userId, [MISSING_ID, 'not-a-uuid', theirs.id, orphan[0]?.id ?? '']);

    expect(found.size).toBe(0);
  });

  it('answers an inherited Skill or subskill, unavailable with no Persona based on it', async () => {
    const found = await resolve(userId, [IDS.design, IDS.caching]);

    expect([...found]).toEqual([
      [IDS.design, { id: IDS.design, otherId: null, parentId: null, available: false }],
      [IDS.caching, { id: IDS.caching, otherId: null, parentId: IDS.design, available: false }],
    ]);
  });

  it('reads nothing for no ids', async () => {
    expect((await resolve(userId, [])).size).toBe(0);
  });
});

describe('the account', () => {
  it('takes its subskills with it', async () => {
    const parent = await created('System design');
    await created('Caching', parent.id);

    await t.db.delete(users).where(eq(users.id, userId));

    expect(await t.db.select().from(skills).where(eq(skills.userId, userId))).toEqual([]);
  });
});
