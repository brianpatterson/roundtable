import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { SkillNode } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi, subskillNode, treeNode } from '../../shared/testing/fake-api';
import { SkillPicker, useSkillTree } from './index';

// The picker reads the tree through the real typed client, answered by the in-memory API
// (ADR-0071), seeded with `seedSkillTree`.
const fake = setUpFakeApi();

const CODING = 'c0c0c0c0-0000-4000-8000-000000000001';
const GRAPHS = 'c0c0c0c0-0000-4000-8000-000000000002';
const TREES = 'c0c0c0c0-0000-4000-8000-000000000003';
const OLD = 'c0c0c0c0-0000-4000-8000-000000000004';
const DESIGN = 'c0c0c0c0-0000-4000-8000-000000000005';
const CACHING = 'c0c0c0c0-0000-4000-8000-000000000006';
const BEHAVIORAL = 'c0c0c0c0-0000-4000-8000-000000000007';
const GONE = 'c0c0c0c0-0000-4000-8000-000000000008';

/** The user's own id for Design, matched to the inherited one. */
const MY_DESIGN = 'c0c0c0c0-0000-4000-8000-000000000009';

const tree: readonly SkillNode[] = [
  treeNode({
    id: BEHAVIORAL,
    name: 'Behavioral',
    inherited: true,
    available: false,
  }),
  treeNode({
    id: CODING,
    name: 'Coding',
    subskills: [
      subskillNode({ id: GRAPHS, name: 'Graphs' }),
      subskillNode({ id: OLD, name: 'Old', available: false, archivedAt: new Date() }),
      subskillNode({ id: TREES, name: 'Trees' }),
    ],
  }),
  treeNode({
    id: DESIGN,
    name: 'Design',
    inherited: true,
    otherId: MY_DESIGN,
    subskills: [subskillNode({ id: CACHING, name: 'Caching', inherited: true })],
  }),
];

/** The picker, holding what's picked, with the value it holds shown beside it. */
function Harness({
  initial,
  max = 3,
}: {
  readonly initial: readonly string[];
  readonly max?: number;
}) {
  const nodes = useSkillTree();
  const [value, setValue] = useState(initial);
  const all = nodes.data ?? [];

  return (
    <>
      <SkillPicker
        label="Skills"
        groups={[
          { label: null, skills: all.filter((each) => each.id === CODING) },
          { label: 'Other skills', skills: all.filter((each) => each.id !== CODING) },
        ]}
        value={value}
        onChange={setValue}
        max={max}
        fullNote="Three is the most."
        error={value.length === 0 ? 'Pick one.' : undefined}
      />
      <output aria-label="Value">{value.join(' ')}</output>
    </>
  );
}

const renderPicker = (initial: readonly string[], max?: number) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={queryClient}>
      <Harness initial={initial} max={max} />
    </QueryClientProvider>,
  );
};

const value = () => screen.getByRole('status', { name: 'Value' }).textContent;
const box = (name: string) => screen.getByRole('checkbox', { name });

/** The boxes in `group`, each by its label. */
const names = (group: HTMLElement) =>
  within(group)
    .getAllByRole('checkbox')
    .map((each) => each.closest('label')?.textContent);

const isChecked = (name: string) => box(name).getAttribute('aria-checked') === 'true';
const isDisabled = (name: string) => box(name).hasAttribute('data-disabled');

describe('SkillPicker', () => {
  it('says it’s loading, then shows each available Skill in its group, the unavailable ones left out', async () => {
    const release = fake.hold('skills.tree');

    fake.seedSkillTree(tree);
    renderPicker([CODING]);

    const picker = screen.getByRole('group', { name: 'Skills' });

    expect(within(picker).getByText('Loading skills…')).toBeDefined();
    release();
    expect(await screen.findByRole('checkbox', { name: 'Coding' })).toBeDefined();
    expect(isChecked('Coding')).toBe(true);

    const others = screen.getByRole('group', { name: 'Other skills' });

    expect(names(others)).toEqual(['Design']);
    expect(screen.queryByRole('checkbox', { name: /Behavioral/ })).toBeNull();
    expect(value()).toBe(CODING);
  });

  it('shows why the tree couldn’t load in place of the boxes, and keeps the value', async () => {
    fake.on('skills.tree', serverError);
    renderPicker([CODING]);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(value()).toBe(CODING);
  });

  it('keeps a Skill’s subskills behind a closed toggle, and opens it on them', async () => {
    fake.seedSkillTree(tree);
    renderPicker([CODING]);

    const toggle = await screen.findByRole('button', { name: 'Subskills of Coding' });

    expect(toggle.textContent).toBe('Subskills');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('checkbox', { name: 'Graphs' })).toBeNull();

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    const group = screen.getByRole('group', { name: 'Coding' });

    // The archived subskill isn't one to pick.
    expect(names(group)).toEqual(['Graphs', 'Trees']);
  });

  it('starts with the toggle open when one of its subskills is picked', async () => {
    fake.seedSkillTree(tree);
    renderPicker([GRAPHS]);

    expect(
      (await screen.findByRole('button', { name: 'Subskills of Coding' })).getAttribute(
        'aria-expanded',
      ),
    ).toBe('true');
    expect(isChecked('Graphs')).toBe(true);
  });

  it('swaps a whole Skill and its subskills for each other, an unavailable one included', async () => {
    fake.seedSkillTree(tree);
    renderPicker([GRAPHS, OLD]);

    await screen.findByRole('checkbox', { name: 'Coding' });
    await userEvent.click(box('Coding'));

    expect(value()).toBe(CODING);
    expect(isChecked('Graphs')).toBe(false);

    await userEvent.click(box('Trees'));

    expect(value()).toBe(TREES);
    expect(isChecked('Coding')).toBe(false);
  });

  it('disables the rest at the limit, with its note, except a tick that would swap', async () => {
    fake.seedSkillTree(tree);
    renderPicker([GRAPHS, CACHING], 2);

    await screen.findByRole('checkbox', { name: 'Coding' });

    const picker = screen.getByRole('group', { name: 'Skills' });

    expect(picker.getAttribute('aria-describedby')).toBe(screen.getByText('Three is the most.').id);
    expect(isDisabled('Trees')).toBe(true);
    // Coding's Graphs and Design's Caching are picked: ticking either Skill swaps one for it.
    expect(isDisabled('Coding')).toBe(false);
    expect(isDisabled('Design')).toBe(false);

    await userEvent.click(box('Graphs'));

    expect(screen.queryByText('Three is the most.')).toBeNull();
    expect(isDisabled('Trees')).toBe(false);
  });

  it('lists what it named that isn’t available last, ticked, and keeps it listed when unticked', async () => {
    fake.seedSkillTree(tree);
    renderPicker([OLD, BEHAVIORAL]);

    const group = await screen.findByRole('group', { name: 'No longer available' });

    expect(names(group)).toEqual(['Coding: Old (archived)', 'Behavioral (not available)']);
    expect(isChecked('Coding: Old (archived)')).toBe(true);

    await userEvent.click(box('Coding: Old (archived)'));

    expect(value()).toBe(BEHAVIORAL);
    expect(isChecked('Coding: Old (archived)')).toBe(false);

    await userEvent.click(box('Coding: Old (archived)'));

    expect(value()).toBe(`${BEHAVIORAL} ${OLD}`);
  });

  it('keeps an id the tree doesn’t have, unseen, and counts it', async () => {
    fake.seedSkillTree(tree);
    renderPicker([GONE, CODING], 2);

    await screen.findByRole('checkbox', { name: 'Coding' });

    expect(screen.getByText('Three is the most.')).toBeDefined();
    expect(isDisabled('Design')).toBe(true);

    await userEvent.click(box('Coding'));

    expect(value()).toBe(GONE);
  });

  it('is one box for both ids of a node, keeps the first, and unticking removes both', async () => {
    fake.seedSkillTree(tree);
    renderPicker([MY_DESIGN, DESIGN]);

    await screen.findByRole('checkbox', { name: 'Design' });

    expect(isChecked('Design')).toBe(true);

    await userEvent.click(box('Coding'));

    expect(value()).toBe(`${MY_DESIGN} ${CODING}`);

    await userEvent.click(box('Design'));

    expect(value()).toBe(CODING);
  });

  it('describes the group with its error', async () => {
    fake.seedSkillTree(tree);
    renderPicker([CODING]);

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Coding' }));

    const picker = screen.getByRole('group', { name: 'Skills' });

    expect(picker.getAttribute('aria-describedby')).toBe(screen.getByText('Pick one.').id);
  });
});
