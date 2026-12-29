import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { setUpFakeApi, subskillNode, treeNode } from '../../shared/testing/fake-api';
import {
  findSkill,
  usePersonas,
  useRefreshSkills,
  useSkillLabel,
  useSkills,
  useSkillTree,
} from './index';

// The Skill tree's shared rules, as other modules read them from personas' index.
const fake = setUpFakeApi();

const ALGORITHMS = 'a1a1a1a1-0000-4000-8000-000000000001';
const MY_ALGORITHMS = 'b2b2b2b2-0000-4000-8000-000000000002';
const GRAPHS = 'c3c3c3c3-0000-4000-8000-000000000003';
const MY_GRAPHS = 'd4d4d4d4-0000-4000-8000-000000000004';
const CODING = 'e5e5e5e5-0000-4000-8000-000000000005';

const graphs = subskillNode({ id: GRAPHS, name: 'Graphs', inherited: true, otherId: MY_GRAPHS });

const tree = [
  treeNode({
    id: ALGORITHMS,
    name: 'Algorithms',
    inherited: true,
    otherId: MY_ALGORITHMS,
    subskills: [graphs],
  }),
  treeNode({ id: CODING, name: 'Coding' }),
];

describe('findSkill', () => {
  it('finds a top-level Skill by either of its ids, with no subskill', () => {
    expect(findSkill(tree, ALGORITHMS)).toEqual({ skill: tree[0], subskill: null });
    expect(findSkill(tree, MY_ALGORITHMS)).toEqual({ skill: tree[0], subskill: null });
    expect(findSkill(tree, CODING)).toEqual({ skill: tree[1], subskill: null });
  });

  it('finds a subskill by either of its ids, with the Skill it’s under', () => {
    expect(findSkill(tree, GRAPHS)).toEqual({ skill: tree[0], subskill: graphs });
    expect(findSkill(tree, MY_GRAPHS)).toEqual({ skill: tree[0], subskill: graphs });
  });

  it('ignores case, as Postgres compares uuids', () => {
    expect(findSkill(tree, MY_GRAPHS.toUpperCase())?.subskill).toBe(graphs);
  });

  it('is undefined for an id nothing in the tree has', () => {
    expect(findSkill(tree, 'f6f6f6f6-0000-4000-8000-000000000006')).toBeUndefined();
    expect(findSkill([], ALGORITHMS)).toBeUndefined();
  });
});

describe('useSkillLabel', () => {
  const label = () => renderHook(() => useSkillLabel()).result.current;

  it('names a Skill, and a subskill after its Skill', () => {
    expect(label()({ skill: tree[1]!, subskill: null })).toBe('Coding');
    expect(label()({ skill: tree[0]!, subskill: graphs })).toBe('Algorithms: Graphs');
  });

  it('marks one the user archived, whatever else is unavailable', () => {
    const archived = treeNode({ name: 'Leadership', available: false, archivedAt: new Date() });
    const sub = subskillNode({ name: 'Feedback', available: false, archivedAt: new Date() });

    expect(label()({ skill: archived, subskill: null })).toBe('Leadership (archived)');
    expect(label()({ skill: archived, subskill: sub })).toBe('Leadership: Feedback (archived)');
  });

  it('marks any other unavailable one as not available', () => {
    const hidden = treeNode({ name: 'Behavioral', inherited: true, available: false });

    const archivedSkill = treeNode({
      name: 'Leadership',
      available: false,
      archivedAt: new Date(),
    });

    const under = subskillNode({ name: 'Feedback', available: false });

    expect(label()({ skill: hidden, subskill: null })).toBe('Behavioral (not available)');
    // Its own Skill is archived, so it isn't available, but the user didn't archive it.
    expect(label()({ skill: archivedSkill, subskill: under })).toBe(
      'Leadership: Feedback (not available)',
    );
  });
});

/** What the hooks read, side by side, and a button that refreshes them. */
function Everything() {
  const skills = useSkills();
  const skillTree = useSkillTree();
  const personas = usePersonas();
  const refresh = useRefreshSkills();

  return (
    <>
      <output aria-label="Skills">{skills.data?.map((s) => s.name).join(', ')}</output>
      <output aria-label="Tree">{skillTree.data?.map((s) => s.name).join(', ')}</output>
      <output aria-label="Personas">{personas.data?.map((p) => p.name).join(', ')}</output>
      <button type="button" onClick={() => void refresh()}>
        Refresh
      </button>
    </>
  );
}

const renderWithClient = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

describe('useSkillTree and useRefreshSkills', () => {
  it('reads the tree, and asks again for the Skills, the tree and the Personas', async () => {
    fake.seedSkill({ name: 'Coding' });
    fake.seedPersona({ name: 'Backend engineer' });
    renderWithClient(<Everything />);

    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Tree' }).textContent).toBe('Coding'),
    );
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Personas' }).textContent).toBe('Backend engineer'),
    );

    fake.seedSkill({ name: 'Algorithms' });
    fake.seedPersona({ name: 'Manager' });
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Tree' }).textContent).toBe('Algorithms, Coding'),
    );
    expect(screen.getByRole('status', { name: 'Skills' }).textContent).toBe('Algorithms, Coding');
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Personas' }).textContent).toBe(
        'Backend engineer, Manager',
      ),
    );
    expect(fake.received('skills.tree')).toHaveLength(2);
  });
});
