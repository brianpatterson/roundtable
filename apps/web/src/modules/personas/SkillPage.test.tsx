import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SkillNode } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi, subskillNode, treeNode } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { SkillPage, useSkillTree } from './index';

// The page calls the real typed client, answered by the in-memory API (ADR-0071). Unseeded, the
// fake's tree is its own Skills'; inherited ones and matches come from `seedSkillTree`, which a
// test seeds again where a change would change the tree.
const fake = setUpFakeApi();

const MISSING_ID = '00000000-0000-4000-8000-000000000009';

/** Inherited ids, as the Archetype files give them. */
const SYSTEM_DESIGN = 'a1a1a1a1-0000-4000-8000-000000000001';
const CACHING = 'a1a1a1a1-0000-4000-8000-000000000002';
const QUEUES = 'a1a1a1a1-0000-4000-8000-000000000003';
const BEHAVIORAL = 'a1a1a1a1-0000-4000-8000-000000000004';

/** The user's own ids. */
const SCALING = 'b2b2b2b2-0000-4000-8000-000000000001';
const SHARDING = 'b2b2b2b2-0000-4000-8000-000000000002';
const CACHES = 'b2b2b2b2-0000-4000-8000-000000000003';

/** Every Skill the tree names, by name: what another page that names Skills shows. */
function TreeNames() {
  const tree = useSkillTree();

  return (
    <output aria-label="Every skill">
      {tree.data?.flatMap((s) => [s.name, ...s.subskills.map((sub) => sub.name)]).join(', ')}
    </output>
  );
}

const renderPage = (skillId: string) => {
  const appSnackbars = createSnackbars();

  // The shell's cache shows an opted-in mutation's errors in a snackbar; this does the same.
  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) appSnackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(
    <>
      <SkillPage skillId={skillId} />
      <TreeNames />
    </>,
    `/skills/${skillId}`,
  );

  render(
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return router;
};

/** Renders the page and waits for the Skill's heading. */
const renderSkill = async (skillId: string, name: string) => {
  const router = renderPage(skillId);
  const heading = await screen.findByRole('heading', { name, level: 2 });

  return { router, heading };
};

/** The subskills the list shows, each row's text, in order. */
const subskillRows = () =>
  within(screen.getByRole('list', { name: 'Subskills' }))
    .getAllByRole('listitem')
    .map((item) => item.firstElementChild?.textContent);

/** The page's own buttons, outside its subskills' rows and its Exercises, by name. */
const pageButtons = () => {
  const exercises = screen.getByRole('region', { name: 'Exercises' });

  return screen
    .getAllByRole('button')
    .filter((button) => !button.closest('li') && !exercises.contains(button))
    .map((button) => button.textContent);
};

/** Changes the tree the fake answers once `endpoint`'s next request arrives, as the API would. */
const treeAfterUpdate = (tree: readonly SkillNode[]) =>
  fake.on('skills.update', () => {
    fake.seedSkillTree(tree);

    return undefined;
  });

/** The inherited System design, available, with its Caching and Queues, none matched. */
const systemDesign = (fields: Partial<SkillNode> = {}) =>
  treeNode({
    id: SYSTEM_DESIGN,
    name: 'System design',
    inherited: true,
    subskills: [
      subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
      subskillNode({ id: QUEUES, name: 'Queues', inherited: true }),
    ],
    ...fields,
  });

describe('SkillPage: not found and loading', () => {
  it.each([
    ['one that doesn’t exist', MISSING_ID],
    ['a malformed id', 'not-an-id'],
  ])('says the Skill is not found for %s, with a link back', async (_, id) => {
    fake.seedSkill({ name: 'Coding' });
    renderPage(id);

    expect(await screen.findByRole('heading', { name: 'Skill not found' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my skills' }).getAttribute('href')).toBe(
      '/skills',
    );
    expect(
      screen.getByText('The link may be wrong, or the skill may belong to another account.'),
    ).toBeDefined();
  });

  it('says it’s loading under a Skill heading while the tree loads', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });
    const release = fake.hold('skills.tree');

    renderPage(coding.id);

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Skill' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my skills' })).toBeDefined();

    release();

    expect(await screen.findByRole('heading', { name: 'Coding' })).toBeDefined();
  });

  it('shows why the tree couldn’t load, with a link back', async () => {
    fake.on('skills.tree', serverError);
    renderPage(MISSING_ID);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('heading', { name: 'Skill' })).toBeDefined();
  });

  it('shows a subskill’s Skill for its id, at the URL as it was', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });
    const graphs = fake.seedSkill({ name: 'Graphs', parentId: coding.id });

    const { router } = await renderSkill(graphs.id, 'Coding');

    expect(subskillRows()).toEqual(['Graphs']);
    expect(router.state.location.pathname).toBe(`/skills/${graphs.id}`);
  });

  it('shows a matched Skill for its other id, the user’s own', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling', standsFor: SYSTEM_DESIGN });
    fake.seedSkillTree([systemDesign({ otherId: SCALING })]);

    const { router } = await renderSkill(SCALING, 'System design');

    expect(router.state.location.pathname).toBe(`/skills/${SCALING}`);
  });
});

describe('SkillPage: a Skill of the user’s own', () => {
  it('is headed by its name, links back, and takes focus on arriving', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    const { heading } = await renderSkill(coding.id, 'Coding');

    expect(screen.getByRole('region', { name: 'Coding' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my skills' }).getAttribute('href')).toBe(
      '/skills',
    );
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('lists its subskills in the tree’s order, its archived ones in a closed section', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Trees', parentId: coding.id });
    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    fake.seedSkill({ name: 'Tries', parentId: coding.id, archivedAt: new Date() });
    await renderSkill(coding.id, 'Coding');

    expect(subskillRows()).toEqual(['Graphs', 'Trees']);

    const toggle = screen.getByRole('button', { name: 'Archived (1)' });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('list', { name: 'Archived' })).toBeNull();

    await userEvent.click(toggle);

    const archived = screen.getByRole('list', { name: 'Archived' });

    expect(within(archived).getByText('Tries')).toBeDefined();
    expect(within(archived).getByRole('button', { name: 'Restore Tries' })).toBeDefined();
  });

  it('says it has no subskills yet', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    await renderSkill(coding.id, 'Coding');

    expect(screen.getByText('No subskills yet.')).toBeDefined();
  });

  it('has Rename and Archive, and no "Same as…" with no ready-made skill to offer', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    await renderSkill(coding.id, 'Coding');

    expect(pageButtons()).toEqual(['Rename', 'Archive', 'Add subskill']);
  });

  it('gives each subskill of its own Rename and Archive, named after it', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    await renderSkill(coding.id, 'Coding');

    const row = within(screen.getByRole('list', { name: 'Subskills' })).getByRole('listitem');

    expect(
      within(row)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Rename Graphs', 'Archive Graphs']);
  });

  it('adds a subskill under it in the same dialog, and lists it at once', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    await renderSkill(coding.id, 'Coding');
    await userEvent.click(screen.getByRole('button', { name: 'Add subskill' }));

    const dialog = await screen.findByRole('dialog', { name: 'New subskill of Coding' });

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Subskill name' }), 'Graphs');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add subskill' }));

    await waitFor(() => expect(subskillRows()).toEqual(['Graphs']));
    expect(fake.received('skills.create')).toEqual([{ name: 'Graphs', parentId: coding.id }]);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New subskill of Coding' })).toBeNull(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add subskill' })),
    );
  });

  it('shows a taken subskill name on the field', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.on('skills.create', () =>
      Response.json({ _tag: 'SkillNameTaken', archived: false }, { status: 409 }),
    );
    await renderSkill(coding.id, 'Coding');
    await userEvent.click(screen.getByRole('button', { name: 'Add subskill' }));

    const dialog = await screen.findByRole('dialog', { name: 'New subskill of Coding' });

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Subskill name' }),
      'Graphs{Enter}',
    );

    expect(
      await within(dialog).findByText('You already have a skill with that name.'),
    ).toBeDefined();
  });

  it('renames it, and the new name shows wherever the tree is read', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    await renderSkill(coding.id, 'Coding');
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Rename Coding' });
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, 'Live coding');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('heading', { name: 'Live coding', level: 2 })).toBeDefined();
    expect(screen.getByRole('status', { name: 'Every skill' }).textContent).toBe('Live coding');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename' })),
    );
  });

  it('archives it: says so, offers Restore, takes nothing new, and focus goes to the heading', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    const { heading } = await renderSkill(coding.id, 'Coding');

    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));

    expect(
      await screen.findByText(
        'You archived this skill, so nothing new can name it. Restore it to use it.',
      ),
    ).toBeDefined();
    expect(fake.received('skills.update')).toEqual([{ archived: true }]);
    expect(screen.getByText('Archived Coding.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Add subskill' })).toBeNull();
    // Its own subskill is still listed, marked, so it's never out of reach.
    expect(subskillRows()).toEqual(['Coding: Graphs (not available)']);
    expect(screen.getByRole('button', { name: 'Rename Graphs' })).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));

    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() => expect(screen.queryByText(/You archived this skill/)).toBeNull());
    expect(screen.getByText('Restored Coding.')).toBeDefined();
    expect(subskillRows()).toEqual(['Graphs']);
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('archives a subskill into the closed section, with focus on the heading', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    fake.seedSkill({ name: 'Trees', parentId: coding.id });
    const { heading } = await renderSkill(coding.id, 'Coding');

    await userEvent.click(screen.getByRole('button', { name: 'Archive Graphs' }));

    await waitFor(() => expect(subskillRows()).toEqual(['Trees']));
    expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('shows a failed Archive in an error snackbar, and changes nothing', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.on('skills.update', serverError);
    await renderSkill(coding.id, 'Coding');

    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));

    expect((await screen.findByRole('alert', { hidden: true })).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('button', { name: 'Archive' })).toBeDefined();
  });
});

describe('SkillPage: inherited Skills', () => {
  it('gives an inherited Skill and its inherited subskills no actions, and a subskill of the user’s its own', async () => {
    fake.seedSkillTree([
      systemDesign({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
          subskillNode({ id: SHARDING, name: 'Sharding' }),
        ],
      }),
    ]);
    await renderSkill(SYSTEM_DESIGN, 'System design');

    expect(pageButtons()).toEqual(['Add subskill']);

    const [caching, sharding] = within(
      screen.getByRole('list', { name: 'Subskills' }),
    ).getAllByRole('listitem');

    expect(within(caching!).queryAllByRole('button')).toEqual([]);
    // Caching, inherited and unmatched, is one to say it's the same as.
    expect(
      within(sharding!)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Rename', 'Archive', 'Same as…']);
  });

  it('says why an inherited Skill none of the Personas has is shown, and takes nothing new', async () => {
    fake.seedSkillTree([
      treeNode({
        id: BEHAVIORAL,
        name: 'Behavioral',
        inherited: true,
        available: false,
        subskills: [
          subskillNode({ name: 'Conflict', inherited: true, available: false }),
          subskillNode({ name: 'Mentoring', available: false }),
          subskillNode({ name: 'Old story', available: false, archivedAt: new Date() }),
        ],
      }),
    ]);
    await renderSkill(BEHAVIORAL, 'Behavioral');

    expect(screen.getByText('None of your personas has this skill now.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Add subskill' })).toBeNull();
    // The user's own that isn't archived stays in reach; the inherited one isn't listed.
    expect(subskillRows()).toEqual(['Behavioral: Mentoring (not available)']);
    expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeDefined();
  });

  it('offers "Same as…" with the available inherited Skills none of the user’s stands for', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling' });
    fake.seedSkillTree([
      treeNode({ id: BEHAVIORAL, name: 'Behavioral', inherited: true, available: false }),
      treeNode({ name: 'Databases', inherited: true, otherId: SHARDING }),
      treeNode({ id: SCALING, name: 'Scaling' }),
      systemDesign(),
    ]);
    await renderSkill(SCALING, 'Scaling');

    await userEvent.click(screen.getByRole('button', { name: 'Same as…' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Scaling: same as…' });

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Ready-made skill' }));

    const listbox = await screen.findByRole('listbox');

    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['System design']);
  });

  it('matches it with "Same as…", then shows it as the inherited one, with focus on the heading', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling' });
    fake.seedSkillTree([treeNode({ id: SCALING, name: 'Scaling' }), systemDesign()]);
    treeAfterUpdate([systemDesign({ otherId: SCALING })]);
    await renderSkill(SCALING, 'Scaling');

    await userEvent.click(screen.getByRole('button', { name: 'Same as…' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Scaling: same as…' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    const heading = await screen.findByRole('heading', { name: 'System design', level: 2 });

    expect(fake.received('skills.update')).toEqual([{ standsFor: SYSTEM_DESIGN }]);
    expect(screen.getByText('Same as your skill “Scaling”')).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('shows a failed "Same as…" in its dialog', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling' });
    fake.seedSkillTree([treeNode({ id: SCALING, name: 'Scaling' }), systemDesign()]);
    fake.on('skills.update', () => Response.json({ _tag: 'SkillAlreadyMatched' }, { status: 409 }));
    await renderSkill(SCALING, 'Scaling');

    await userEvent.click(screen.getByRole('button', { name: 'Same as…' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Scaling: same as…' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Another of your skills already stands for that one.',
    );
  });

  it('cancels "Same as…" back to its button', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling' });
    fake.seedSkillTree([treeNode({ id: SCALING, name: 'Scaling' }), systemDesign()]);
    await renderSkill(SCALING, 'Scaling');

    const button = screen.getByRole('button', { name: 'Same as…' });

    await userEvent.click(button);
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(fake.received('skills.update')).toEqual([]);
  });

  it('says which Skill of the user’s a matched one stands for, with Undo and no Rename or Archive', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling', standsFor: SYSTEM_DESIGN });
    fake.seedSkillTree([systemDesign({ otherId: SCALING })]);
    treeAfterUpdate([treeNode({ id: SCALING, name: 'Scaling' }), systemDesign()]);
    const { heading } = await renderSkill(SYSTEM_DESIGN, 'System design');

    // The user's own name comes with their Skills, which may answer after the tree.
    expect(await screen.findByText('Same as your skill “Scaling”')).toBeDefined();
    expect(pageButtons()).toEqual(['Undo', 'Add subskill']);

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(screen.queryByText(/Same as your skill/)).toBeNull());
    expect(fake.received('skills.update')).toEqual([{ standsFor: null }]);
    expect(fake.received('skills.update')).toHaveLength(1);
    expect(screen.getByText('Undid the match of Scaling.')).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('says a match to a ready-made skill none of the Personas has, with Undo beside Rename and Archive', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling', standsFor: SYSTEM_DESIGN });
    fake.seedSkillTree([
      treeNode({ id: SCALING, name: 'Scaling', otherId: SYSTEM_DESIGN }),
      treeNode({ name: 'Databases', inherited: true }),
    ]);
    await renderSkill(SCALING, 'Scaling');

    expect(
      screen.getByText(
        'You matched this to a ready-made skill that none of your personas has now.',
      ),
    ).toBeDefined();
    expect(pageButtons()).toEqual(['Undo', 'Rename', 'Archive', 'Add subskill']);
  });

  it('shows a failed Undo in an error snackbar', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling', standsFor: SYSTEM_DESIGN });
    fake.seedSkillTree([systemDesign({ otherId: SCALING })]);
    fake.on('skills.update', serverError);
    await renderSkill(SYSTEM_DESIGN, 'System design');
    await screen.findByText('Same as your skill “Scaling”');

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect((await screen.findByRole('alert', { hidden: true })).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByText('Same as your skill “Scaling”')).toBeDefined();
  });
});

describe('SkillPage: matching a subskill', () => {
  it('offers the inherited subskills of the same Skill none of the user’s stands for, and saves one', async () => {
    fake.seedSkill({ id: CACHES, name: 'Caches', parentId: SYSTEM_DESIGN });
    fake.seedSkillTree([
      systemDesign({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
          subskillNode({ id: QUEUES, name: 'Queues', inherited: true, otherId: SHARDING }),
          subskillNode({ id: CACHES, name: 'Caches' }),
        ],
      }),
    ]);
    treeAfterUpdate([
      systemDesign({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true, otherId: CACHES }),
          subskillNode({ id: QUEUES, name: 'Queues', inherited: true }),
        ],
      }),
    ]);
    const { heading } = await renderSkill(SYSTEM_DESIGN, 'System design');

    await userEvent.click(screen.getByRole('button', { name: 'Caches: same as…' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Caches: same as…' });
    const picker = within(dialog).getByRole('combobox', { name: 'Ready-made subskill' });

    await userEvent.click(picker);

    const listbox = await screen.findByRole('listbox');

    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Caching']);
    await userEvent.click(within(listbox).getByRole('option', { name: 'Caching' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(subskillRows()).toEqual(['CachingSame as your subskill “Caches”', 'Queues']),
    );
    expect(fake.received('skills.update')).toEqual([{ standsFor: CACHING }]);
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('gives a matched subskill only Undo, named after the user’s own', async () => {
    fake.seedSkill({ id: CACHES, name: 'Caches', parentId: SYSTEM_DESIGN, standsFor: CACHING });
    fake.seedSkillTree([
      systemDesign({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true, otherId: CACHES }),
        ],
      }),
    ]);
    await renderSkill(SYSTEM_DESIGN, 'System design');

    const row = within(screen.getByRole('list', { name: 'Subskills' })).getByRole('listitem');

    expect(await within(row).findByText('Same as your subskill “Caches”')).toBeDefined();
    expect(
      within(row)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Undo the match of Caches']);

    await userEvent.click(within(row).getByRole('button'));

    await waitFor(() => expect(fake.received('skills.update')).toEqual([{ standsFor: null }]));
  });

  it('doesn’t offer "Same as…" for a subskill with no inherited one to pick', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    await renderSkill(coding.id, 'Coding');

    expect(screen.queryByRole('button', { name: /same as/ })).toBeNull();
  });
});
