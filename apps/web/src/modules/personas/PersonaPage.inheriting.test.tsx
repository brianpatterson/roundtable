import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_PERSONA_SKILLS, type Persona } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi, subskillNode, treeNode } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { PersonaPage } from './index';

// A Persona's page with what it inherits from Archetypes (ADR-0138), against the in-memory API
// (ADR-0071). The fake stores what it's told and works nothing out: a Persona's `allSkills` and the
// Skill tree are what a test seeds, and `LosesOwnItems` is an override.
const fake = setUpFakeApi();

const FRONTEND = '30000000-0000-4000-8000-000000000001';
const DATA = '30000000-0000-4000-8000-000000000002';
const RETIRED = '30000000-0000-4000-8000-000000000003';
const UNKNOWN = '30000000-0000-4000-8000-000000000009';
const ALGORITHMS = '10000000-0000-4000-8000-000000000001';
const GRAPHS = '10000000-0000-4000-8000-000000000002';
const SORTING = '10000000-0000-4000-8000-000000000003';
const TESTING = '10000000-0000-4000-8000-000000000004';

const renderPage = (personaId: string) => {
  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) snackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

  const snackbars = createSnackbars();
  const router = createTestRouter(<PersonaPage personaId={personaId} />, `/personas/${personaId}`);

  const view = render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { router, view };
};

const seedArchetypes = () =>
  fake.seedArchetypes([
    { id: FRONTEND, name: 'Frontend engineer', skillIds: [ALGORITHMS, TESTING], retired: false },
    { id: RETIRED, name: 'Webmaster', skillIds: [], retired: true },
    { id: DATA, name: 'Data engineer', skillIds: [], retired: false },
  ]);

/**
 * The tree for a user whose Persona inherits Algorithms (with the inherited Graphs and Sorting, and
 * their own Trees under it) and Testing, beside their own Coding.
 */
const seedTree = () => {
  const coding = fake.seedSkill({ name: 'Coding' });
  // Mine, under Algorithms: the fake keeps the parent as told.
  const trees = fake.seedSkill({ name: 'Trees', parentId: ALGORITHMS });

  const algorithms = treeNode({
    id: ALGORITHMS,
    name: 'Algorithms',
    inherited: true,
    subskills: [
      subskillNode({ id: GRAPHS, name: 'Graphs', inherited: true }),
      subskillNode({ id: SORTING, name: 'Sorting', inherited: true }),
      subskillNode({ id: trees.id, name: trees.name }),
    ],
  });

  fake.seedSkillTree([
    algorithms,
    treeNode({ id: coding.id, name: 'Coding' }),
    treeNode({ id: TESTING, name: 'Testing', inherited: true }),
  ]);

  return { coding, trees };
};

/** A Persona based on Frontend engineer, inheriting Algorithms and Testing. */
const seedBased = (fields: Partial<Persona> = {}) =>
  fake.seedPersona({
    name: 'Frontend',
    archetypeIds: [FRONTEND],
    allSkills: [
      { id: ALGORITHMS, inherited: true, subskillIds: [GRAPHS, SORTING] },
      { id: TESTING, inherited: true, subskillIds: [] },
    ],
    ...fields,
  });

const basedOn = () => screen.getByRole('group', { name: 'Based on' });

const archetypeBoxes = () =>
  within(basedOn())
    .getAllByRole('checkbox')
    .map((box) => [box.closest('label')?.textContent, box.getAttribute('aria-checked')]);

const inheritedList = () => screen.getByRole('list', { name: 'From its archetypes' });

/** Answers the first request with `first`, and the rest with `rest`, or from memory without it. */
const firstThen = (first: () => Response, rest: () => Response | undefined = () => undefined) => {
  let answered = false;

  return () => {
    if (answered) return rest();
    answered = true;

    return first();
  };
};

const losesOwnItems = () =>
  Response.json(
    {
      _tag: 'LosesOwnItems',
      subskills: [{ id: crypto.randomUUID(), name: 'Heaps' }],
      exercises: [{ id: crypto.randomUUID(), title: 'Invert a tree' }],
    },
    { status: 409 },
  );

describe('PersonaPage: Based on', () => {
  it('has a box for each Archetype, ticked when based on it, a retired one only then', async () => {
    seedArchetypes();
    const persona = fake.seedPersona({ archetypeIds: [DATA] });

    renderPage(persona.id);

    await waitFor(() =>
      expect(archetypeBoxes()).toEqual([
        ['Frontend engineer', 'false'],
        ['Data engineer', 'true'],
      ]),
    );
  });

  it('lists a retired Archetype the Persona is based on, ticked', async () => {
    seedArchetypes();
    const persona = fake.seedPersona({ archetypeIds: [RETIRED] });

    renderPage(persona.id);

    await waitFor(() =>
      expect(archetypeBoxes()).toEqual([
        ['Frontend engineer', 'false'],
        ['Webmaster', 'true'],
        ['Data engineer', 'false'],
      ]),
    );
  });

  it('saves the whole set at once, an id the server doesn’t list included', async () => {
    seedArchetypes();
    const persona = fake.seedPersona({ archetypeIds: [UNKNOWN] });

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Data engineer' }));

    await waitFor(() =>
      expect(fake.received('personas.setArchetypes')).toEqual([{ archetypeIds: [UNKNOWN, DATA] }]),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('checkbox', { name: 'Data engineer' }).getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(fake.received('skills.list').length).toBeGreaterThan(1);
  });

  it('ticks at once, and ignores further ticks until the answer comes', async () => {
    seedArchetypes();
    const persona = fake.seedPersona();
    const release = fake.hold('personas.setArchetypes');

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Data engineer' }));
    await waitFor(() => expect(fake.received('personas.setArchetypes')).toHaveLength(1));

    expect(archetypeBoxes()).toEqual([
      ['Frontend engineer', 'false'],
      ['Data engineer', 'true'],
    ]);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Frontend engineer' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Data engineer' }));
    expect(archetypeBoxes()).toEqual([
      ['Frontend engineer', 'false'],
      ['Data engineer', 'true'],
    ]);

    release();

    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(2));
    expect(fake.received('personas.setArchetypes')).toEqual([{ archetypeIds: [DATA] }]);
  });

  it('puts the box back when the save fails, with a snackbar', async () => {
    seedArchetypes();
    const persona = fake.seedPersona();

    fake.on('personas.setArchetypes', serverError);
    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Data engineer' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(
      screen.getByRole('checkbox', { name: 'Data engineer' }).getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('moves focus to the next box when a retired one goes once unticked', async () => {
    seedArchetypes();
    const persona = fake.seedPersona({ archetypeIds: [RETIRED] });

    renderPage(persona.id);

    const retired = await screen.findByRole('checkbox', { name: 'Webmaster' });

    await userEvent.click(retired);

    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Webmaster' })).toBeNull());
    expect(fake.received('personas.setArchetypes')).toEqual([{ archetypeIds: [] }]);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Data engineer' })),
    );
  });

  it('says the Archetypes are loading, and why they couldn’t load', async () => {
    const persona = fake.seedPersona();

    fake.on('archetypes.list', serverError);
    renderPage(persona.id);

    expect(await screen.findByText('Loading archetypes…')).toBeDefined();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
  });
});

describe('PersonaPage: inherited Skills', () => {
  it('lists each by name, linking to its page, with its subskills under it', async () => {
    seedArchetypes();
    const { trees } = seedTree();

    const persona = seedBased({
      allSkills: [
        { id: ALGORITHMS, inherited: true, subskillIds: [GRAPHS, trees.id] },
        { id: TESTING, inherited: true, subskillIds: [] },
      ],
    });

    renderPage(persona.id);

    const list = await screen.findByRole('list', { name: 'From its archetypes' });
    const links = within(list).getAllByRole('link');

    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Algorithms', `/skills/${ALGORITHMS}`],
      ['Testing', `/skills/${TESTING}`],
    ]);

    const subskills = within(list).getByRole('list', { name: 'Subskills of Algorithms' });

    // Sorting is hidden, so it's not among the subskills it has; Trees is mine, without Hide.
    expect(
      within(subskills)
        .getAllByRole('listitem')
        .map((item) => [
          item.firstElementChild?.textContent,
          within(item).queryByRole('button')?.getAttribute('aria-label'),
        ]),
    ).toEqual([
      ['Graphs', 'Hide Graphs'],
      ['Trees', undefined],
    ]);
    expect(within(list).getByRole('button', { name: 'Hide Algorithms' })).toBeDefined();
    expect(within(list).getByRole('button', { name: 'Hide Testing' })).toBeDefined();
  });

  it('reads `inherited` from the Persona, never the node’s own flag', async () => {
    seedArchetypes();
    seedTree();

    // Another Persona inherits Testing: the node is inherited, but this one has it as its own.
    const persona = seedBased({
      allSkills: [{ id: TESTING, inherited: false, subskillIds: [] }],
    });

    renderPage(persona.id);

    expect(await screen.findByRole('group', { name: 'Skills' })).toBeDefined();
    expect(screen.queryByRole('list', { name: 'From its archetypes' })).toBeNull();
  });

  it('hides a Skill at once', async () => {
    seedArchetypes();
    seedTree();
    const persona = seedBased();

    renderPage(persona.id);

    const hide = await within(
      await screen.findByRole('list', { name: 'From its archetypes' }),
    ).findByRole('button', { name: 'Hide Graphs' });

    await userEvent.click(hide);

    await waitFor(() =>
      expect(fake.received('personas.hideSkill')).toEqual([{ confirmed: undefined }]),
    );
    // The fake hides it, but works nothing out: the page shows it hidden once `allSkills` say so.
    expect(fake.received('personas.list').length).toBeGreaterThan(1);
  });

  it('keeps focus on a control that’s still there when the hidden one goes', async () => {
    seedArchetypes();
    seedTree();
    const persona = seedBased();

    // The Persona hides Graphs, as the API would answer it.
    fake.on('personas.hideSkill', () => {
      const hidden = {
        ...persona,
        createdAt: persona.createdAt.toISOString(),
        hiddenSkillIds: [GRAPHS],
        allSkills: [
          { id: ALGORITHMS, inherited: true, subskillIds: [SORTING] },
          { id: TESTING, inherited: true, subskillIds: [] },
        ],
      };

      fake.on('personas.list', () => Response.json([hidden]));

      return Response.json(hidden);
    });
    renderPage(persona.id);

    await userEvent.click(await screen.findByRole('button', { name: 'Hide Graphs' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Hide Graphs' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide Sorting' })),
    );
    expect(screen.getByRole('button', { name: 'Hidden (1)' })).toBeDefined();
  });

  it('asks before a hide that loses my own items, naming them, and confirms it', async () => {
    seedArchetypes();
    seedTree();
    const persona = seedBased();

    fake.on('personas.hideSkill', firstThen(losesOwnItems));
    renderPage(persona.id);

    await userEvent.click(await screen.findByRole('button', { name: 'Hide Algorithms' }));

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Leave some of your own skills unavailable?',
    });

    expect(within(dialog).getByRole('list', { name: 'Subskills' }).textContent).toBe('Heaps');
    expect(within(dialog).getByRole('list', { name: 'Exercises' }).textContent).toBe(
      'Invert a tree',
    );
    expect(screen.queryByRole('alert')).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('personas.hideSkill')).toEqual([
      { confirmed: undefined },
      { confirmed: true },
    ]);
  });

  it('shows a failure to confirm in the dialog, and cancelling then sends nothing more', async () => {
    seedArchetypes();
    seedTree();
    const persona = seedBased();

    fake.on('personas.hideSkill', firstThen(losesOwnItems, serverError));
    renderPage(persona.id);

    await userEvent.click(await screen.findByRole('button', { name: 'Hide Algorithms' }));

    const dialog = await screen.findByRole('alertdialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('personas.hideSkill')).toHaveLength(2);
    expect(within(inheritedList()).getByRole('button', { name: 'Hide Algorithms' })).toBeDefined();
  });
});

describe('PersonaPage: what it hides', () => {
  it('lists them in a closed section, a subskill with its Skill, with Show on each', async () => {
    const UNIT = '10000000-0000-4000-8000-000000000005';
    const SQL = '10000000-0000-4000-8000-000000000006';

    fake.seedArchetypes([
      { id: FRONTEND, name: 'Frontend engineer', skillIds: [ALGORITHMS, TESTING], retired: false },
      { id: DATA, name: 'Data engineer', skillIds: [SQL], retired: false },
    ]);
    fake.seedSkillTree([
      treeNode({
        id: ALGORITHMS,
        name: 'Algorithms',
        inherited: true,
        subskills: [
          subskillNode({ id: GRAPHS, name: 'Graphs', inherited: true }),
          subskillNode({ id: SORTING, name: 'Sorting', inherited: true }),
        ],
      }),
      treeNode({
        id: TESTING,
        name: 'Testing',
        inherited: true,
        subskills: [subskillNode({ id: UNIT, name: 'Unit tests', inherited: true })],
      }),
      treeNode({ id: SQL, name: 'SQL', inherited: true }),
    ]);

    // Graphs is hidden under Algorithms; Testing is hidden, and so is Unit tests under it, which
    // isn't listed again; SQL is a hide kept from Data engineer, which it's no longer based on.
    const persona = seedBased({
      hiddenSkillIds: [GRAPHS, TESTING, UNIT, SQL],
      allSkills: [{ id: ALGORITHMS, inherited: true, subskillIds: [SORTING] }],
    });

    renderPage(persona.id);

    const toggle = await screen.findByRole('button', { name: 'Hidden (2)' });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);

    const hidden = screen.getByRole('list', { name: 'Hidden' });

    expect(
      within(hidden)
        .getAllByRole('listitem')
        .map((item) => [
          item.firstElementChild?.textContent,
          within(item).getByRole('button').getAttribute('aria-label'),
        ]),
    ).toEqual([
      ['Algorithms: Graphs', 'Show Algorithms: Graphs'],
      ['Testing', 'Show Testing'],
    ]);
  });

  it('waits for the Archetypes before listing them, or my own Skills', async () => {
    seedArchetypes();
    seedTree();
    fake.seedSkill({ name: 'Tests', standsFor: TESTING });
    const persona = seedBased({ hiddenSkillIds: [TESTING] });
    const release = fake.hold('archetypes.list');

    renderPage(persona.id);

    const skills = await screen.findByRole('region', { name: 'Skills' });

    expect(await within(skills).findByText('Loading…')).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Hidden/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Skills' })).toBeNull();

    release();

    expect(await screen.findByRole('button', { name: 'Hidden (1)' })).toBeDefined();
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'Skills' }))
          .getAllByRole('checkbox')
          .map((box) => box.closest('label')?.textContent),
      ).toEqual(['Coding']),
    );
  });

  it('says why they aren’t listed when the Archetypes fail to load', async () => {
    seedTree();
    const persona = seedBased({ hiddenSkillIds: [TESTING] });

    fake.on('archetypes.list', serverError);
    renderPage(persona.id);

    expect(
      await screen.findByText(
        'Your skills and what this persona hides show once the archetypes load. Reload the page to try again.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Hidden/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Skills' })).toBeNull();
  });

  it('shows one again at once', async () => {
    seedArchetypes();
    seedTree();
    const persona = seedBased({ hiddenSkillIds: [TESTING] });

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('button', { name: 'Hidden (1)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show Testing' }));

    await waitFor(() =>
      expect(fake.received('personas.showSkill')).toEqual([{ id: persona.id, skillId: TESTING }]),
    );
  });
});

describe('PersonaPage: my own Skills beside inherited ones', () => {
  const boxes = () =>
    within(screen.getByRole('group', { name: 'Skills' }))
      .getAllByRole('checkbox')
      .map((box) => box.closest('label')?.textContent);

  it('leaves out one that stands for a Skill it inherits, hidden or not', async () => {
    seedArchetypes();
    seedTree();
    fake.seedSkill({ name: 'Algos', standsFor: ALGORITHMS });
    fake.seedSkill({ name: 'Tests', standsFor: TESTING });
    const persona = seedBased({ hiddenSkillIds: [TESTING] });

    renderPage(persona.id);

    await waitFor(() => expect(boxes()).toEqual(['Coding']));
  });

  it('lists one that stands for a Skill it doesn’t inherit by its node’s name', async () => {
    seedArchetypes();
    const mine = fake.seedSkill({ name: 'Tests', standsFor: TESTING });

    fake.seedSkillTree([
      treeNode({ id: TESTING, name: 'Testing', inherited: true, otherId: mine.id }),
    ]);
    const persona = fake.seedPersona();

    renderPage(persona.id);

    await waitFor(() => expect(boxes()).toEqual(['Testing']));
  });

  it(`counts the limit of ${MAX_PERSONA_SKILLS} from its own skillIds, as the server does`, async () => {
    seedArchetypes();
    const ticked = Array.from({ length: MAX_PERSONA_SKILLS - 1 }, () => crypto.randomUUID());

    fake.seedSkill({ name: 'Coding' });
    fake.seedSkill({ name: 'SQL' });
    // Its own Skills are 49 ids the library doesn't list: one more tick fills it.
    const persona = fake.seedPersona({ skillIds: ticked });
    const release = fake.hold('personas.addSkill');

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Coding' }));

    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'SQL' }).getAttribute('aria-disabled')).toBe(
        'true',
      ),
    );
    expect(screen.getByText(/the most it can have/)).toBeDefined();
    release();
  });
});

describe('PersonaPage: matching names', () => {
  const matchDialog = () => screen.findByRole('alertdialog', { name: /^Is your/ });

  /** A Persona whose inherited Algorithms has the name of my own, so it's asked once based. */
  const seedSameName = () => {
    seedArchetypes();
    const mine = fake.seedSkill({ name: 'algorithms' });

    fake.seedSkillTree([
      treeNode({ id: ALGORITHMS, name: 'Algorithms', inherited: true }),
      treeNode({ id: mine.id, name: 'algorithms' }),
    ]);

    const persona = fake.seedPersona({
      allSkills: [{ id: ALGORITHMS, inherited: true, subskillIds: [] }],
    });

    return { persona };
  };

  it('asks after a save that bases it on an Archetype, and matches them on Same skill', async () => {
    const { persona } = seedSameName();

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Frontend engineer' }));

    const dialog = await matchDialog();

    expect(dialog.getAttribute('aria-labelledby')).not.toBeNull();
    expect(
      screen.getByRole('alertdialog', { name: 'Is your “algorithms” the same as “Algorithms”?' }),
    ).toBe(dialog);
    expect(within(dialog).getByRole('textbox', { name: 'New name for yours' })).toHaveProperty(
      'value',
      'algorithms',
    );

    await userEvent.click(within(dialog).getByRole('button', { name: 'Same skill' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('skills.update')).toEqual([{ standsFor: ALGORITHMS }]);
    expect(fake.received('skills.update')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Settle names' })).toBeNull();
    expect(fake.received('skills.list').length).toBeGreaterThan(2);
  });

  it('renames mine to the name typed, on Rename mine', async () => {
    const { persona } = seedSameName();

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Frontend engineer' }));

    const dialog = await matchDialog();
    const field = within(dialog).getByRole('textbox', { name: 'New name for yours' });

    await userEvent.clear(field);
    await userEvent.type(field, 'My algorithms');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rename mine' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('skills.update')).toEqual([{ name: 'My algorithms' }]);
  });

  it('shows an error in the dialog, which stays on that Skill', async () => {
    const { persona } = seedSameName();

    fake.on('skills.update', () => Response.json({ _tag: 'SkillAlreadyMatched' }, { status: 409 }));
    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Frontend engineer' }));

    const dialog = await matchDialog();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Same skill' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Another of your skills already stands for that one.',
    );
    expect(screen.getByRole('alertdialog', { name: /“algorithms”/ })).toBe(dialog);
  });

  it('sends nothing more once closed, and the notice opens it again', async () => {
    const { persona } = seedSameName();

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Frontend engineer' }));
    await userEvent.click(within(await matchDialog()).getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('skills.update')).toEqual([]);
    expect(
      screen.getByText(
        'You have 1 skill with the same name as one this persona has. Say whether they’re the same.',
      ),
    ).toBeDefined();

    await userEvent.click(screen.getByRole('button', { name: 'Settle names' }));

    expect(await matchDialog()).toBeDefined();
  });

  it('shows the notice whenever names are left, without asking', async () => {
    const { persona } = seedSameName();

    renderPage(persona.id);

    expect(await screen.findByRole('button', { name: 'Settle names' })).toBeDefined();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('moves focus past the notice once the last name opened from it is settled', async () => {
    const { persona } = seedSameName();

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('button', { name: 'Settle names' }));
    await userEvent.click(within(await matchDialog()).getByRole('button', { name: 'Same skill' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Settle names' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename' })),
    );
  });

  it('asks about a subskill of mine under the same node, after the Skills', async () => {
    seedArchetypes();
    const mine = fake.seedSkill({ name: 'testing' });
    const own = fake.seedSkill({ name: 'graphs' });

    fake.seedSkillTree([
      treeNode({
        id: ALGORITHMS,
        name: 'Algorithms',
        inherited: true,
        subskills: [
          subskillNode({ id: GRAPHS, name: 'Graphs', inherited: true }),
          subskillNode({ id: own.id, name: 'graphs' }),
        ],
      }),
      treeNode({ id: TESTING, name: 'Testing', inherited: true }),
      treeNode({ id: mine.id, name: 'testing' }),
    ]);

    const persona = fake.seedPersona({
      allSkills: [
        { id: ALGORITHMS, inherited: true, subskillIds: [GRAPHS, own.id] },
        { id: TESTING, inherited: true, subskillIds: [] },
      ],
    });

    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('button', { name: 'Settle names' }));
    await userEvent.click(within(await matchDialog()).getByRole('button', { name: 'Same skill' }));

    expect(
      await screen.findByRole('alertdialog', {
        name: 'Is your “graphs” under Algorithms the same as “Graphs”?',
      }),
    ).toBeDefined();
    expect(fake.received('skills.update')).toEqual([{ standsFor: TESTING }]);
  });

  it('asks once when the page opens with the signal, and clears it', async () => {
    const { persona } = seedSameName();
    const { router, view } = renderPage(persona.id);

    expect(await screen.findByRole('button', { name: 'Settle names' })).toBeDefined();
    router.history.push(`/personas/${persona.id}`, {
      ...router.history.location.state,
      askAboutNames: true,
    });

    expect(await matchDialog()).toBeDefined();
    await waitFor(() => expect(router.state.location.state).not.toHaveProperty('askAboutNames'));

    // Back where it was, or reloaded, it shows only the notice.
    view.unmount();
    renderPage(persona.id);
    expect(await screen.findByRole('button', { name: 'Settle names' })).toBeDefined();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks about a change to the Archetypes that loses my own items, and cancelling unticks it', async () => {
    seedArchetypes();
    const persona = fake.seedPersona();

    fake.on('personas.setArchetypes', losesOwnItems);
    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Data engineer' }));

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Leave some of your own skills unavailable?',
    });

    // Behind the dialog, so hidden from the accessibility tree while it's open.
    expect(
      screen
        .getByRole('checkbox', { name: 'Data engineer', hidden: true })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(
      screen.getByRole('checkbox', { name: 'Data engineer' }).getAttribute('aria-checked'),
    ).toBe('false');
    expect(fake.received('personas.setArchetypes')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends the Archetypes again, confirmed, from that dialog', async () => {
    seedArchetypes();
    const persona = fake.seedPersona();

    fake.on('personas.setArchetypes', firstThen(losesOwnItems));
    renderPage(persona.id);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Data engineer' }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Continue' }),
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('personas.setArchetypes')).toEqual([
      { archetypeIds: [DATA] },
      { archetypeIds: [DATA], confirmed: true },
    ]);
  });
});
