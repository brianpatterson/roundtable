// The Skill tree's pure rules (skill-tree.ts): what the tree holds, and `checkNamedSkills`, which
// every module that names Skills uses as it is.
import { describe, expect, it } from 'vitest';
import { Cause, Effect, Exit } from 'effect';
import { SkillArchived, SkillNotFound } from '@roundtable/contract';
import {
  checkNamedSkills,
  resolveInTree,
  skillTree,
  type ResolvedSkill,
  type SkillRow,
} from './skill-tree.js';

const A = 'aaaaaaaa-0000-4000-8000-000000000000';
const B = 'bbbbbbbb-0000-4000-8000-000000000000';
const C = 'cccccccc-0000-4000-8000-000000000000';
const D = 'dddddddd-0000-4000-8000-000000000000';

const row = (fields: Partial<SkillRow> & Pick<SkillRow, 'id' | 'name'>): SkillRow => ({
  parentId: null,
  archivedAt: null,
  ...fields,
});

describe('skillTree', () => {
  it('leaves out a row whose parent isn’t a top-level Skill', () => {
    const nodes = skillTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A }),
      row({ id: C, name: 'Under a subskill', parentId: B }),
      row({ id: D, name: 'Orphan', parentId: '00000000-0000-4000-8000-000000000000' }),
    ]);

    expect(nodes.map((node) => [node.id, node.subskills.map((sub) => sub.id)])).toEqual([[A, [B]]]);
  });

  it('finds a subskill whose parent id is in another case', () => {
    const nodes = skillTree([
      row({ id: A, name: 'System design' }),
      row({ id: B, name: 'Caching', parentId: A.toUpperCase() }),
    ]);

    expect(nodes[0]?.subskills.map((sub) => sub.id)).toEqual([B]);
  });

  it('orders names that differ only in case by id', () => {
    const nodes = skillTree([row({ id: B, name: 'sql' }), row({ id: A, name: 'SQL' })]);

    expect(nodes.map((node) => node.id)).toEqual([A, B]);
  });
});

describe('resolveInTree', () => {
  it('answers each id by its node, ignoring case, keyed as given', () => {
    const tree = skillTree([
      row({ id: A, name: 'System design', archivedAt: new Date() }),
      row({ id: B, name: 'Caching', parentId: A }),
    ]);

    const found = resolveInTree(tree, [B.toUpperCase(), C]);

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
