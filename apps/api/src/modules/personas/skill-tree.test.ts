// The Skill tree's pure rules (skill-tree.ts): what the tree holds, and `checkNamedSkills`, which
// every module that names Skills uses as it is.
import { describe, expect, it } from 'vitest';
import { Cause, Effect, Exit } from 'effect';
import { SkillArchived, SkillNotFound } from '@roundtable/contract';
import { FIXTURE, IDS, UNKNOWN } from './archetype-fixture.js';
import type { ArchetypeFiles } from './archetypes/types.js';
import {
  canHide,
  checkNamedSkills,
  lostSubskills,
  resolveInTree,
  skillTree,
  skillsOfPersona,
  type PersonaInheritance,
  type ResolvedSkill,
  type SkillRow,
} from './skill-tree.js';

const A = 'aaaaaaaa-0000-4000-8000-000000000000';
const B = 'bbbbbbbb-0000-4000-8000-000000000000';
const C = 'cccccccc-0000-4000-8000-000000000000';
const D = 'dddddddd-0000-4000-8000-000000000000';

const NO_FILES: ArchetypeFiles = { archetypes: [], skills: [] };

const row = (fields: Partial<SkillRow> & Pick<SkillRow, 'id' | 'name'>): SkillRow => ({
  parentId: null,
  archivedAt: null,
  ...fields,
});

/** The tree of the user's own `rows` alone, with no files and no Personas. */
const ownTree = (rows: readonly SkillRow[]) => skillTree(rows, NO_FILES, []);

const persona = (fields: Partial<PersonaInheritance> = {}): PersonaInheritance => ({
  id: crypto.randomUUID(),
  archetypeIds: [],
  hiddenIds: [],
  ...fields,
});

/** The fixture's tree for the user's `rows` and `personas`. */
const tree = (personas: readonly PersonaInheritance[], rows: readonly SkillRow[] = []) =>
  skillTree(rows, FIXTURE, personas);

/** Each node of `nodes` and each subskill's id, with whether it's available. */
const availability = (nodes: ReturnType<typeof tree>) =>
  Object.fromEntries(
    nodes.flatMap((node) => [
      [node.id, node.available],
      ...node.subskills.map((sub) => [sub.id, sub.available] as const),
    ]),
  );

describe('skillTree with the Archetype files', () => {
  it('holds every Skill in the files, unavailable with no Persona based on one', () => {
    const nodes = tree([]);

    expect(nodes.map((node) => node.name)).toEqual([
      'Accessibility',
      'Algorithms',
      'Retired skill',
      'System design',
    ]);
    expect(nodes.every((node) => !node.available)).toBe(true);
    expect(nodes.find((node) => node.id === IDS.design)).toEqual({
      id: IDS.design,
      name: 'System design',
      inherited: true,
      available: false,
      archivedAt: null,
      interviewTypes: ['system_design'],
      otherId: null,
      subskills: [IDS.queues, IDS.caching, IDS.sharding].map((id, index) => ({
        id,
        name: ['Queues', 'Caching', 'Sharding'][index],
        inherited: true,
        available: false,
        archivedAt: null,
        otherId: null,
      })),
    });
  });

  it('puts the user’s own subskills after the file’s, by name, and sorts every Skill by name', () => {
    const nodes = tree(
      [persona({ archetypeIds: [IDS.backend] })],
      [
        row({ id: A, name: 'zebra', parentId: IDS.design }),
        row({ id: B, name: 'Apples', parentId: IDS.design.toUpperCase() }),
        row({ id: C, name: 'Behavioral' }),
      ],
    );

    expect(nodes.map((node) => node.name)).toEqual([
      'Accessibility',
      'Algorithms',
      'Behavioral',
      'Retired skill',
      'System design',
    ]);
    expect(nodes.at(-1)?.subskills.map((sub) => sub.id)).toEqual([
      IDS.queues,
      IDS.caching,
      IDS.sharding,
      B,
      A,
    ]);
  });

  it('makes what a Persona inherits available, archived Personas too, but nothing retired', () => {
    const nodes = tree([persona({ archetypeIds: [IDS.backend] })]);

    expect(availability(nodes)).toMatchObject({
      [IDS.design]: true,
      [IDS.queues]: true,
      [IDS.caching]: true,
      [IDS.sharding]: false,
      [IDS.algorithms]: true,
      [IDS.graphs]: true,
      [IDS.retiredSkill]: false,
      [IDS.underRetired]: false,
      [IDS.accessibility]: false,
    });
  });

  it('keeps a retired Archetype giving what it holds to a Persona based on it', () => {
    expect(availability(tree([persona({ archetypeIds: [IDS.retiredArchetype] })]))).toMatchObject({
      [IDS.accessibility]: true,
      [IDS.contrast]: true,
    });
  });

  it('makes nothing available that every Persona with it hides', () => {
    const nodes = tree([
      persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.design] }),
      persona({ archetypeIds: [IDS.frontend] }),
    ]);

    expect(availability(nodes)).toMatchObject({
      [IDS.design]: false,
      [IDS.caching]: false,
      [IDS.algorithms]: true,
    });
  });

  it('makes a subskill available only through a Persona that has its Skill and doesn’t hide it', () => {
    // One hides the subskill, the other its Skill: neither has the subskill.
    const nodes = tree([
      persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] }),
      persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.design.toUpperCase()] }),
    ]);

    expect(availability(nodes)).toMatchObject({
      [IDS.design]: true,
      [IDS.caching]: false,
      [IDS.queues]: true,
    });
  });

  it('makes the user’s own subskill under an inherited Skill available only while that Skill is', () => {
    const rows = [
      row({ id: A, name: 'Mine', parentId: IDS.design }),
      row({ id: B, name: 'Archived', parentId: IDS.design, archivedAt: new Date() }),
    ];

    expect(availability(tree([], rows))).toMatchObject({ [A]: false, [B]: false });
    expect(availability(tree([persona({ archetypeIds: [IDS.backend] })], rows))).toMatchObject({
      [A]: true,
      [B]: false,
    });
  });

  it('leaves out what a saved id the files don’t have would give, and a row under it', () => {
    const nodes = tree(
      [persona({ archetypeIds: [UNKNOWN], hiddenIds: [UNKNOWN] })],
      [row({ id: A, name: 'Orphan', parentId: UNKNOWN })],
    );

    expect(nodes.some((node) => node.available)).toBe(false);
    expect(nodes.flatMap((node) => node.subskills).some((sub) => sub.id === A)).toBe(false);
  });
});

describe('skillsOfPersona', () => {
  it('answers what it inherits and doesn’t hide and its own Skills, by name, each with its subskills', () => {
    const backend = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] });

    const rows = [
      row({ id: A, name: 'Behavioral' }),
      row({ id: B, name: 'Stories', parentId: A }),
      row({ id: C, name: 'Mine', parentId: IDS.design }),
    ];

    expect(skillsOfPersona(tree([backend], rows), FIXTURE, backend, [A])).toEqual({
      hiddenSkillIds: [IDS.caching],
      allSkills: [
        { id: IDS.algorithms, inherited: true, subskillIds: [IDS.graphs] },
        { id: A, inherited: false, subskillIds: [B] },
        // The retired subskill isn't available, so it isn't one of them.
        { id: IDS.design, inherited: true, subskillIds: [IDS.queues, C] },
      ],
    });
  });

  it('leaves out a subskill this Persona hides that another makes available', () => {
    const hider = persona({ archetypeIds: [IDS.frontend], hiddenIds: [IDS.graphs] });
    const nodes = tree([hider, persona({ archetypeIds: [IDS.frontend] })]);

    expect(skillsOfPersona(nodes, FIXTURE, hider, []).allSkills).toEqual([
      { id: IDS.algorithms, inherited: true, subskillIds: [] },
    ]);
  });

  it('lists a hidden Skill alone, not the subskills it hid under it, and no kept hide', () => {
    const backend = persona({
      archetypeIds: [IDS.frontend],
      hiddenIds: [IDS.algorithms, IDS.graphs, IDS.design, IDS.sharding, UNKNOWN],
    });

    expect(skillsOfPersona(tree([backend]), FIXTURE, backend, [])).toEqual({
      hiddenSkillIds: [IDS.algorithms],
      allSkills: [],
    });
  });

  it('lists no retired subskill it hides', () => {
    const backend = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.sharding] });

    expect(skillsOfPersona(tree([backend]), FIXTURE, backend, []).hiddenSkillIds).toEqual([]);
  });
});

describe('canHide', () => {
  const backend = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.algorithms] });

  it.each([
    ['a Skill it inherits', IDS.design],
    ['a Skill it hides already', IDS.algorithms],
    ['a subskill of a Skill it has', IDS.caching.toUpperCase()],
  ])('takes %s', (_case, id) => {
    expect(canHide(FIXTURE, backend, id)).toBe(true);
  });

  it.each([
    ['a subskill of a Skill it hides', IDS.graphs],
    ['a retired Skill', IDS.retiredSkill],
    ['a retired subskill', IDS.sharding],
    ['a Skill of an Archetype it isn’t based on', IDS.accessibility],
    ['an id the files don’t have', UNKNOWN],
  ])('refuses %s', (_case, id) => {
    expect(canHide(FIXTURE, backend, id)).toBe(false);
  });
});

describe('lostSubskills', () => {
  it('lists the user’s own subskills that go from available to unavailable, and nothing inherited', () => {
    const rows = [
      row({ id: A, name: 'Mine', parentId: IDS.design }),
      row({ id: B, name: 'Under algorithms', parentId: IDS.algorithms }),
    ];

    const before = tree([persona({ archetypeIds: [IDS.backend] })], rows);
    const after = tree([persona({ archetypeIds: [IDS.frontend] })], rows);

    expect(lostSubskills(before, after)).toEqual([{ id: A, name: 'Mine' }]);
    expect(lostSubskills(after, before)).toEqual([]);
  });
});

describe('skillTree', () => {
  it('leaves out a row whose parent isn’t a top-level Skill', () => {
    const nodes = ownTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A }),
      row({ id: C, name: 'Under a subskill', parentId: B }),
      row({ id: D, name: 'Orphan', parentId: '00000000-0000-4000-8000-000000000000' }),
    ]);

    expect(nodes.map((node) => [node.id, node.subskills.map((sub) => sub.id)])).toEqual([[A, [B]]]);
  });

  it('finds a subskill whose parent id is in another case', () => {
    const nodes = ownTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A.toUpperCase() }),
    ]);

    expect(nodes[0]?.subskills.map((sub) => sub.id)).toEqual([B]);
  });

  it('orders names that differ only in case by id', () => {
    const nodes = ownTree([row({ id: B, name: 'sql' }), row({ id: A, name: 'SQL' })]);

    expect(nodes.map((node) => node.id)).toEqual([A, B]);
  });
});

describe('resolveInTree', () => {
  it('answers each id by its node, ignoring case, keyed as given', () => {
    const nodes = ownTree([
      row({ id: A, name: 'System design', archivedAt: new Date() }),
      row({ id: B, name: 'Caching', parentId: A }),
    ]);

    const found = resolveInTree(nodes, [B.toUpperCase(), C]);

    expect([...found]).toEqual([
      [B.toUpperCase(), { id: B, otherId: null, parentId: A, available: false }],
    ]);
  });
});

describe('checkNamedSkills', () => {
  const available = (id: string): ResolvedSkill => ({
    id,
    otherId: null,
    parentId: null,
    available: true,
  });

  const unavailable = (id: string, otherId: string | null = null): ResolvedSkill => ({
    id,
    otherId,
    parentId: null,
    available: false,
  });

  const run = (
    found: ReadonlyMap<string, ResolvedSkill>,
    sent: readonly string[],
    already: readonly string[] = [],
  ) => Effect.runSyncExit(checkNamedSkills(found, sent, already));

  const failure = (exit: Exit.Exit<unknown, unknown>) =>
    Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

  it('keeps every available id, in the order sent', () => {
    const exit = run(
      new Map([
        [B, available(B)],
        [A, available(A)],
      ]),
      [B, A],
    );

    expect(exit).toEqual(Exit.succeed([B, A]));
  });

  it('refuses an id missing from what was found with SkillNotFound', () => {
    expect(failure(run(new Map([[A, available(A)]]), [A, C]))).toBeInstanceOf(SkillNotFound);
  });

  it('keeps a missing id the row holds already, ignoring case', () => {
    expect(run(new Map(), [C.toUpperCase()], [C])).toEqual(Exit.succeed([C.toUpperCase()]));
  });

  it('refuses an unavailable id the row doesn’t hold with SkillArchived', () => {
    expect(failure(run(new Map([[A, unavailable(A)]]), [A], [B]))).toBeInstanceOf(SkillArchived);
  });

  it('keeps an unavailable id when the row holds the same node, by either of its ids', () => {
    expect(run(new Map([[A, unavailable(A)]]), [A], [A.toUpperCase()])).toEqual(Exit.succeed([A]));
    expect(run(new Map([[B, unavailable(A, B)]]), [B], [A])).toEqual(Exit.succeed([B]));
    expect(run(new Map([[A, unavailable(A, B)]]), [A], [B])).toEqual(Exit.succeed([A]));
  });

  it('fails on the first bad id sent, in order', () => {
    const found = new Map([[A, unavailable(A)]]);

    expect(failure(run(found, [C, A]))).toBeInstanceOf(SkillNotFound);
    expect(failure(run(found, [A, C]))).toBeInstanceOf(SkillArchived);
  });

  it('keeps the first of two ids for one node, and of one id sent twice', () => {
    const node = { id: A, otherId: B, parentId: null, available: true };

    const found = new Map([
      [B, node],
      [A, node],
      [A.toUpperCase(), node],
    ]);

    expect(run(found, [B, A, A.toUpperCase()])).toEqual(Exit.succeed([B]));
    expect(run(new Map(), [C, C.toUpperCase()], [C])).toEqual(Exit.succeed([C]));
  });

  it('keeps nothing when nothing is sent', () => {
    expect(run(new Map(), [], [A])).toEqual(Exit.succeed([]));
  });
});
