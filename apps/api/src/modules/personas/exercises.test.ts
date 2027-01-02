// Exercises (GLOSSARY.md): a Skill's, from the Archetype files, and the user's own. The rules
// through personas' services built with a small fixture of Archetype files (archetype-fixture.ts)
// on the real database, then the endpoints with the real files.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Cause, Effect, Exit, Layer, Schema } from 'effect';
import {
  ExerciseNotFound,
  LosesOwnItems,
  MAX_EXERCISES,
  SkillArchived,
  SkillExercises,
  SkillNotFound,
  TooManyExercises,
  type CreateExercise,
  type Exercise,
  type UpdateExercise,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { DESIGN_CREDIT, FIXTURE, IDS, UNKNOWN } from './archetype-fixture.js';
import { Archetypes } from './archetypes.js';
import { ARCHETYPE_FILES } from './archetypes/index.js';
import type { ArchetypeFiles } from './archetypes/types.js';
import { Exercises } from './exercises.js';
import { lockFor } from './library.js';
import { Personas } from './personas.js';
import { exercises } from './schema.js';
import { Skills } from './skills.js';

const t = setupTestApp();
let userId: string;
let cookie: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({
    cookie,
    user: { id: userId },
  } = await signUp(t));
});

afterAll(() => t.close());

const services = Layer.mergeAll(Exercises.layer, Personas.layer, Skills.layer).pipe(
  Layer.provide(Archetypes.layer(FIXTURE)),
  Layer.provide(Database.layer(env.DATABASE_URL)),
);

/** Runs `effect` with the services built on the fixture. */
const run = <A, E>(effect: Effect.Effect<A, E, Exercises | Personas | Skills>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provide(services)));

/** What `exit` succeeded with; the test fails if it didn't. */
function value<A>(exit: Exit.Exit<A, unknown>): A {
  if (Exit.isFailure(exit)) throw new Error(`expected success: ${Cause.pretty(exit.cause)}`);

  return exit.value;
}

/** The error `exit` failed with, or undefined if it succeeded. */
const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

/** A new Persona of `owner`'s, based on `archetypeIds`. */
const persona = async (archetypeIds: readonly string[], owner = userId, name = 'Engineer') =>
  value(await run(Personas.use((service) => service.create(owner, { name, archetypeIds }))));

const hide = (personaId: string, skillId: string, confirmed = false, owner = userId) =>
  run(Personas.use((service) => service.hideSkill(owner, personaId, skillId, confirmed)));

const setArchetypes = (personaId: string, archetypeIds: readonly string[], confirmed = false) =>
  run(
    Personas.use((service) =>
      service.setArchetypes(userId, personaId, { archetypeIds, confirmed }),
    ),
  );

const skill = async (name: string, parentId?: string, owner = userId) =>
  value(
    await run(
      Skills.use((service) =>
        service.create(owner, parentId === undefined ? { name } : { name, parentId }),
      ),
    ),
  );

const updateSkill = (id: string, changes: { archived?: boolean; standsFor?: string | null }) =>
  run(Skills.use((service) => service.update(userId, id, changes)));

const create = (payload: CreateExercise, owner = userId) =>
  run(Exercises.use((service) => service.create(owner, payload)));

/** A new Exercise of `owner`'s, titled `title`, for `skillIds`. */
const own = async (title: string, skillIds: readonly string[], owner = userId) =>
  value(await create({ title, skillIds: [...skillIds] }, owner));

const update = (id: string, changes: UpdateExercise, owner = userId) =>
  run(Exercises.use((service) => service.update(owner, id, changes)));

const listExit = (skillId: string, owner = userId) =>
  run(Exercises.use((service) => service.listForSkill(owner, skillId)));

const list = async (skillId: string, owner = userId) => value(await listExit(skillId, owner));

/** The ids of the Exercises listed for `skillId`, in order. */
const listed = async (skillId: string, owner = userId) =>
  (await list(skillId, owner)).exercises.map((each) => each.id);

/** `item` as it would be if it weren't retired. */
const unretired = <T extends { readonly retired?: true }>({ retired: _retired, ...rest }: T) =>
  rest;

/** The fixture with nothing in it retired. */
const UNRETIRED: ArchetypeFiles = {
  archetypes: FIXTURE.archetypes.map(unretired),
  skills: FIXTURE.skills.map((each) => ({
    ...unretired(each),
    subskills: each.subskills.map(unretired),
    exercises: each.exercises.map(unretired),
  })),
};

/** What `listForSkill` answers for `skillId` with services built on `UNRETIRED`. */
const listUnretired = async (skillId: string) =>
  value(
    await Effect.runPromiseExit(
      Exercises.use((service) => service.listForSkill(userId, skillId)).pipe(
        Effect.provide(
          Exercises.layer.pipe(
            Layer.provide(Archetypes.layer(UNRETIRED)),
            Layer.provide(Database.layer(env.DATABASE_URL)),
          ),
        ),
      ),
    ),
  );

/** Stores an Exercise of `owner`'s as a row, past the service's checks: a saved id it couldn't take now. */
const stored = async (skillIds: string[], owner = userId, title = 'Stored') => {
  const [row] = await t.db
    .insert(exercises)
    .values({ userId: owner, title, skillIds })
    .returning({ id: exercises.id });

  if (row === undefined) throw new Error('no row');

  return row.id;
};

/** A user's row of `exercises`, as stored. */
const rowOf = async (id: string) => {
  const [row] = await t.db.select().from(exercises).where(eq(exercises.id, id));

  return row;
};

describe('a Skill’s Exercises', () => {
  it('are the inherited ones that name it or its subskills, in the file’s order, then mine in the order added', async () => {
    await persona([IDS.backend]);

    const second = await own('Second', [IDS.caching]);
    const first = await own('First', [IDS.design]);
    const third = await own('Third', [IDS.queues, IDS.graphs]);

    // Not mine: it names only another Skill.
    await own('Elsewhere', [IDS.graphs]);

    // The retired one, and the one that names only a retired subskill, aren't listed.
    expect(await listed(IDS.design)).toEqual([
      IDS.designCache,
      IDS.designQueue,
      second.id,
      first.id,
      third.id,
    ]);
    expect((await list(IDS.design)).credits).toEqual([DESIGN_CREDIT]);
  });

  it('answers an inherited one as the file has it, with no note, and mine as stored', async () => {
    await persona([IDS.backend]);

    const mine = value(
      await create({
        title: 'Mine',
        link: 'https://example.com/mine',
        note: ' Use LRU. ',
        skillIds: [IDS.queues],
      }),
    );

    expect((await list(IDS.queues)).exercises).toEqual([
      {
        id: IDS.designQueue,
        title: 'Design a queue',
        link: 'https://example.com/queue',
        note: null,
        skillIds: [IDS.queues, IDS.caching],
        inherited: true,
        archivedAt: null,
      },
      {
        id: mine.id,
        title: 'Mine',
        link: 'https://example.com/mine',
        note: ' Use LRU. ',
        skillIds: [IDS.queues],
        inherited: false,
        archivedAt: null,
      },
    ]);
  });

  it('for a subskill are only those that name it, with the credits of the Skill it’s under', async () => {
    await persona([IDS.backend]);

    const caching = await own('Caching', [IDS.caching]);

    await own('Whole Skill', [IDS.design]);
    await own('Queues', [IDS.queues]);

    expect(await listed(IDS.caching)).toEqual([IDS.designCache, IDS.designQueue, caching.id]);
    expect(await listed(IDS.queues)).toEqual([IDS.designQueue, expect.any(String)]);
    expect((await list(IDS.caching)).credits).toEqual([DESIGN_CREDIT]);
  });

  it('lists mine archived, and mine whose Skills are unavailable, but no unavailable inherited one', async () => {
    const { id: personaId } = await persona([IDS.backend]);
    const archived = await own('Archived', [IDS.caching]);
    const hidden = await own('Hidden', [IDS.caching]);

    value(await update(archived.id, { archived: true }));
    value(await hide(personaId, IDS.caching, true));

    const answer = await list(IDS.design);

    // Design a queue names Queues too, which is still available.
    expect(answer.exercises.map((each) => each.id)).toEqual([
      IDS.designQueue,
      archived.id,
      hidden.id,
    ]);
    expect(answer.exercises[1]?.archivedAt).toBeInstanceOf(Date);
  });

  it('lists mine that also name an id the tree doesn’t hold, by the Skills they name that it does', async () => {
    await persona([IDS.backend]);

    const kept = await stored([UNKNOWN, IDS.caching]);

    await stored([UNKNOWN]);

    expect(await listed(IDS.design)).toEqual([IDS.designCache, IDS.designQueue, kept]);
  });

  it('answers an inherited one with no link with a null link', async () => {
    await persona([IDS.frontend]);

    expect((await list(IDS.algorithms)).exercises).toEqual([
      {
        id: IDS.shortestPath,
        title: 'Shortest path',
        link: null,
        note: null,
        skillIds: [IDS.graphs],
        inherited: true,
        archivedAt: null,
      },
    ]);
  });

  it('answers a Skill’s credit with every field its file gives', async () => {
    expect((await list(IDS.design)).credits).toEqual([
      {
        name: 'Some source',
        url: 'https://example.com/source',
        license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        changes: 'Titles shortened.',
      },
    ]);
  });

  it('leaves out the retired ones only for being retired: the same files with nothing retired list them', async () => {
    await persona([IDS.backend]);

    const titles = async (skillId: string) =>
      (await listUnretired(skillId)).exercises.map((each) => [each.id, each.title]);

    expect(await titles(IDS.design)).toEqual([
      [IDS.designCache, 'Design a cache'],
      [IDS.designQueue, 'Design a queue'],
      [IDS.retiredExercise, 'Retired exercise'],
      [IDS.shardTable, 'Shard a table'],
    ]);
    expect(await titles(IDS.retiredSkill)).toEqual([[IDS.underRetiredExercise, 'Under retired']]);
  });

  it('of a Skill no Persona inherits lists no inherited ones, but still its credits', async () => {
    expect(await list(IDS.design)).toEqual({ exercises: [], credits: [DESIGN_CREDIT] });
    expect(await list(IDS.retiredSkill)).toEqual({ exercises: [], credits: [] });
  });

  it('of a Skill of mine are mine that name it or its subskills, with no credits', async () => {
    const sql = await skill('SQL');
    const joins = await skill('Joins', sql.id);
    const onJoins = await own('Joins', [joins.id]);
    const onSql = await own('SQL', [sql.id]);

    expect(await listed(sql.id)).toEqual([onJoins.id, onSql.id]);
    expect(await listed(joins.id)).toEqual([onJoins.id]);
    expect((await list(sql.id)).credits).toEqual([]);
  });

  it('of a matched Skill are the same by either id, naming either, with the inherited one’s credits', async () => {
    await persona([IDS.backend]);

    const mine = await skill('My design');

    value(await updateSkill(mine.id, { standsFor: IDS.design }));

    const myCaching = await skill('My caching', mine.id);
    const byMine = await own('By mine', [mine.id]);
    const underMine = await own('Under mine', [myCaching.id]);
    const expected = [IDS.designCache, IDS.designQueue, byMine.id, underMine.id];

    expect(await listed(IDS.design)).toEqual(expected);
    expect(await listed(mine.id)).toEqual(expected);
    expect((await list(mine.id)).credits).toEqual([DESIGN_CREDIT]);
    expect(await listed(myCaching.id)).toEqual([underMine.id]);
    expect((await list(myCaching.id)).credits).toEqual([DESIGN_CREDIT]);
  });

  it('is SkillNotFound for an unknown id or another user’s Skill', async () => {
    const other = await signUp(t);
    const theirs = await skill('Theirs', undefined, other.user.id);

    expect(failure(await listExit(UNKNOWN))).toBeInstanceOf(SkillNotFound);
    expect(failure(await listExit(theirs.id))).toBeInstanceOf(SkillNotFound);
  });
});

describe('adding an Exercise', () => {
  it('stores a blank note as none and a note as sent, with no link when none is given', async () => {
    await persona([IDS.backend]);

    const blank = value(await create({ title: 'Blank', note: '  \n', skillIds: [IDS.caching] }));
    const kept = value(await create({ title: 'Kept', note: ' a ', skillIds: [IDS.caching] }));

    expect(blank).toMatchObject({ link: null, note: null, inherited: false, archivedAt: null });
    expect(kept.note).toBe(' a ');
    expect((await rowOf(blank.id))?.note).toBeNull();
  });

  it('takes Skills from different Skills, keeps the first of two ids for one node, and two can share a title', async () => {
    await persona([IDS.backend]);

    const mine = await skill('My design');

    value(await updateSkill(mine.id, { standsFor: IDS.design }));

    const first = await own('Same', [mine.id, IDS.graphs, IDS.design]);
    const second = await own('Same', [IDS.caching.toUpperCase(), IDS.caching]);

    expect(first.skillIds).toEqual([mine.id, IDS.graphs]);
    expect(second.skillIds).toEqual([IDS.caching]);
  });

  it('is SkillNotFound for an unknown id or another user’s Skill, and SkillArchived for an unavailable one, storing nothing', async () => {
    const other = await signUp(t);
    const theirs = await skill('Theirs', undefined, other.user.id);
    const archived = await skill('Archived');

    value(await updateSkill(archived.id, { archived: true }));

    expect(failure(await create({ title: 'A', skillIds: [UNKNOWN] }))).toBeInstanceOf(
      SkillNotFound,
    );
    expect(failure(await create({ title: 'A', skillIds: [theirs.id] }))).toBeInstanceOf(
      SkillNotFound,
    );
    expect(failure(await create({ title: 'A', skillIds: [archived.id] }))).toBeInstanceOf(
      SkillArchived,
    );
    // No Persona inherits it.
    expect(failure(await create({ title: 'A', skillIds: [IDS.caching] }))).toBeInstanceOf(
      SkillArchived,
    );
    expect(await t.db.select().from(exercises)).toEqual([]);
  });

  it('is TooManyExercises past the limit, archived ones included, after the Skills are checked', async () => {
    const sql = await skill('SQL');

    await t.db.insert(exercises).values(
      Array.from({ length: MAX_EXERCISES }, (_, index) => ({
        userId,
        title: `Exercise ${index}`,
        skillIds: [sql.id],
        archivedAt: index % 2 === 0 ? new Date() : null,
      })),
    );

    expect(failure(await create({ title: 'One more', skillIds: [sql.id] }))).toBeInstanceOf(
      TooManyExercises,
    );
    expect(failure(await create({ title: 'One more', skillIds: [UNKNOWN] }))).toBeInstanceOf(
      SkillNotFound,
    );

    // Another user's count is their own.
    const other = await signUp(t);
    const theirs = await skill('SQL', undefined, other.user.id);

    expect((await own('Theirs', [theirs.id], other.user.id)).title).toBe('Theirs');
  });

  it('lets only one of two at once take the last place', async () => {
    const sql = await skill('SQL');

    await t.db.insert(exercises).values(
      Array.from({ length: MAX_EXERCISES - 1 }, (_, index) => ({
        userId,
        title: `Exercise ${index}`,
        skillIds: [sql.id],
      })),
    );

    const exits = await Promise.all([
      create({ title: 'A', skillIds: [sql.id] }),
      create({ title: 'B', skillIds: [sql.id] }),
    ]);

    expect(exits.filter(Exit.isSuccess)).toHaveLength(1);
    expect(exits.map(failure).filter((error) => error !== undefined)).toEqual([
      expect.any(TooManyExercises),
    ]);
  });
});

describe('changing an Exercise', () => {
  it('changes any field, clears a link or note with null, and keeps the first archive date', async () => {
    await persona([IDS.backend]);

    const created = value(
      await create({
        title: 'Old',
        link: 'https://example.com/old',
        note: 'Old note',
        skillIds: [IDS.caching],
      }),
    );

    const changed = value(
      await update(created.id, { title: 'New', link: null, note: null, skillIds: [IDS.graphs] }),
    );

    expect(changed).toEqual({
      ...created,
      title: 'New',
      link: null,
      note: null,
      skillIds: [IDS.graphs],
    });

    const archived = value(await update(created.id, { archived: true }));
    const again = value(await update(created.id, { archived: true, note: '   ' }));

    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(again).toEqual({ ...archived, note: null });
    expect(value(await update(created.id, { archived: false })).archivedAt).toBeNull();
  });

  it('changes only the fields sent, so an archived one stays archived and keeps its link and note', async () => {
    const sql = await skill('SQL');

    const created = value(
      await create({
        title: 'Old',
        link: 'https://example.com/old',
        note: 'Old note',
        skillIds: [sql.id],
      }),
    );

    const archived = value(await update(created.id, { archived: true }));

    expect(value(await update(created.id, { title: 'New' }))).toEqual({
      ...archived,
      title: 'New',
    });
    expect(await rowOf(created.id)).toMatchObject({
      title: 'New',
      link: 'https://example.com/old',
      note: 'Old note',
      archivedAt: archived.archivedAt,
    });
  });

  it('keeps a Skill it names already, unavailable or unknown, but refuses a newly named one', async () => {
    const sql = await skill('SQL');
    const archived = await skill('Archived');
    const id = await stored([UNKNOWN, archived.id]);

    value(await updateSkill(archived.id, { archived: true }));

    expect(value(await update(id, { skillIds: [archived.id, UNKNOWN, sql.id] })).skillIds).toEqual([
      archived.id,
      UNKNOWN,
      sql.id,
    ]);

    const other = await skill('Other');

    value(await updateSkill(other.id, { archived: true }));

    expect(failure(await update(id, { skillIds: [sql.id, other.id] }))).toBeInstanceOf(
      SkillArchived,
    );
    expect(failure(await update(id, { skillIds: [crypto.randomUUID()] }))).toBeInstanceOf(
      SkillNotFound,
    );
    expect((await rowOf(id))?.skillIds).toEqual([archived.id, UNKNOWN, sql.id]);
  });

  it('is ExerciseNotFound for a missing one, another user’s or an inherited one, and changes nothing', async () => {
    const other = await signUp(t);
    const theirSkill = await skill('SQL', undefined, other.user.id);
    const theirs = await own('Theirs', [theirSkill.id], other.user.id);

    for (const id of [crypto.randomUUID(), theirs.id, IDS.designCache]) {
      expect(failure(await update(id, { archived: true }))).toBeInstanceOf(ExerciseNotFound);
      expect(failure(await update(id, { title: 'Mine now' }))).toBeInstanceOf(ExerciseNotFound);
    }

    expect(await rowOf(theirs.id)).toMatchObject({ title: 'Theirs', archivedAt: null });
  });
});

describe('while a change to my Skills is in progress', () => {
  it('adding or changing an Exercise waits for it, so a hide or an archive can’t come in between', async () => {
    const sql = await skill('SQL');
    const existing = await own('Existing', [sql.id]);
    const released = gate();
    const locked = gate();

    // What every change to the user's Skills and Personas holds while it reads and writes.
    const holding = Effect.runPromise(
      Effect.gen(function* () {
        const db = yield* Database;

        yield* db.transaction((tx) =>
          lockFor(tx, 'skills', userId).pipe(
            Effect.andThen(Effect.sync(locked.open)),
            Effect.andThen(Effect.promise(() => released.opened)),
          ),
        );
      }).pipe(Effect.provide(Database.layer(env.DATABASE_URL))),
    );

    try {
      await locked.opened;

      const creating = create({ title: 'New', skillIds: [sql.id] });
      const updating = update(existing.id, { title: 'Changed' });

      const first = await Promise.race([
        creating.then(() => 'an Exercise saved'),
        updating.then(() => 'an Exercise saved'),
        new Promise((resolve) => setTimeout(() => resolve('both waiting'), 1000)),
      ]);

      expect(first).toBe('both waiting');
      released.open();
      await holding;
      expect(Exit.isSuccess(await creating)).toBe(true);
      expect(Exit.isSuccess(await updating)).toBe(true);
    } finally {
      released.open();
      await holding;
    }
  });
});

/** A promise, `opened`, that settles once `open` is called. */
function gate() {
  let open = () => {};

  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { opened, open: () => open() };
}

describe('LosesOwnItems with Exercises', () => {
  it('lists mine a hide would leave with no available Skill, in the order added, and saves once confirmed', async () => {
    const { id: personaId } = await persona([IDS.backend]);
    const sql = await skill('SQL');
    const second = await own('Second', [IDS.caching]);
    const first = await own('First', [IDS.queues]);

    // Neither is lost: one names another available Skill, the other is archived.
    await own('Also SQL', [IDS.caching, sql.id]);
    value(await update((await own('Archived', [IDS.caching])).id, { archived: true }));

    const refused = failure(await hide(personaId, IDS.design));

    expect(refused).toBeInstanceOf(LosesOwnItems);
    expect(refused).toMatchObject({
      subskills: [],
      exercises: [
        { id: second.id, title: 'Second' },
        { id: first.id, title: 'First' },
      ],
    });
    expect(value(await hide(personaId, IDS.design, true)).hiddenSkillIds).toEqual([IDS.design]);
  });

  it('doesn’t list one that’s unavailable already', async () => {
    const { id: personaId } = await persona([IDS.backend]);

    await own('Caching', [IDS.caching]);
    value(await hide(personaId, IDS.caching, true));

    expect(value(await hide(personaId, IDS.design)).hiddenSkillIds).toEqual(
      expect.arrayContaining([IDS.design]),
    );
  });

  it('refuses a change of Archetypes the same way', async () => {
    const { id: personaId } = await persona([IDS.backend]);
    const graphs = await own('Graphs', [IDS.graphs]);

    // Frontend holds Algorithms too, so Graphs stays.
    value(await setArchetypes(personaId, [IDS.frontend]));

    const refused = failure(await setArchetypes(personaId, []));

    expect(refused).toMatchObject({ exercises: [{ id: graphs.id, title: 'Graphs' }] });
    expect(value(await setArchetypes(personaId, [], true)).archetypeIds).toEqual([]);
  });

  it('never lists another user’s', async () => {
    const other = await signUp(t);
    const { id: personaId } = await persona([IDS.backend]);

    await persona([IDS.backend], other.user.id);
    await own('Theirs', [IDS.caching], other.user.id);

    expect(value(await hide(personaId, IDS.design)).hiddenSkillIds).toEqual([IDS.design]);
  });
});

describe('cross-user', () => {
  it('my list never has another user’s Exercise, even one that names the same inherited Skill', async () => {
    const other = await signUp(t);

    await persona([IDS.backend]);
    await persona([IDS.backend], other.user.id);
    await own('Theirs', [IDS.caching], other.user.id);

    const mine = await own('Mine', [IDS.caching]);

    expect(await listed(IDS.design)).toEqual([IDS.designCache, IDS.designQueue, mine.id]);
  });
});

// The endpoints, with the real files.

type ExerciseJson = typeof Exercise.Encoded;

const request = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: Json, as = cookie) =>
  t.inject({ method, url, payload, headers: { cookie: as } });

const decodedError = (res: InjectResponse) =>
  Schema.decodeUnknownSync(
    Schema.Union([ExerciseNotFound, SkillNotFound, SkillArchived, TooManyExercises]),
  )(res.json());

/** The real files' first Archetype's first Skill that has Exercises. */
const REAL_SKILL = (() => {
  const [archetype] = ARCHETYPE_FILES.archetypes;

  const found = ARCHETYPE_FILES.skills.find(
    (each) =>
      archetype?.skillIds.includes(each.id) === true &&
      each.retired !== true &&
      each.exercises.length > 0,
  );

  if (archetype === undefined || found === undefined) throw new Error('no Skill with Exercises');

  return { archetype, skill: found };
})();

describe('the Exercises endpoints', () => {
  it('need a session', async () => {
    const id = crypto.randomUUID();

    for (const res of [
      await t.inject({ method: 'GET', url: `/api/skills/${id}/exercises` }),
      await t.inject({ method: 'POST', url: '/api/exercises', payload: {} }),
      await t.inject({ method: 'PATCH', url: `/api/exercises/${id}`, payload: {} }),
    ]) {
      expect(res.statusCode).toBe(401);
    }
  });

  it('list an inherited Skill’s Exercises from the files, with its credits', async () => {
    const { archetype, skill: fileSkill } = REAL_SKILL;

    expect(
      (await request('POST', '/api/personas', { name: 'Engineer', archetypeIds: [archetype.id] }))
        .statusCode,
    ).toBe(201);

    const res = await request('GET', `/api/skills/${fileSkill.id}/exercises`);
    const retired = new Set(fileSkill.subskills.filter((sub) => sub.retired).map((sub) => sub.id));

    expect(res.statusCode).toBe(200);
    expect(Schema.decodeUnknownSync(SkillExercises)(res.json())).toEqual({
      exercises: fileSkill.exercises
        .filter((each) => each.retired !== true && each.subskillIds.some((id) => !retired.has(id)))
        .map((each) => ({
          id: each.id,
          title: each.title,
          link: each.link ?? null,
          note: null,
          skillIds: each.subskillIds,
          inherited: true,
          archivedAt: null,
        })),
      credits: fileSkill.credits,
    });
  });

  it('add one with a 201 and change it, and answer 404 and 400 as the contract says', async () => {
    const sql = (await request('POST', '/api/skills', { name: 'SQL' })).json<{ id: string }>();

    const created = await request('POST', '/api/exercises', {
      title: '  Write a join ',
      note: '',
      skillIds: [sql.id],
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({
      id: expect.any(String),
      title: 'Write a join',
      link: null,
      note: null,
      skillIds: [sql.id],
      inherited: false,
      archivedAt: null,
    });

    const { id } = created.json<ExerciseJson>();
    const archived = await request('PATCH', `/api/exercises/${id}`, { archived: true });

    expect(archived.statusCode).toBe(200);
    expect(archived.json<ExerciseJson>().archivedAt).toEqual(expect.any(String));
    expect((await request('GET', `/api/skills/${sql.id}/exercises`)).json()).toEqual({
      exercises: [archived.json()],
      credits: [],
    });

    const missing = await request('PATCH', `/api/exercises/${crypto.randomUUID()}`, {
      title: 'X',
    });

    expect(missing.statusCode).toBe(404);
    expect(Schema.is(ExerciseNotFound)(decodedError(missing))).toBe(true);

    const unknown = await request('GET', `/api/skills/${crypto.randomUUID()}/exercises`);

    expect(unknown.statusCode).toBe(404);
    expect(Schema.is(SkillNotFound)(decodedError(unknown))).toBe(true);

    for (const res of [
      await request('GET', '/api/skills/not-a-uuid/exercises'),
      await request('PATCH', '/api/exercises/not-a-uuid', { title: 'X' }),
      await request('PATCH', `/api/exercises/${id}`, {}),
      await request('POST', '/api/exercises', {
        title: 'X',
        skillIds: [sql.id, sql.id, sql.id, sql.id],
      }),
    ]) {
      expect(res.statusCode).toBe(400);
    }
  });

  it('never show or change another user’s', async () => {
    const other = await signUp(t);

    const theirSkill = (await request('POST', '/api/skills', { name: 'SQL' }, other.cookie)).json<{
      id: string;
    }>();

    const theirs = (
      await request(
        'POST',
        '/api/exercises',
        { title: 'Theirs', skillIds: [theirSkill.id] },
        other.cookie,
      )
    ).json<ExerciseJson>();

    const listedRes = await request('GET', `/api/skills/${theirSkill.id}/exercises`);

    expect(listedRes.statusCode).toBe(404);
    expect(Schema.is(SkillNotFound)(decodedError(listedRes))).toBe(true);

    const named = await request('POST', '/api/exercises', {
      title: 'Mine',
      skillIds: [theirSkill.id],
    });

    expect(named.statusCode).toBe(404);
    expect(Schema.is(SkillNotFound)(decodedError(named))).toBe(true);

    for (const payload of [{ archived: true }, { title: 'Mine now' }]) {
      const res = await request('PATCH', `/api/exercises/${theirs.id}`, payload);

      expect(res.statusCode).toBe(404);
      expect(Schema.is(ExerciseNotFound)(decodedError(res))).toBe(true);
    }

    expect(
      (
        await request('GET', `/api/skills/${theirSkill.id}/exercises`, undefined, other.cookie)
      ).json(),
    ).toEqual({ exercises: [theirs], credits: [] });
  });
});
