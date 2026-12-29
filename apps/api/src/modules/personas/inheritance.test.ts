// Personas based on Archetypes (ADR-0134, ADR-0138), through personas' services built with a small
// fixture of Archetype files (archetype-fixture.ts) on the real database: what a Persona inherits
// and hides, what that makes available in the tree, and what the user's own Skills may then do.
// The endpoints, with the real files, are in personas.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Cause, Effect, Exit, Layer } from 'effect';
import {
  ArchetypeNotFound,
  LosesOwnItems,
  SkillArchived,
  SkillNameTaken,
  SkillNotFound,
  type CreatePersona,
  type Persona,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, setupTestApp, signUp } from '#test/helpers';
import { FIXTURE, IDS, UNKNOWN } from './archetype-fixture.js';
import { Archetypes, checkArchetypes, inFileOrder } from './archetypes.js';
import { Personas } from './personas.js';
import { personaArchetypes, personaHiddenSkills } from './schema.js';
import { Skills } from './skills.js';

const t = setupTestApp();
let userId: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({
    user: { id: userId },
  } = await signUp(t));
});

afterAll(() => t.close());

const services = Layer.mergeAll(Personas.layer, Skills.layer).pipe(
  Layer.provide(Archetypes.layer(FIXTURE)),
  Layer.provide(Database.layer(env.DATABASE_URL)),
);

/** Runs `effect` with the services built on the fixture. */
const run = <A, E>(effect: Effect.Effect<A, E, Personas | Skills>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provide(services)));

/** What `exit` succeeded with; the test fails if it didn't. */
function value<A>(exit: Exit.Exit<A, unknown>): A {
  if (Exit.isFailure(exit)) throw new Error(`expected success: ${Cause.pretty(exit.cause)}`);

  return exit.value;
}

/** The error `exit` failed with, or undefined if it succeeded. */
const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

const createPersona = (name: string, archetypeIds?: readonly string[], owner = userId) => {
  const payload: CreatePersona = archetypeIds === undefined ? { name } : { name, archetypeIds };

  return run(Personas.use((service) => service.create(owner, payload)));
};

/** A new Persona of the user's, based on `archetypeIds`. */
const persona = async (name: string, archetypeIds: readonly string[] = []) =>
  value(await createPersona(name, archetypeIds));

const setArchetypes = (id: string, archetypeIds: readonly string[], confirmed = false) =>
  run(Personas.use((service) => service.setArchetypes(userId, id, { archetypeIds, confirmed })));

const hide = (id: string, skillId: string, confirmed = false, owner = userId) =>
  run(Personas.use((service) => service.hideSkill(owner, id, skillId, confirmed)));

const show = (id: string, skillId: string) =>
  run(Personas.use((service) => service.showSkill(userId, id, skillId)));

const archivePersona = (id: string) =>
  run(Personas.use((service) => service.update(userId, id, { archived: true })));

const list = async () => value(await run(Personas.use((service) => service.list(userId))));

/** The user's Persona `id` as the list answers it. */
const reread = async (id: string): Promise<Persona | undefined> =>
  (await list()).find((each) => each.id === id);

const tree = async (owner = userId) =>
  value(await run(Skills.use((service) => service.tree(owner))));

/** Whether the tree's node or subskill `id` is available. */
const available = async (id: string, owner = userId) =>
  (await tree(owner)).flatMap((node) => [node, ...node.subskills]).find((node) => node.id === id)
    ?.available;

const createSkill = (name: string, parentId?: string) =>
  run(
    Skills.use((service) =>
      service.create(userId, parentId === undefined ? { name } : { name, parentId }),
    ),
  );

const skill = async (name: string, parentId?: string) => value(await createSkill(name, parentId));

const renameSkill = (id: string, name: string) =>
  run(Skills.use((service) => service.update(userId, id, { name })));

describe('the Archetype ids a Persona stores', () => {
  const check = (sent: readonly string[], already: readonly string[] = []) =>
    Effect.runSyncExit(checkArchetypes(FIXTURE, sent, already));

  it('takes ones not retired, each once in lower case', () => {
    expect(check([IDS.frontend.toUpperCase(), IDS.backend, IDS.frontend])).toEqual(
      Exit.succeed([IDS.frontend, IDS.backend]),
    );
  });

  it('takes a retired one or an unknown one only when the Persona has it already', () => {
    expect(failure(check([IDS.retiredArchetype]))).toBeInstanceOf(ArchetypeNotFound);
    expect(failure(check([UNKNOWN]))).toBeInstanceOf(ArchetypeNotFound);
    expect(check([IDS.retiredArchetype, UNKNOWN], [UNKNOWN, IDS.retiredArchetype])).toEqual(
      Exit.succeed([IDS.retiredArchetype, UNKNOWN]),
    );
  });

  it('answers them in the files’ order, then the unknown ones by id', () => {
    const other = 'ff000000-0000-4000-8000-000000000000';

    expect(inFileOrder(FIXTURE, [other, IDS.retiredArchetype, UNKNOWN, IDS.backend])).toEqual([
      IDS.backend,
      IDS.retiredArchetype,
      UNKNOWN,
      other,
    ]);
  });
});

describe('a Persona based on Archetypes', () => {
  it('is based on those it’s created with, and answers what it has', async () => {
    const created = await persona('Backend', [IDS.backend]);

    expect(created).toMatchObject({
      archetypeIds: [IDS.backend],
      hiddenSkillIds: [],
      allSkills: [
        { id: IDS.algorithms, inherited: true, subskillIds: [IDS.graphs] },
        { id: IDS.design, inherited: true, subskillIds: [IDS.queues, IDS.caching] },
      ],
      skillIds: [],
    });
    expect(await reread(created.id)).toEqual(created);
  });

  it('can’t be newly based on a retired Archetype or an unknown one, and nothing is created', async () => {
    for (const id of [IDS.retiredArchetype, UNKNOWN]) {
      expect(failure(await createPersona('Old', [id]))).toBeInstanceOf(ArchetypeNotFound);
    }

    expect(await list()).toEqual([]);
  });

  it('replaces its whole set, clears it with none, and keeps it on a refusal', async () => {
    const created = await persona('Engineer', [IDS.backend]);

    expect(value(await setArchetypes(created.id, [IDS.frontend])).archetypeIds).toEqual([
      IDS.frontend,
    ]);
    expect(failure(await setArchetypes(created.id, [IDS.backend, UNKNOWN]))).toBeInstanceOf(
      ArchetypeNotFound,
    );
    expect((await reread(created.id))?.archetypeIds).toEqual([IDS.frontend]);
    expect(value(await setArchetypes(created.id, [])).archetypeIds).toEqual([]);
  });

  it('keeps a retired Archetype it has, which keeps giving it what it holds, until it lets it go', async () => {
    const created = await persona('Old kind');

    await t.db
      .insert(personaArchetypes)
      .values({ personaId: created.id, archetypeId: IDS.retiredArchetype });

    expect(await available(IDS.accessibility)).toBe(true);
    expect(
      value(await setArchetypes(created.id, [IDS.backend, IDS.retiredArchetype])).archetypeIds,
    ).toEqual([IDS.backend, IDS.retiredArchetype]);

    await setArchetypes(created.id, [IDS.backend]);

    expect(failure(await setArchetypes(created.id, [IDS.retiredArchetype]))).toBeInstanceOf(
      ArchetypeNotFound,
    );
  });

  it('answers a saved id the files don’t have, last, sends it back, and inherits nothing from it', async () => {
    const created = await persona('Engineer', [IDS.frontend]);

    await t.db.insert(personaArchetypes).values({ personaId: created.id, archetypeId: UNKNOWN });
    await t.db.insert(personaHiddenSkills).values({ personaId: created.id, skillId: UNKNOWN });

    const kept = await reread(created.id);

    expect(kept).toMatchObject({ archetypeIds: [IDS.frontend, UNKNOWN], hiddenSkillIds: [] });
    expect(kept?.allSkills.map((each) => each.id)).toEqual([IDS.algorithms]);
    expect(value(await setArchetypes(created.id, [UNKNOWN, IDS.frontend])).archetypeIds).toEqual([
      IDS.frontend,
      UNKNOWN,
    ]);
  });

  it('makes what it inherits available even archived, and not once it hides it', async () => {
    const created = await persona('Backend', [IDS.backend]);

    await archivePersona(created.id);

    expect(await available(IDS.design)).toBe(true);

    await hide(created.id, IDS.design);

    expect(await available(IDS.design)).toBe(false);
    expect(await available(IDS.caching)).toBe(false);
  });

  it('makes nothing available to another user', async () => {
    await persona('Backend', [IDS.backend]);

    const other = await signUp(t);

    expect(await available(IDS.design, other.user.id)).toBe(false);
  });
});

describe('hiding', () => {
  it('hides a Skill it inherits and a subskill, and shows them again', async () => {
    const created = await persona('Backend', [IDS.backend]);

    const hidden = value(await hide(created.id, IDS.caching));

    expect(hidden.hiddenSkillIds).toEqual([IDS.caching]);
    expect(hidden.allSkills.find((each) => each.id === IDS.design)?.subskillIds).toEqual([
      IDS.queues,
    ]);

    const both = value(await hide(created.id, IDS.algorithms));

    expect(both.hiddenSkillIds).toEqual([IDS.algorithms, IDS.caching]);
    expect(both.allSkills.map((each) => each.id)).toEqual([IDS.design]);
    expect(value(await show(created.id, IDS.algorithms)).hiddenSkillIds).toEqual([IDS.caching]);
  });

  it('takes what it hides already as a no-op', async () => {
    const created = await persona('Backend', [IDS.backend]);

    await hide(created.id, IDS.design);

    expect(value(await hide(created.id, IDS.design.toUpperCase())).hiddenSkillIds).toEqual([
      IDS.design,
    ]);
  });

  it.each([
    ['a retired Skill', IDS.retiredSkill],
    ['a retired subskill', IDS.sharding],
    ['a Skill of an Archetype it isn’t based on', IDS.accessibility],
    ['an id the files don’t have', UNKNOWN],
  ])('refuses %s with SkillNotFound, storing nothing', async (_case, id) => {
    const created = await persona('Backend', [IDS.backend]);

    expect(failure(await hide(created.id, id))).toBeInstanceOf(SkillNotFound);
    expect(await t.db.select().from(personaHiddenSkills)).toEqual([]);
  });

  it('refuses a subskill of a Skill it hides, and the user’s own Skill', async () => {
    const created = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await hide(created.id, IDS.design);

    expect(failure(await hide(created.id, IDS.caching))).toBeInstanceOf(SkillNotFound);
    expect(failure(await hide(created.id, mine.id))).toBeInstanceOf(SkillNotFound);
  });

  it('keeps a hide when it stops using the Archetype, doing nothing until it’s based on it again', async () => {
    const created = await persona('Backend', [IDS.backend]);

    await hide(created.id, IDS.design);
    await setArchetypes(created.id, [IDS.frontend]);

    expect((await reread(created.id))?.hiddenSkillIds).toEqual([]);
    // A kept hide can't be added again, but can be cleared.
    expect(failure(await hide(created.id, IDS.design))).toBeInstanceOf(SkillNotFound);

    const back = value(await setArchetypes(created.id, [IDS.backend]));

    expect(back.hiddenSkillIds).toEqual([IDS.design]);

    await setArchetypes(created.id, []);
    await show(created.id, IDS.design);

    expect(value(await setArchetypes(created.id, [IDS.backend])).hiddenSkillIds).toEqual([]);
  });

  it('shows an id it doesn’t hide as a no-op', async () => {
    const created = await persona('Backend', [IDS.backend]);

    expect(value(await show(created.id, UNKNOWN))).toEqual(created);
  });
});

describe('losing the user’s own subskills', () => {
  it('refuses to hide a Skill that leaves one unavailable, listing it, and saves it when confirmed', async () => {
    const created = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine', IDS.design);

    const refused = failure(await hide(created.id, IDS.design));

    expect(refused).toBeInstanceOf(LosesOwnItems);
    expect(refused).toMatchObject({ subskills: [{ id: mine.id, name: 'Mine' }], exercises: [] });
    expect((await reread(created.id))?.hiddenSkillIds).toEqual([]);

    expect(value(await hide(created.id, IDS.design, true)).hiddenSkillIds).toEqual([IDS.design]);
    expect(await available(mine.id)).toBe(false);
  });

  it('refuses a change of Archetypes that leaves one unavailable, and saves it when confirmed', async () => {
    const created = await persona('Backend', [IDS.backend]);

    await skill('Mine', IDS.design);

    expect(failure(await setArchetypes(created.id, [IDS.frontend]))).toBeInstanceOf(LosesOwnItems);
    expect((await reread(created.id))?.archetypeIds).toEqual([IDS.backend]);
    expect(value(await setArchetypes(created.id, [IDS.frontend], true)).archetypeIds).toEqual([
      IDS.frontend,
    ]);
  });

  it('asks nothing when another Persona keeps it available, or it’s archived already', async () => {
    const first = await persona('Backend', [IDS.backend]);

    await persona('Also backend', [IDS.backend]);

    const kept = await skill('Kept', IDS.design);
    const archived = await skill('Archived', IDS.algorithms);

    await run(Skills.use((service) => service.update(userId, archived.id, { archived: true })));

    expect(Exit.isSuccess(await hide(first.id, IDS.design))).toBe(true);
    expect(await available(kept.id)).toBe(true);
    expect(Exit.isSuccess(await setArchetypes(first.id, []))).toBe(true);
  });
});

describe('the user’s own Skills beside inherited ones', () => {
  it('adds a subskill under an available inherited Skill, and refuses an unavailable one', async () => {
    expect(failure(await createSkill('Mine', IDS.design))).toBeInstanceOf(SkillArchived);

    await persona('Backend', [IDS.backend]);

    expect(value(await createSkill('Mine', IDS.design)).parentId).toBe(IDS.design);
    expect(failure(await createSkill('Under a subskill', IDS.caching))).toBeInstanceOf(
      SkillNotFound,
    );
  });

  it('can’t take a name an available inherited Skill has, at the top or under the same Skill', async () => {
    await persona('Backend', [IDS.backend]);

    for (const [name, parentId] of [
      ['system DESIGN', undefined],
      [' caching', IDS.design],
    ] as const) {
      const refused = failure(await createSkill(name.trim(), parentId));

      expect(refused).toBeInstanceOf(SkillNameTaken);
      expect(refused).toMatchObject({ archived: false });
    }

    // An unavailable inherited one's name is free, and so is one in another place.
    expect(Exit.isSuccess(await createSkill('Accessibility'))).toBe(true);
    expect(Exit.isSuccess(await createSkill('Sharding', IDS.design))).toBe(true);
    expect(Exit.isSuccess(await createSkill('Graphs', IDS.design))).toBe(true);
  });

  it('can’t be renamed to one, but keeps its own name in another case', async () => {
    const mine = await skill('algorithms');
    const other = await skill('Other');

    await persona('Backend', [IDS.backend]);

    expect(failure(await renameSkill(other.id, 'Algorithms'))).toBeInstanceOf(SkillNameTaken);
    expect(value(await renameSkill(mine.id, 'ALGORITHMS')).name).toBe('ALGORITHMS');
    expect(value(await renameSkill(mine.id, 'ALGORITHMS')).name).toBe('ALGORITHMS');
  });

  it('says whether the user’s own is archived when one of theirs has the name too', async () => {
    const mine = await skill('System design');

    await run(Skills.use((service) => service.update(userId, mine.id, { archived: true })));
    await persona('Backend', [IDS.backend]);

    expect(failure(await createSkill('System design'))).toMatchObject({ archived: true });
  });
});
