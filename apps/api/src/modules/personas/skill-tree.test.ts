// The Skill tree (skill-tree.ts), through its interface: one `SkillTree` built from rows, the
// fixture's Archetype files and Personas, asked what it holds; and `checkNamedSkills`, which every
// module that names Skills uses as it is.
import { describe, expect, it } from 'vitest';
import { Cause, Effect, Exit } from 'effect';
import {
  SkillAlreadyMatched,
  SkillArchived,
  SkillNameTaken,
  SkillNotFound,
} from '@roundtable/contract';
import { FIXTURE, IDS, UNKNOWN } from './archetype-fixture.js';
import type { ArchetypeFiles } from './archetypes/types.js';
import {
  SkillTree,
  checkNamedSkills,
  type OwnExercise,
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
  standsFor: null,
  archivedAt: null,
  ...fields,
});

/** The tree of the user's own `rows` alone, with no files and no Personas. */
const ownTree = (rows: readonly SkillRow[]) => SkillTree.of(rows, NO_FILES, []);

const persona = (fields: Partial<PersonaInheritance> = {}): PersonaInheritance => ({
  id: crypto.randomUUID(),
  archetypeIds: [],
  hiddenIds: [],
  ...fields,
});

/** The fixture's tree for the user's `rows` and `personas`. */
const tree = (personas: readonly PersonaInheritance[], rows: readonly SkillRow[] = []) =>
  SkillTree.of(rows, FIXTURE, personas);

/** The nodes of the fixture's tree for the user's `rows` and `personas`. */
const nodesOf = (personas: readonly PersonaInheritance[], rows: readonly SkillRow[] = []) =>
  tree(personas, rows).nodes;

/** Each node of `of` and each subskill's id, with whether it's available. */
const availability = (of: SkillTree) =>
  Object.fromEntries(
    of.nodes.flatMap((node) => [
      [node.id, node.available],
      ...node.subskills.map((sub) => [sub.id, sub.available] as const),
    ]),
  );

const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

describe('the Skill tree’s nodes, with the Archetype files', () => {
  it('holds every Skill in the files, unavailable with no Persona based on one', () => {
    const nodes = nodesOf([]);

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

  it('answers each Skill with every Interview type and subskill its file gives, retired ones too', () => {
    const nodes = nodesOf([persona({ archetypeIds: [IDS.frontend] })]);

    expect(nodes.find((node) => node.id === IDS.algorithms)).toEqual({
      id: IDS.algorithms,
      name: 'Algorithms',
      inherited: true,
      available: true,
      archivedAt: null,
      interviewTypes: ['algorithms', 'coding'],
      otherId: null,
      subskills: [
        {
          id: IDS.graphs,
          name: 'Graphs',
          inherited: true,
          available: true,
          archivedAt: null,
          otherId: null,
        },
      ],
    });
    expect(nodes.find((node) => node.id === IDS.retiredSkill)).toEqual({
      id: IDS.retiredSkill,
      name: 'Retired skill',
      inherited: true,
      available: false,
      archivedAt: null,
      interviewTypes: [],
      otherId: null,
      subskills: [
        {
          id: IDS.underRetired,
          name: 'Under retired',
          inherited: true,
          available: false,
          archivedAt: null,
          otherId: null,
        },
      ],
    });
  });

  it('puts the user’s own subskills after the file’s, by name, and sorts every Skill by name', () => {
    const nodes = nodesOf(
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
    expect(availability(tree([persona({ archetypeIds: [IDS.backend] })]))).toMatchObject({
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
    const hidden = tree([
      persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.design] }),
      persona({ archetypeIds: [IDS.frontend] }),
    ]);

    expect(availability(hidden)).toMatchObject({
      [IDS.design]: false,
      [IDS.caching]: false,
      [IDS.algorithms]: true,
    });
  });

  it('makes a subskill available only through a Persona that has its Skill and doesn’t hide it', () => {
    // One hides the subskill, the other its Skill: neither has the subskill.
    const hidden = tree([
      persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] }),
      persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.design.toUpperCase()] }),
    ]);

    expect(availability(hidden)).toMatchObject({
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
    const nodes = nodesOf(
      [persona({ archetypeIds: [UNKNOWN], hiddenIds: [UNKNOWN] })],
      [row({ id: A, name: 'Orphan', parentId: UNKNOWN })],
    );

    expect(nodes.some((node) => node.available)).toBe(false);
    expect(nodes.flatMap((node) => node.subskills).some((sub) => sub.id === A)).toBe(false);
  });
});

describe('a Skill of the user’s matched to an inherited one', () => {
  const backend = persona({ archetypeIds: [IDS.backend] });
  const archived = new Date('2026-12-01T00:00:00.000Z');

  // Mine stands for System design: one subskill of mine under each id, one under mine matched.
  const rows = [
    row({ id: A, name: 'Design', standsFor: IDS.design, archivedAt: archived }),
    row({ id: B, name: 'Zones', parentId: A }),
    row({ id: C, name: 'Backpressure', parentId: IDS.design }),
    row({ id: D, name: 'My caching', parentId: A, standsFor: IDS.caching }),
  ];

  it('is one node, the inherited one, while that one is available, even with mine archived', () => {
    const node = nodesOf([backend], rows).find((each) => each.id === IDS.design);

    expect(node).toEqual({
      id: IDS.design,
      name: 'System design',
      inherited: true,
      available: true,
      archivedAt: null,
      interviewTypes: ['system_design'],
      otherId: A,
      subskills: [
        {
          id: IDS.queues,
          name: 'Queues',
          inherited: true,
          available: true,
          archivedAt: null,
          otherId: null,
        },
        {
          id: IDS.caching,
          name: 'Caching',
          inherited: true,
          available: true,
          archivedAt: null,
          otherId: D,
        },
        {
          id: IDS.sharding,
          name: 'Sharding',
          inherited: true,
          available: false,
          archivedAt: null,
          otherId: null,
        },
        {
          id: C,
          name: 'Backpressure',
          inherited: false,
          available: true,
          archivedAt: null,
          otherId: null,
        },
        {
          id: B,
          name: 'Zones',
          inherited: false,
          available: true,
          archivedAt: null,
          otherId: null,
        },
      ],
    });
    expect(nodesOf([backend], rows).some((each) => each.id === A)).toBe(false);
  });

  it('is mine while the inherited one isn’t available, with its Interview types and its subskills unavailable', () => {
    const node = nodesOf([], rows).find((each) => each.id === A);

    expect(node).toEqual({
      id: A,
      name: 'Design',
      inherited: false,
      available: false,
      archivedAt: archived,
      interviewTypes: ['system_design'],
      otherId: IDS.design,
      subskills: [
        {
          id: IDS.queues,
          name: 'Queues',
          inherited: true,
          available: false,
          archivedAt: null,
          otherId: null,
        },
        {
          id: IDS.sharding,
          name: 'Sharding',
          inherited: true,
          available: false,
          archivedAt: null,
          otherId: null,
        },
        {
          id: C,
          name: 'Backpressure',
          inherited: false,
          available: false,
          archivedAt: null,
          otherId: null,
        },
        {
          id: D,
          name: 'My caching',
          inherited: false,
          available: false,
          archivedAt: null,
          otherId: IDS.caching,
        },
        {
          id: B,
          name: 'Zones',
          inherited: false,
          available: false,
          archivedAt: null,
          otherId: null,
        },
      ],
    });
    expect(nodesOf([], rows).some((each) => each.id === IDS.design)).toBe(false);
  });

  it('keeps mine available, with mine, when it isn’t archived', () => {
    const active = rows.map((each) => (each.id === A ? { ...each, archivedAt: null } : each));
    expect(availability(tree([], active))).toMatchObject({
      [A]: true,
      [B]: true,
      [C]: true,
      [D]: true,
      [IDS.queues]: false,
    });
  });

  it('shows a matched subskill as mine, where mine go, while the inherited one is hidden', () => {
    const hider = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] });
    const node = nodesOf([hider], rows).find((each) => each.id === IDS.design);

    expect(node?.subskills.map((sub) => [sub.id, sub.otherId, sub.available])).toEqual([
      [IDS.queues, null, true],
      [IDS.sharding, null, false],
      [C, null, true],
      [D, IDS.caching, true],
      [B, null, true],
    ]);
  });

  it.each([
    ['an id the files don’t have', UNKNOWN],
    ['a subskill', IDS.caching],
  ])('ignores a top-level Skill’s standsFor of %s', (_case, standsFor) => {
    const nodes = nodesOf([backend], [row({ id: A, name: 'Mine', standsFor })]);

    expect(nodes.find((each) => each.id === A)).toMatchObject({ otherId: null, inherited: false });
    expect(nodes.find((each) => each.id === IDS.design)?.otherId).toBeNull();
  });

  it('ignores a subskill’s standsFor of another node’s subskill, and a second match by id', () => {
    const nodes = nodesOf(
      [backend],
      [
        row({ id: A, name: 'Mine', standsFor: IDS.design }),
        row({ id: B, name: 'Second', standsFor: IDS.design }),
        row({ id: C, name: 'Graphs too', parentId: A, standsFor: IDS.graphs }),
      ],
    );

    expect(nodes.find((each) => each.id === IDS.design)?.otherId).toBe(A);
    expect(nodes.find((each) => each.id === B)?.otherId).toBeNull();
    expect(nodes.flatMap((each) => each.subskills).find((sub) => sub.id === C)?.otherId).toBeNull();
  });

  it('resolves either id to the node', () => {
    const found = tree([backend], rows).resolve([A, D]);

    expect(found.get(A)).toEqual({ id: IDS.design, otherId: A, parentId: null, available: true });
    expect(found.get(D)).toEqual({
      id: IDS.caching,
      otherId: D,
      parentId: IDS.design,
      available: true,
    });
  });

  it.each([
    ['its own id', IDS.design],
    ['its own id in upper case', IDS.design.toUpperCase()],
    ['the other id', A],
    ['the other id in upper case', A.toUpperCase()],
  ])('finds the node and nothing above it by %s', (_case, id) => {
    const matched = tree([backend], rows);
    const found = matched.find(id);

    expect(found?.skill.id).toBe(IDS.design);
    expect(found?.subskill).toBeNull();
  });

  it.each([
    ['the inherited subskill’s id', IDS.caching],
    ['mine that stands for it', D.toUpperCase()],
  ])('finds a matched subskill and the Skill it’s under by %s', (_case, id) => {
    const matched = tree([backend], rows);

    expect(matched.find(id)?.skill.id).toBe(IDS.design);
    expect(matched.find(id)?.subskill?.id).toBe(IDS.caching);
  });

  it('finds the same node by either id while it shows as mine', () => {
    const mineShowing = tree([], rows);

    expect(mineShowing.find(IDS.design)?.skill.id).toBe(A);
    expect(mineShowing.find(A)?.skill.id).toBe(A);
    expect(mineShowing.find(IDS.caching)?.subskill?.id).toBe(D);
  });

  it('finds nothing for an id it doesn’t hold', () => {
    expect(tree([backend], rows).find(UNKNOWN)).toBeUndefined();
  });

  it('answers the Skill in the files the node is or stands for', () => {
    const shown = tree([backend], rows);
    const mineShowing = tree([], rows);
    const design = shown.find(A)?.skill;
    const mine = mineShowing.find(A)?.skill;
    const ownOnly = ownTree([row({ id: B, name: 'Own' })]);
    const own = ownOnly.find(B)?.skill;

    expect(design && shown.inheritedSkillOf(design)?.id).toBe(IDS.design);
    expect(mine && mineShowing.inheritedSkillOf(mine)?.id).toBe(IDS.design);
    expect(own).toBeDefined();
    expect(own && ownOnly.inheritedSkillOf(own)).toBeUndefined();
  });

  it('is available by either id, ignoring case, while its node is', () => {
    const shown = tree([backend], rows);

    expect(shown.isAvailable(A.toUpperCase())).toBe(true);
    expect(shown.isAvailable(IDS.design)).toBe(true);
    expect(shown.isAvailable(IDS.sharding)).toBe(false);
    expect(shown.isAvailable(UNKNOWN)).toBe(false);
    expect(shown.availableIds.has(D)).toBe(true);
    expect(tree([], rows).isAvailable(A)).toBe(false);
  });
});

describe('ofPersona with a matched Skill', () => {
  const mine = row({ id: A, name: 'Design', standsFor: IDS.design });
  const myCaching = row({ id: B, name: 'My caching', parentId: A, standsFor: IDS.caching });

  it('has it once, by its node’s id, inherited and added', () => {
    const backend = persona({ archetypeIds: [IDS.backend] });

    expect(tree([backend], [mine, myCaching]).ofPersona(backend.id, [A]).allSkills).toEqual([
      { id: IDS.algorithms, inherited: true, subskillIds: [IDS.graphs] },
      { id: IDS.design, inherited: true, subskillIds: [IDS.queues, IDS.caching] },
    ]);
  });

  it('has mine by its node’s id when another Persona makes the inherited one available', () => {
    const other = persona({ archetypeIds: [IDS.backend] });
    const own = persona();

    expect(tree([other, own], [mine]).ofPersona(own.id, [A]).allSkills).toEqual([
      { id: IDS.design, inherited: false, subskillIds: [IDS.queues, IDS.caching] },
    ]);
  });

  it('keeps a hidden inherited Skill hidden though mine was added, by the inherited id', () => {
    const hider = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.design] });

    expect(tree([hider], [mine]).ofPersona(hider.id, [A])).toEqual({
      hiddenSkillIds: [IDS.design],
      allSkills: [{ id: IDS.algorithms, inherited: true, subskillIds: [IDS.graphs] }],
    });
  });

  it('hides mine that stands for a subskill it hides', () => {
    const hider = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] });
    const result = tree([hider], [mine, myCaching]).ofPersona(hider.id, []);

    expect(result.hiddenSkillIds).toEqual([IDS.caching]);
    expect(result.allSkills.find((each) => each.id === IDS.design)?.subskillIds).toEqual([
      IDS.queues,
    ]);
  });

  it('no longer hides mine with an old hide of a retired Skill, which isn’t inherited', () => {
    const retiredMine = row({ id: C, name: 'Old', standsFor: IDS.retiredSkill });
    const hider = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.retiredSkill] });

    expect(tree([hider], [retiredMine]).ofPersona(hider.id, [C])).toMatchObject({
      hiddenSkillIds: [],
      allSkills: expect.arrayContaining([{ id: C, inherited: false, subskillIds: [] }]),
    });
  });
});

describe('checkMatch', () => {
  const backend = persona({ archetypeIds: [IDS.backend] });

  const check = (
    rows: readonly SkillRow[],
    skillId: string,
    target: string,
    personas = [backend],
  ) => Effect.runSyncExit(tree(personas, rows).checkMatch(skillId, target));

  it('takes an available inherited Skill for a top-level Skill, in any case', () => {
    expect(check([row({ id: A, name: 'Mine' })], A, IDS.design.toUpperCase())).toEqual(Exit.void);
  });

  it('takes an available subskill of the node’s inherited Skill for a subskill, under either id', () => {
    const rows = [
      row({ id: A, name: 'Mine', standsFor: IDS.design }),
      row({ id: B, name: 'Under mine', parentId: A }),
      row({ id: C, name: 'Under theirs', parentId: IDS.design }),
    ];

    expect(check(rows, B, IDS.caching)).toEqual(Exit.void);
    expect(check(rows, C, IDS.queues)).toEqual(Exit.void);
  });

  it.each([
    ['an id the files don’t have', A, UNKNOWN],
    ['an id of the user’s own', A, B],
    ['a subskill, for a Skill', A, IDS.caching],
    ['a Skill, for a subskill', C, IDS.design],
    ['a subskill of another node', C, IDS.graphs],
    ['anything, for a Skill that isn’t one of the user’s', D, IDS.design],
  ])('refuses %s with SkillNotFound', (_case, skillId, target) => {
    const rows = [
      row({ id: A, name: 'Mine' }),
      row({ id: B, name: 'Other' }),
      row({ id: C, name: 'Sub', parentId: IDS.design }),
    ];

    expect(failure(check(rows, skillId, target))).toBeInstanceOf(SkillNotFound);
  });

  it('refuses a subskill under a Skill of mine that stands for nothing with SkillNotFound', () => {
    const rows = [row({ id: A, name: 'Mine' }), row({ id: B, name: 'Sub', parentId: A })];

    expect(failure(check(rows, B, IDS.caching))).toBeInstanceOf(SkillNotFound);
  });

  it.each([
    ['an unavailable Skill', IDS.accessibility],
    ['a retired Skill', IDS.retiredSkill],
  ])('refuses %s with SkillArchived', (_case, target) => {
    expect(failure(check([row({ id: A, name: 'Mine' })], A, target))).toBeInstanceOf(SkillArchived);
  });

  it('refuses an unavailable subskill with SkillArchived, though another of mine stands for it', () => {
    const rows = [
      row({ id: A, name: 'Taken', parentId: IDS.design, standsFor: IDS.caching }),
      row({ id: B, name: 'Mine', parentId: IDS.design }),
    ];

    const hider = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] });

    expect(failure(check(rows, B, IDS.caching, [hider]))).toBeInstanceOf(SkillArchived);
    expect(failure(check(rows, B, IDS.sharding))).toBeInstanceOf(SkillArchived);
  });

  it('refuses one another of mine stands for with SkillAlreadyMatched', () => {
    const rows = [
      row({ id: A, name: 'First', standsFor: IDS.design }),
      row({ id: B, name: 'Second' }),
    ];

    expect(failure(check(rows, B, IDS.design))).toBeInstanceOf(SkillAlreadyMatched);
  });

  it('refuses a match that puts two of my subskills with one name under one node', () => {
    const rows = [
      row({ id: A, name: 'Mine' }),
      row({ id: B, name: 'caching tiers', parentId: A }),
      row({ id: C, name: 'Caching Tiers', parentId: IDS.design, archivedAt: new Date() }),
    ];

    const refused = failure(check(rows, A, IDS.design));

    expect(refused).toBeInstanceOf(SkillNameTaken);
    expect(refused).toMatchObject({ archived: false });
    // An inherited subskill's name isn't one of mine.
    expect(
      check(
        [row({ id: A, name: 'Mine' }), row({ id: B, name: 'Queues', parentId: A })],
        A,
        IDS.design,
      ),
    ).toEqual(Exit.void);
  });
});

describe('ofPersona', () => {
  it('answers what it inherits and doesn’t hide and its own Skills, by name, each with its subskills', () => {
    const backend = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.caching] });

    const rows = [
      row({ id: A, name: 'Behavioral' }),
      row({ id: B, name: 'Stories', parentId: A }),
      row({ id: C, name: 'Mine', parentId: IDS.design }),
    ];

    expect(tree([backend], rows).ofPersona(backend.id, [A])).toEqual({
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
    const both = tree([hider, persona({ archetypeIds: [IDS.frontend] })]);

    expect(both.ofPersona(hider.id, []).allSkills).toEqual([
      { id: IDS.algorithms, inherited: true, subskillIds: [] },
    ]);
  });

  it('lists a hidden Skill alone, not the subskills it hid under it, and no kept hide', () => {
    const backend = persona({
      archetypeIds: [IDS.frontend],
      hiddenIds: [IDS.algorithms, IDS.graphs, IDS.design, IDS.sharding, UNKNOWN],
    });

    expect(tree([backend]).ofPersona(backend.id, [])).toEqual({
      hiddenSkillIds: [IDS.algorithms],
      allSkills: [],
    });
  });

  it('lists no retired subskill it hides', () => {
    const backend = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.sharding] });

    expect(tree([backend]).ofPersona(backend.id, []).hiddenSkillIds).toEqual([]);
  });

  it('finds the Persona ignoring case, and answers nothing inherited for one it doesn’t know', () => {
    const backend = persona({ archetypeIds: [IDS.backend] });
    const rows = [row({ id: A, name: 'Behavioral' })];

    expect(tree([backend], rows).ofPersona(backend.id.toUpperCase(), []).allSkills).toHaveLength(2);
    expect(tree([backend], rows).ofPersona(UNKNOWN, [A])).toEqual({
      hiddenSkillIds: [],
      allSkills: [{ id: A, inherited: false, subskillIds: [] }],
    });
    expect(tree([backend], rows).inheritanceOf(UNKNOWN)).toEqual({
      id: UNKNOWN,
      archetypeIds: [],
      hiddenIds: [],
    });
  });
});

describe('canHide', () => {
  const backend = persona({ archetypeIds: [IDS.backend], hiddenIds: [IDS.algorithms] });

  it.each([
    ['a Skill it inherits', IDS.design],
    ['a Skill it hides already', IDS.algorithms],
    ['a subskill of a Skill it has', IDS.caching.toUpperCase()],
  ])('takes %s', (_case, id) => {
    expect(tree([backend]).canHide(backend.id, id)).toBe(true);
  });

  it.each([
    ['a subskill of a Skill it hides', IDS.graphs],
    ['a retired Skill', IDS.retiredSkill],
    ['a retired subskill', IDS.sharding],
    ['a Skill of an Archetype it isn’t based on', IDS.accessibility],
    ['an id the files don’t have', UNKNOWN],
  ])('refuses %s', (_case, id) => {
    expect(tree([backend]).canHide(backend.id, id)).toBe(false);
  });

  it('refuses anything for a Persona it doesn’t know', () => {
    expect(tree([backend]).canHide(UNKNOWN, IDS.design)).toBe(false);
  });
});

describe('lostOwnItems, after withInheritance', () => {
  it('lists the user’s own subskills that go from available to unavailable, and nothing inherited', () => {
    const rows = [
      row({ id: A, name: 'Mine', parentId: IDS.design }),
      row({ id: B, name: 'Under algorithms', parentId: IDS.algorithms }),
    ];

    const backend = persona({ archetypeIds: [IDS.backend] });
    const before = tree([backend], rows);
    const after = before.withInheritance(backend.id, { ...backend, archetypeIds: [IDS.frontend] });

    expect(before.lostOwnItems(after, []).subskills).toEqual([{ id: A, name: 'Mine' }]);
    expect(after.lostOwnItems(before, []).subskills).toEqual([]);
  });

  it('finds a matched subskill of the user’s by either id, and leaves out an archived one', () => {
    const rows = [
      row({ id: A, name: 'My queues', parentId: IDS.design, standsFor: IDS.queues }),
      row({ id: B, name: 'Old', parentId: IDS.design, archivedAt: new Date() }),
    ];

    const backend = persona({ archetypeIds: [IDS.backend] });
    const before = tree([backend], rows);
    const after = before.withInheritance(backend.id, { ...backend, archetypeIds: [] });

    expect(before.lostOwnItems(after, []).subskills).toEqual([{ id: A, name: 'My queues' }]);
  });

  it('doesn’t list one that goes on as a node of its own', () => {
    const design = row({ id: C, name: 'Design', standsFor: IDS.design });
    const queues = row({ id: A, name: 'My queues', parentId: C, standsFor: IDS.queues });
    const backend = persona({ archetypeIds: [IDS.backend] });
    const before = tree([backend], [design, queues]);
    const after = before.withInheritance(backend.id, { ...backend, hiddenIds: [IDS.queues] });

    expect(before.lostOwnItems(after, []).subskills).toEqual([]);

    // With its Skill's node unavailable too, it's lost.
    const archived = tree([], [{ ...design, archivedAt: new Date() }, queues]);

    expect(before.lostOwnItems(archived, []).subskills).toEqual([{ id: A, name: 'My queues' }]);
  });

  it('lists the user’s own Exercises that go from available to unavailable, in the order given', () => {
    const rows = [row({ id: A, name: 'Behavioral' })];
    const backend = persona({ archetypeIds: [IDS.backend] });
    const before = tree([backend], rows);
    const after = before.withInheritance(backend.id, { ...backend, hiddenIds: [IDS.caching] });

    const exercise = (fields: Partial<OwnExercise> & Pick<OwnExercise, 'id'>): OwnExercise => ({
      title: `Exercise ${fields.id}`,
      skillIds: [IDS.caching.toUpperCase()],
      archivedAt: null,
      ...fields,
    });

    const own = [
      exercise({ id: D }),
      exercise({ id: C, skillIds: [IDS.caching, IDS.queues] }),
      exercise({ id: B, archivedAt: new Date() }),
      exercise({ id: A, skillIds: [IDS.sharding] }),
      exercise({ id: UNKNOWN, skillIds: [A] }),
      exercise({ id: IDS.designCache }),
    ];

    expect(before.lostOwnItems(after, own)).toEqual({
      subskills: [],
      exercises: [
        { id: D, title: `Exercise ${D}` },
        { id: IDS.designCache, title: `Exercise ${IDS.designCache}` },
      ],
    });
    expect(after.lostOwnItems(before, own).exercises).toEqual([]);
  });

  it('keeps the other Personas as they are', () => {
    const hider = persona({ archetypeIds: [IDS.backend] });
    const other = persona({ archetypeIds: [IDS.backend] });
    const before = tree([hider, other], [row({ id: A, name: 'Mine', parentId: IDS.design })]);

    const after = before.withInheritance(hider.id.toUpperCase(), {
      ...hider,
      hiddenIds: [IDS.design],
    });

    expect(after.isAvailable(IDS.design)).toBe(true);
    expect(after.inheritanceOf(hider.id).hiddenIds).toEqual([IDS.design]);
    expect(before.lostOwnItems(after, []).subskills).toEqual([]);
  });
});

describe('isExerciseAvailable', () => {
  const available = tree([persona({ archetypeIds: [IDS.backend] })]);

  it.each([
    ['names an available subskill, in any case', { skillIds: [IDS.caching.toUpperCase()] }, true],
    ['names only unavailable ones', { skillIds: [IDS.sharding, UNKNOWN] }, false],
    ['is archived', { skillIds: [IDS.caching], archivedAt: new Date() }, false],
    ['is retired', { skillIds: [IDS.caching], retired: true as const }, false],
  ])('answers whether one that %s is available', (_case, exercise, expected) => {
    expect(available.isExerciseAvailable(exercise)).toBe(expected);
  });
});

describe('the tree of the user’s own Skills', () => {
  it('leaves out a row whose parent isn’t a top-level Skill', () => {
    const nodes = ownTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A }),
      row({ id: C, name: 'Under a subskill', parentId: B }),
      row({ id: D, name: 'Orphan', parentId: '00000000-0000-4000-8000-000000000000' }),
    ]).nodes;

    expect(nodes.map((node) => [node.id, node.subskills.map((sub) => sub.id)])).toEqual([[A, [B]]]);
  });

  it('finds a subskill whose parent id is in another case', () => {
    const nodes = ownTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A.toUpperCase() }),
    ]).nodes;

    expect(nodes[0]?.subskills.map((sub) => sub.id)).toEqual([B]);
  });

  it('orders names that differ only in case by id', () => {
    const nodes = ownTree([row({ id: B, name: 'sql' }), row({ id: A, name: 'SQL' })]).nodes;

    expect(nodes.map((node) => node.id)).toEqual([A, B]);
  });

  it('resolves each id by its node, ignoring case, keyed as given', () => {
    const own = ownTree([
      row({ id: A, name: 'System design', archivedAt: new Date() }),
      row({ id: B, name: 'Caching', parentId: A }),
    ]);

    expect([...own.resolve([B.toUpperCase(), C])]).toEqual([
      [B.toUpperCase(), { id: B, otherId: null, parentId: A, available: false }],
    ]);
  });

  it('finds a subskill and the Skill it’s under, ignoring case', () => {
    const own = ownTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A }),
    ]);

    expect(own.find(B.toUpperCase())).toEqual({
      skill: expect.objectContaining({ id: A }),
      subskill: expect.objectContaining({ id: B }),
    });
  });

  it('answers the user’s own rows by id, and those under either id of a node, ignoring case', () => {
    const rows = [
      row({ id: A, name: 'Design', standsFor: IDS.design }),
      row({ id: B, name: 'Under mine', parentId: A }),
      row({ id: C, name: 'Under theirs', parentId: IDS.design.toUpperCase() }),
      row({ id: D, name: 'Elsewhere', parentId: IDS.algorithms }),
    ];

    const matched = tree([persona({ archetypeIds: [IDS.backend] })], rows);
    const design = matched.find(IDS.design)?.skill;

    expect(matched.ownRow(A.toUpperCase())?.name).toBe('Design');
    expect(matched.ownRow(UNKNOWN)).toBeUndefined();
    expect(design && matched.ownSubskillsOf(design).map((each) => each.id)).toEqual([B, C]);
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
