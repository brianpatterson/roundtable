import { describe, expect, it } from 'vitest';
import { persona, skill, subskillNode, treeNode } from '../../shared/testing/fake-api';
import { namesToSettle } from './namesToSettle';

const INHERITED = '10000000-0000-4000-8000-000000000001';
const INHERITED_SUB = '10000000-0000-4000-8000-000000000002';
const INHERITED_CODING = '10000000-0000-4000-8000-000000000003';
const MINE = '20000000-0000-4000-8000-000000000001';
const MINE_SUB = '20000000-0000-4000-8000-000000000002';

const graphs = subskillNode({ id: INHERITED_SUB, name: 'Graphs', inherited: true });
const algorithms = treeNode({ id: INHERITED, name: 'Algorithms', inherited: true });
const based = persona({ allSkills: [{ id: INHERITED, inherited: true, subskillIds: [] }] });

describe('namesToSettle', () => {
  it('pairs an active Skill of mine with an inherited one of the same name, ignoring case', () => {
    const mine = skill({ id: MINE, name: 'ALGORITHMS' });

    expect(
      namesToSettle([algorithms, treeNode({ id: MINE, name: 'ALGORITHMS' })], [mine], based),
    ).toEqual([
      {
        mine: { id: MINE, name: 'ALGORITHMS' },
        inherited: { id: INHERITED, name: 'Algorithms' },
        under: null,
      },
    ]);
  });

  it.each([
    ['archived', { archivedAt: new Date() }],
    ['matched to something', { standsFor: '10000000-0000-4000-8000-000000000009' }],
    ['a subskill', { parentId: '20000000-0000-4000-8000-000000000009' }],
    ['of another name', { name: 'Algorithm' }],
  ])('leaves out a Skill of mine that is %s', (_, fields) => {
    const mine = skill({ id: MINE, name: 'Algorithms', ...fields });

    expect(namesToSettle([algorithms], [mine], based)).toEqual([]);
  });

  it('leaves out an inherited Skill that is matched already', () => {
    const mine = skill({ id: MINE, name: 'Algorithms' });
    const matched = treeNode({ ...algorithms, otherId: '20000000-0000-4000-8000-000000000009' });

    expect(namesToSettle([matched], [mine], based)).toEqual([]);
  });

  it('leaves out a Skill the Persona doesn’t inherit, or has as my own', () => {
    const mine = skill({ id: MINE, name: 'Algorithms' });

    expect(namesToSettle([algorithms], [mine], persona())).toEqual([]);
    expect(
      namesToSettle(
        [algorithms],
        [mine],
        persona({ allSkills: [{ id: INHERITED, inherited: false, subskillIds: [] }] }),
      ),
    ).toEqual([]);
  });

  it('pairs a subskill of mine with an inherited one under the same node, after the Skills', () => {
    const own = subskillNode({ id: MINE_SUB, name: 'graphs' });
    const node = treeNode({ ...algorithms, subskills: [graphs, own] });
    const coding = treeNode({ id: INHERITED_CODING, name: 'Coding', inherited: true });
    const mine = skill({ id: MINE, name: 'Coding' });

    const withSub = persona({
      allSkills: [
        { id: INHERITED, inherited: true, subskillIds: [INHERITED_SUB, MINE_SUB] },
        { id: coding.id, inherited: true, subskillIds: [] },
      ],
    });

    expect(namesToSettle([node, coding], [mine], withSub)).toEqual([
      {
        mine: { id: MINE, name: 'Coding' },
        inherited: { id: coding.id, name: 'Coding' },
        under: null,
      },
      {
        mine: { id: MINE_SUB, name: 'graphs' },
        inherited: { id: INHERITED_SUB, name: 'Graphs' },
        under: node,
      },
    ]);
  });

  it.each([
    ['the Persona hides the inherited one', [MINE_SUB], {}, {}],
    ['mine is archived', [INHERITED_SUB, MINE_SUB], {}, { archivedAt: new Date() }],
    ['mine is matched', [INHERITED_SUB, MINE_SUB], {}, { otherId: INHERITED_SUB }],
    ['the inherited one is matched', [INHERITED_SUB, MINE_SUB], { otherId: MINE_SUB }, {}],
  ])('leaves out a subskill pair when %s', (_, subskillIds, theirs, ours) => {
    const node = treeNode({
      ...algorithms,
      subskills: [
        { ...graphs, ...theirs },
        subskillNode({ id: MINE_SUB, name: 'Graphs', ...ours }),
      ],
    });

    const withSub = persona({ allSkills: [{ id: INHERITED, inherited: true, subskillIds }] });

    expect(namesToSettle([node], [], withSub)).toEqual([]);
  });

  it('skips an id the tree doesn’t hold', () => {
    expect(namesToSettle([], [skill({ name: 'Algorithms' })], based)).toEqual([]);
  });
});
