// Personas based on Archetypes (ADR-0134, ADR-0138), through personas' services built with a small
// fixture of Archetype files (archetype-fixture.ts) on the real database: what a Persona inherits
// and hides, what that makes available in the tree, and what the user's own Skills may then do.
// The endpoints, with the real files, are in personas.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Cause, Effect, Exit, Layer } from 'effect';
import {
  ArchetypeNotFound,
  LosesOwnItems,
  SkillAlreadyMatched,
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

const archiveSkill = (id: string) =>
  run(Skills.use((service) => service.update(userId, id, { archived: true })));

/** Matches the user's Skill `id` to `standsFor` (null undoes it), with `name` when it's given. */
const match = (id: string, standsFor: string | null, name?: string, owner = userId) =>
  run(
    Skills.use((service) =>
      service.update(owner, id, name === undefined ? { standsFor } : { standsFor, name }),
    ),
  );

/** The user's Skills as the list answers them, by id. */
const skillsById = async (owner = userId) =>
  new Map(
    value(await run(Skills.use((service) => service.list(owner)))).map((each) => [each.id, each]),
  );

/** The tree's node or subskill whose id, or other id, is `id`. */
const nodeOf = async (id: string, owner = userId) =>
  (await tree(owner))
    .flatMap((node) => [node, ...node.subskills])
    .find((node) => node.id === id || node.otherId === id);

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

describe('the Archetypes listed', () => {
  it('are every one in the files, in their order, each with its name and Skills, retired ones marked', async () => {
    const listed = await Effect.runPromise(
      Archetypes.use((service) => service.list()).pipe(Effect.provide(Archetypes.layer(FIXTURE))),
    );

    expect(listed).toEqual([
      {
        id: IDS.backend,
        name: 'Backend',
        skillIds: [IDS.design, IDS.algorithms, IDS.retiredSkill],
        retired: false,
      },
      { id: IDS.frontend, name: 'Frontend', skillIds: [IDS.algorithms], retired: false },
      {
        id: IDS.retiredArchetype,
        name: 'Old kind',
        skillIds: [IDS.accessibility],
        retired: true,
      },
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

const addToPersona = (id: string, skillId: string) =>
  run(Personas.use((service) => service.addSkill(userId, id, skillId)));

const removeFromPersona = (id: string, skillId: string) =>
  run(Personas.use((service) => service.removeSkill(userId, id, skillId)));

describe('matching a Skill of the user’s to an inherited one', () => {
  it('answers standsFor on each Skill, null when there’s none, and undoes it with null', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Design');
    const other = await skill('Other');

    expect(value(await match(mine.id, IDS.design.toUpperCase())).standsFor).toBe(IDS.design);
    expect((await skillsById()).get(mine.id)?.standsFor).toBe(IDS.design);
    expect((await skillsById()).get(other.id)?.standsFor).toBeNull();
    expect(value(await match(mine.id, null)).standsFor).toBeNull();
    expect((await nodeOf(mine.id))?.id).toBe(mine.id);
  });

  it('makes one node of the two, the inherited one, available though mine is archived', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Design');
    const mineUnder = await skill('Zones', mine.id);
    const theirsUnder = await skill('Backpressure', IDS.design);

    await match(mine.id, IDS.design);
    await archiveSkill(mine.id);

    const node = (await tree()).find((each) => each.id === IDS.design);

    expect(node).toMatchObject({
      id: IDS.design,
      name: 'System design',
      inherited: true,
      available: true,
      archivedAt: null,
      interviewTypes: ['system_design'],
      otherId: mine.id,
    });
    expect(node?.subskills.map((sub) => sub.id)).toEqual([
      IDS.queues,
      IDS.caching,
      IDS.sharding,
      theirsUnder.id,
      mineUnder.id,
    ]);
    expect((await tree()).some((each) => each.id === mine.id)).toBe(false);
  });

  it('makes the node mine once the inherited one isn’t available, its subskills unavailable', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Design');

    await match(mine.id, IDS.design);
    await hide(backend.id, IDS.design, true);

    expect(await nodeOf(IDS.design)).toMatchObject({
      id: mine.id,
      name: 'Design',
      inherited: false,
      available: true,
      archivedAt: null,
      interviewTypes: ['system_design'],
      otherId: IDS.design,
    });
    expect(await available(IDS.caching)).toBe(false);
  });

  it('matches a subskill only to an inherited subskill of the same node', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Design');
    const sub = await skill('My caching', mine.id);
    const theirs = await skill('My queues', IDS.design);

    // Mine stands for nothing yet: its subskills have no inherited ones to match.
    expect(failure(await match(sub.id, IDS.caching))).toBeInstanceOf(SkillNotFound);

    await match(mine.id, IDS.design);

    expect(value(await match(sub.id, IDS.caching)).standsFor).toBe(IDS.caching);
    expect(value(await match(theirs.id, IDS.queues)).standsFor).toBe(IDS.queues);

    for (const [id, target] of [
      [sub.id, IDS.graphs],
      [sub.id, IDS.algorithms],
      [mine.id, IDS.graphs],
      [mine.id, UNKNOWN],
      [mine.id, theirs.id],
    ] as const) {
      expect(failure(await match(id, target))).toBeInstanceOf(SkillNotFound);
    }
  });

  it('refuses an inherited one that isn’t available with SkillArchived', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    for (const target of [IDS.accessibility, IDS.retiredSkill]) {
      expect(failure(await match(mine.id, target))).toBeInstanceOf(SkillArchived);
    }

    await hide(backend.id, IDS.caching);
    await match(mine.id, IDS.design);

    const sub = await skill('Sub', mine.id);

    expect(failure(await match(sub.id, IDS.caching))).toBeInstanceOf(SkillArchived);
    expect((await skillsById()).get(sub.id)?.standsFor).toBeNull();
  });

  it('refuses one another Skill of mine stands for with SkillAlreadyMatched', async () => {
    await persona('Backend', [IDS.backend]);

    const first = await skill('First');
    const second = await skill('Second');

    await match(first.id, IDS.design);

    expect(failure(await match(second.id, IDS.design))).toBeInstanceOf(SkillAlreadyMatched);
    expect((await skillsById()).get(second.id)?.standsFor).toBeNull();
  });

  it('replaces a match, and undoes the matches of the subskills stored under mine', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');
    // Stored under the inherited id, before the match.
    const theirs = await skill('My queues', IDS.design);

    await match(mine.id, IDS.design);

    const sub = await skill('My caching', mine.id);

    await match(sub.id, IDS.caching);
    await match(theirs.id, IDS.queues);

    expect(value(await match(mine.id, IDS.algorithms)).standsFor).toBe(IDS.algorithms);

    const after = await skillsById();

    expect(after.get(sub.id)?.standsFor).toBeNull();
    // One stored under the inherited id keeps its own.
    expect(after.get(theirs.id)?.standsFor).toBe(IDS.queues);
  });

  it('undoes a match with null, and the subskills’ under mine, never asking', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    const sub = await skill('My caching', mine.id);

    await match(sub.id, IDS.caching);
    await hide(backend.id, IDS.design, true);

    expect(value(await match(mine.id, null)).standsFor).toBeNull();
    expect((await skillsById()).get(sub.id)?.standsFor).toBeNull();
  });

  it('takes the id it stands for already as a no-op, even unavailable, undoing nothing', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    const sub = await skill('My caching', mine.id);

    await match(sub.id, IDS.caching);
    await hide(backend.id, IDS.design, true);

    expect(value(await match(mine.id, IDS.design.toUpperCase())).standsFor).toBe(IDS.design);
    expect((await skillsById()).get(sub.id)?.standsFor).toBe(IDS.caching);
  });

  it('judges a name sent with it against the new match, and saves both or neither', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');
    const other = await skill('Other');

    // Its own match's name is free to it.
    expect(value(await match(mine.id, IDS.design, 'System design')).name).toBe('System design');

    // Another available inherited one's isn't, and then the match isn't saved either.
    expect(failure(await match(other.id, IDS.algorithms, 'System design'))).toBeInstanceOf(
      SkillNameTaken,
    );
    expect((await skillsById()).get(other.id)).toMatchObject({ name: 'Other', standsFor: null });
  });

  it('refuses a match that puts two of my subskills with one name under one node', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');

    await skill('Zones', mine.id);
    await skill('ZONES', IDS.design);

    const refused = failure(await match(mine.id, IDS.design));

    expect(refused).toBeInstanceOf(SkillNameTaken);
    expect(refused).toMatchObject({ archived: false });
    expect((await skillsById()).get(mine.id)?.standsFor).toBeNull();
  });

  it('takes a name under the node only when no Skill of mine under either id has it', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');
    // Stored under the inherited id, before the match.
    const archived = await skill('Zones', IDS.design);

    await archiveSkill(archived.id);
    await match(mine.id, IDS.design);

    const sub = await skill('My caching', mine.id);

    for (const parentId of [mine.id, IDS.design]) {
      expect(failure(await createSkill('zones', parentId))).toMatchObject({ archived: true });
      expect(failure(await createSkill('Queues', parentId))).toBeInstanceOf(SkillNameTaken);
    }

    expect(failure(await renameSkill(sub.id, 'zones'))).toMatchObject({ archived: true });
    expect(failure(await renameSkill(sub.id, 'Queues'))).toBeInstanceOf(SkillNameTaken);

    // A subskill may have the name of the one it stands for.
    await match(sub.id, IDS.caching);

    expect(value(await renameSkill(sub.id, 'Caching')).name).toBe('Caching');
  });

  it('stores a subskill added to a matched node under mine, by either id', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    expect((await skill('First', IDS.design)).parentId).toBe(mine.id);
    expect((await skill('Second', mine.id)).parentId).toBe(mine.id);

    await match(mine.id, null);

    const node = (await tree()).find((each) => each.id === mine.id);

    expect(node?.subskills.map((sub) => sub.name)).toEqual(['First', 'Second']);
  });

  it('resolves either id to the one node', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    const found = value(
      await run(Skills.use((service) => service.resolve(userId, [mine.id, IDS.design]))),
    );

    expect(found.get(mine.id)).toEqual(found.get(IDS.design));
    expect(found.get(mine.id)).toMatchObject({ id: IDS.design, otherId: mine.id });
  });

  it('rewrites nothing a Persona names', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await addToPersona(backend.id, mine.id);
    await hide(backend.id, IDS.caching);
    await match(mine.id, IDS.design);
    await match(mine.id, null);

    expect(await reread(backend.id)).toMatchObject({
      skillIds: [mine.id],
      hiddenSkillIds: [IDS.caching],
    });
  });
});

describe('a Persona with a matched Skill', () => {
  it('has it once, by its node’s id', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    const added = value(await addToPersona(backend.id, mine.id));

    expect(added.skillIds).toEqual([mine.id]);
    expect(added.allSkills.map((each) => [each.id, each.inherited])).toEqual([
      [IDS.algorithms, true],
      [IDS.design, true],
    ]);
  });

  it('keeps a Skill it inherits and hides hidden though mine was added, and hides mine for a hidden subskill', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    const sub = await skill('My caching', mine.id);

    await match(sub.id, IDS.caching);
    await hide(backend.id, IDS.caching);

    expect(
      value(await addToPersona(backend.id, mine.id)).allSkills.find(
        (each) => each.id === IDS.design,
      )?.subskillIds,
    ).toEqual([IDS.queues]);

    const hidden = value(await hide(backend.id, IDS.design, true));

    expect(hidden.hiddenSkillIds).toEqual([IDS.design]);
    expect(hidden.allSkills.map((each) => each.id)).toEqual([IDS.algorithms]);
  });

  it('hides only by the inherited id', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    expect(failure(await hide(backend.id, mine.id))).toBeInstanceOf(SkillNotFound);
  });

  it('takes mine, archived, while its node is available', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const other = await persona('Other');
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);
    await archiveSkill(mine.id);

    expect(value(await addToPersona(other.id, mine.id)).allSkills).toEqual([
      { id: IDS.design, inherited: false, subskillIds: [IDS.queues, IDS.caching] },
    ]);

    await hide(backend.id, IDS.design);
    await removeFromPersona(other.id, mine.id);

    expect(failure(await addToPersona(other.id, mine.id))).toBeInstanceOf(SkillArchived);
  });
});

describe('losing the user’s own subskills of a matched Skill', () => {
  it('lists one whose node goes, found by either id, but not one that goes on as its own', async () => {
    const backend = await persona('Backend', [IDS.backend]);
    const mine = await skill('Mine');

    await match(mine.id, IDS.design);

    const sub = await skill('My caching', mine.id);

    await match(sub.id, IDS.caching);

    // Hiding the subskill leaves mine as a node of its own, available.
    expect(Exit.isSuccess(await hide(backend.id, IDS.caching))).toBe(true);
    expect(await available(sub.id)).toBe(true);

    await show(backend.id, IDS.caching);
    await archiveSkill(mine.id);

    const refused = failure(await hide(backend.id, IDS.design));

    expect(refused).toBeInstanceOf(LosesOwnItems);
    expect(refused).toMatchObject({ subskills: [{ id: sub.id, name: 'My caching' }] });
  });
});

describe('another user and matching', () => {
  it('is SkillNotFound for their Skill, or a standsFor of theirs, and stores nothing', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');
    const other = await signUp(t);

    const theirs = value(
      await run(Skills.use((service) => service.create(other.user.id, { name: 'Theirs' }))),
    );

    expect(failure(await match(theirs.id, IDS.design))).toBeInstanceOf(SkillNotFound);
    expect(failure(await match(mine.id, theirs.id))).toBeInstanceOf(SkillNotFound);
    expect((await skillsById(other.user.id)).get(theirs.id)?.standsFor).toBeNull();
    expect((await skillsById()).get(mine.id)?.standsFor).toBeNull();
  });

  it('lets two users each match a Skill to the same inherited one', async () => {
    await persona('Backend', [IDS.backend]);

    const mine = await skill('Mine');
    const other = await signUp(t);

    await createPersona('Backend', [IDS.backend], other.user.id);

    const theirs = value(
      await run(Skills.use((service) => service.create(other.user.id, { name: 'Theirs' }))),
    );

    expect(value(await match(mine.id, IDS.design)).standsFor).toBe(IDS.design);
    expect(value(await match(theirs.id, IDS.design, undefined, other.user.id)).standsFor).toBe(
      IDS.design,
    );
  });
});
