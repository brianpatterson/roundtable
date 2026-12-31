import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SkillNode } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import {
  exercise,
  serverError,
  setUpFakeApi,
  subskillNode,
  treeNode,
} from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { SkillPage } from './index';

// A Skill's Exercises on its page, through the real typed client answered by the in-memory API
// (ADR-0071): the tree from `seedSkillTree`, the files' Exercises and credits from
// `seedSkillExercises`, the user's own from `seedExercise`.
const fake = setUpFakeApi();

const DESIGN = 'd1d1d1d1-0000-4000-8000-000000000001';
const CACHING = 'd1d1d1d1-0000-4000-8000-000000000002';
const QUEUES = 'd1d1d1d1-0000-4000-8000-000000000003';
const SHARDING = 'd1d1d1d1-0000-4000-8000-000000000004';
const CODING = 'd1d1d1d1-0000-4000-8000-000000000005';
const GONE = 'd1d1d1d1-0000-4000-8000-000000000006';

/** System design, inherited and available, with Caching and Queues and the user's own Sharding. */
const design = (fields: Partial<SkillNode> = {}) =>
  treeNode({
    id: DESIGN,
    name: 'System design',
    inherited: true,
    subskills: [
      subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
      subskillNode({ id: QUEUES, name: 'Queues', inherited: true }),
      subskillNode({ id: SHARDING, name: 'Sharding' }),
    ],
    ...fields,
  });

const coding = treeNode({ id: CODING, name: 'Coding' });

const renderPage = (skillId = DESIGN) => {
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

  render(
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider
          router={createTestRouter(<SkillPage skillId={skillId} />, `/skills/${skillId}`)}
        />
      </QueryClientProvider>
    </SnackbarProvider>,
  );
};

const section = () => screen.getByRole('region', { name: 'Exercises' });

/** Renders the page and waits for its Exercises. */
const renderExercises = async (skillId = DESIGN) => {
  renderPage(skillId);
  await screen.findByRole('heading', { name: 'Exercises' });
  await waitFor(() => expect(within(section()).queryByText('Loading exercises…')).toBeNull());
};

/** The listed Exercises' titles, in order. */
const titles = (name = 'Exercises') =>
  Array.from(
    within(section()).getByRole('list', { name }).querySelectorAll(':scope > li'),
    (item) => item.firstElementChild?.firstElementChild?.textContent,
  );

/** Picks `option` in the menu of subskills. */
const show = async (option: string) => {
  await userEvent.click(within(section()).getByRole('combobox', { name: 'Show exercises for' }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
};

const openDialog = async (button: string, title: string) => {
  await userEvent.click(within(section()).getByRole('button', { name: button }));

  return screen.findByRole('dialog', { name: title });
};

const checkbox = (dialog: HTMLElement, name: string) =>
  within(dialog).getByRole('checkbox', { name });

const isChecked = (dialog: HTMLElement, name: string) =>
  checkbox(dialog, name).getAttribute('aria-checked') === 'true';

describe('SkillExercises: the list', () => {
  it('lists them in the API’s order, each with its link, the subskills on this page it names, and its note', async () => {
    fake.seedSkillTree([
      design({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
          subskillNode({ id: QUEUES, name: 'Queues', inherited: true, available: false }),
          subskillNode({
            id: SHARDING,
            name: 'Sharding',
            available: false,
            archivedAt: new Date(),
          }),
        ],
      }),
      coding,
    ]);
    fake.seedSkillExercises(DESIGN, {
      exercises: [
        exercise({
          title: 'Design a news feed',
          inherited: true,
          link: 'https://example.com/feed',
          skillIds: [DESIGN],
        }),
      ],
      credits: [],
    });
    fake.seedExercise({
      title: 'Cache a timeline',
      note: 'Try write-through first.',
      skillIds: [CACHING, QUEUES, SHARDING, CODING],
    });
    await renderExercises();

    expect(titles()).toEqual(['Design a news feed', 'Cache a timeline']);

    const link = within(section()).getByRole('link', {
      name: 'Design a news feed (opens in a new tab)',
    });

    expect(link.getAttribute('href')).toBe('https://example.com/feed');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // It names only the whole Skill: no subskills.
    expect(screen.queryByRole('list', { name: 'Subskills of Design a news feed' })).toBeNull();
    // Queues, inherited and unavailable, isn't on this page; Sharding, archived, is.
    expect(
      within(screen.getByRole('list', { name: 'Subskills of Cache a timeline' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['System design: Caching', 'System design: Sharding (archived)']);
    expect(screen.getByText('Try write-through first.')).toBeDefined();
    expect(screen.queryByRole('link', { name: /Cache a timeline/ })).toBeNull();
  });

  it('says so when there are none', async () => {
    fake.seedSkillTree([design()]);
    await renderExercises();

    expect(within(section()).getByText('No exercises yet.')).toBeDefined();
  });

  it('says they’re loading while the rest of the page shows, then lists them', async () => {
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    const release = fake.hold('exercises.listForSkill');

    renderPage();

    expect(
      await within(await screen.findByRole('region', { name: 'Exercises' })).findByText(
        'Loading exercises…',
      ),
    ).toBeDefined();
    expect(screen.getByRole('list', { name: 'Subskills' })).toBeDefined();

    release();

    expect(await within(section()).findByText('Cache a timeline')).toBeDefined();
  });

  it('shows a failure where they’d be', async () => {
    fake.seedSkillTree([design()]);
    fake.on('exercises.listForSkill', serverError);
    renderPage();

    expect(
      (await within(await screen.findByRole('region', { name: 'Exercises' })).findByRole('alert'))
        .textContent,
    ).toBe('Something went wrong. Please try again.');
    expect(screen.getByRole('list', { name: 'Subskills' })).toBeDefined();
  });

  it('shows the credits below them, each source and license linked, with what was changed', async () => {
    fake.seedSkillTree([design()]);
    fake.seedSkillExercises(DESIGN, {
      exercises: [exercise({ title: 'Design a news feed', inherited: true, skillIds: [DESIGN] })],
      credits: [
        {
          name: 'Open primer',
          url: 'https://example.com/primer',
          license: 'CC BY 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
          changes: 'Shortened the titles.',
        },
      ],
    });
    await renderExercises();

    const credits = within(section()).getByRole('list', { name: 'Credits' });
    const [credit] = within(credits).getAllByRole('listitem');

    expect(credit?.textContent).toBe('Open primer, under CC BY 4.0. Shortened the titles.');
    expect(within(credits).getByRole('link', { name: 'Open primer' }).getAttribute('href')).toBe(
      'https://example.com/primer',
    );
    expect(within(credits).getByRole('link', { name: 'CC BY 4.0' }).getAttribute('href')).toBe(
      'https://creativecommons.org/licenses/by/4.0/',
    );
  });

  it('still shows the Exercises of an unavailable Skill, with no Add exercise', async () => {
    fake.seedSkillTree([design({ available: false })]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [DESIGN] });
    await renderExercises();

    expect(titles()).toEqual(['Cache a timeline']);
    expect(within(section()).queryByRole('button', { name: 'Add exercise' })).toBeNull();
    expect(within(section()).getByRole('button', { name: 'Edit Cache a timeline' })).toBeDefined();
  });
});

describe('SkillExercises: the menu of subskills', () => {
  it('lists "All subskills" first, then the available subskills', async () => {
    fake.seedSkillTree([
      design({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
          subskillNode({ id: QUEUES, name: 'Queues', inherited: true, available: false }),
        ],
      }),
    ]);
    await renderExercises();

    await userEvent.click(within(section()).getByRole('combobox', { name: 'Show exercises for' }));

    expect(
      within(await screen.findByRole('listbox'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['All subskills', 'Caching']);
  });

  it('shows only those that name the one picked, archived ones and their count included', async () => {
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    fake.seedExercise({ title: 'Queue the emails', skillIds: [QUEUES] });
    fake.seedExercise({ title: 'Old cache', skillIds: [CACHING], archivedAt: new Date() });
    fake.seedExercise({ title: 'Old queue', skillIds: [QUEUES], archivedAt: new Date() });
    fake.seedExercise({ title: 'Older queue', skillIds: [QUEUES], archivedAt: new Date() });
    await renderExercises();

    expect(titles()).toEqual(['Cache a timeline', 'Queue the emails']);
    expect(within(section()).getByRole('button', { name: 'Archived (3)' })).toBeDefined();

    await show('Caching');

    expect(titles()).toEqual(['Cache a timeline']);

    await userEvent.click(within(section()).getByRole('button', { name: 'Archived (1)' }));

    expect(titles('Archived')).toEqual(['Old cache']);
  });

  it('says when none names the subskill picked', async () => {
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    await renderExercises();

    await show('Queues');

    expect(within(section()).getByText('No exercises name this subskill.')).toBeDefined();
  });

  it('is hidden when there are no subskills to pick', async () => {
    fake.seedSkillTree([coding]);
    await renderExercises(CODING);

    expect(within(section()).queryByRole('combobox')).toBeNull();
  });

  it('starts on "All subskills" for a subskill’s URL', async () => {
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    fake.seedExercise({ title: 'Queue the emails', skillIds: [QUEUES] });
    await renderExercises(CACHING);

    expect(
      within(section()).getByRole('combobox', { name: 'Show exercises for' }).textContent,
    ).toBe('All subskills');
    expect(titles()).toEqual(['Cache a timeline', 'Queue the emails']);
  });

  it('goes back to "All subskills" when the one picked is archived', async () => {
    fake.seedSkill({ id: SHARDING, name: 'Sharding', parentId: DESIGN });
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Shard the users', skillIds: [SHARDING] });
    fake.seedExercise({ title: 'Queue the emails', skillIds: [QUEUES] });
    await renderExercises();
    await show('Sharding');

    expect(titles()).toEqual(['Shard the users']);

    fake.on('skills.update', () => {
      fake.seedSkillTree([
        design({
          subskills: [
            subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
            subskillNode({ id: QUEUES, name: 'Queues', inherited: true }),
            subskillNode({
              id: SHARDING,
              name: 'Sharding',
              available: false,
              archivedAt: new Date(),
            }),
          ],
        }),
      ]);

      return undefined;
    });
    await userEvent.click(screen.getByRole('button', { name: 'Archive Sharding' }));

    await waitFor(() =>
      expect(
        within(section()).getByRole('combobox', { name: 'Show exercises for' }).textContent,
      ).toBe('All subskills'),
    );
    expect(titles()).toEqual(['Shard the users', 'Queue the emails']);
  });
});

describe('SkillExercises: the user’s own', () => {
  it('gives the files’ ones no actions, and the user’s own Edit and Archive, named after them', async () => {
    fake.seedSkillTree([design()]);
    fake.seedSkillExercises(DESIGN, {
      exercises: [exercise({ title: 'Design a news feed', inherited: true, skillIds: [DESIGN] })],
      credits: [],
    });
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    await renderExercises();

    const [files, mine] = within(
      within(section()).getByRole('list', { name: 'Exercises' }),
    ).getAllByRole('listitem');

    expect(within(files!).queryAllByRole('button')).toEqual([]);
    expect(
      within(mine!)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Edit Cache a timeline', 'Archive Cache a timeline']);
  });

  it('archives one into the closed section with Restore only, focus on Add exercise, and restores it', async () => {
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    await renderExercises();

    await userEvent.click(
      within(section()).getByRole('button', { name: 'Archive Cache a timeline' }),
    );

    const toggle = await within(section()).findByRole('button', { name: 'Archived (1)' });

    expect(fake.received('exercises.update')).toEqual([{ archived: true }]);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Archived Cache a timeline.')).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(section()).getByRole('button', { name: 'Add exercise' }),
      ),
    );

    await userEvent.click(toggle);

    const archived = within(section()).getByRole('list', { name: 'Archived' });

    expect(
      within(archived)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Restore Cache a timeline']);

    await userEvent.click(within(archived).getByRole('button'));

    await waitFor(() => expect(titles()).toEqual(['Cache a timeline']));
    expect(screen.getByText('Restored Cache a timeline.')).toBeDefined();
  });

  it('moves focus to the archived section’s toggle when there’s no Add exercise', async () => {
    fake.seedSkillTree([design({ available: false })]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [DESIGN] });
    await renderExercises();

    await userEvent.click(
      within(section()).getByRole('button', { name: 'Archive Cache a timeline' }),
    );

    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(section()).getByRole('button', { name: 'Archived (1)' }),
      ),
    );
  });

  it('shows a failed Archive in an error snackbar, and keeps it', async () => {
    fake.seedSkillTree([design()]);
    fake.seedExercise({ title: 'Cache a timeline', skillIds: [CACHING] });
    fake.on('exercises.update', serverError);
    await renderExercises();

    await userEvent.click(
      within(section()).getByRole('button', { name: 'Archive Cache a timeline' }),
    );

    expect((await screen.findByRole('alert', { hidden: true })).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(titles()).toEqual(['Cache a timeline']);
  });
});

describe('SkillExercises: Add exercise and Edit', () => {
  it('adds one with this Skill picked, and lists it', async () => {
    fake.seedSkillTree([design(), coding]);
    await renderExercises();

    const dialog = await openDialog('Add exercise', 'Add exercise');

    expect(isChecked(dialog, 'System design')).toBe(true);
    expect(
      within(within(dialog).getByRole('group', { name: 'Other skills' }))
        .getAllByRole('checkbox')
        .map((box) => box.closest('label')?.textContent),
    ).toEqual(['Coding']);

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Title' }),
      ' Cache a timeline ',
    );
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Link (optional)' }),
      'https://example.com/cache',
    );
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Note (optional)' }),
      'Start small.',
    );
    await userEvent.click(checkbox(dialog, 'Coding'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add exercise' }));

    await waitFor(() => expect(titles()).toEqual(['Cache a timeline']));
    expect(fake.received('exercises.create')).toEqual([
      {
        title: 'Cache a timeline',
        link: 'https://example.com/cache',
        note: 'Start small.',
        skillIds: [DESIGN, CODING],
      },
    ]);
    expect(screen.getByText('Added Cache a timeline.')).toBeDefined();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add exercise' })).toBeNull());
  });

  it('starts with the subskill the menu has picked', async () => {
    fake.seedSkillTree([design()]);
    await renderExercises();
    await show('Queues');

    const dialog = await openDialog('Add exercise', 'Add exercise');

    expect(isChecked(dialog, 'Queues')).toBe(true);
    expect(isChecked(dialog, 'System design')).toBe(false);
  });

  it('shows why each field can’t be sent, and sends nothing', async () => {
    fake.seedSkillTree([design()]);
    await renderExercises();

    const dialog = await openDialog('Add exercise', 'Add exercise');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), '   ');
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Link (optional)' }),
      'javascript:alert(1)',
    );
    await userEvent.click(checkbox(dialog, 'System design'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add exercise' }));

    expect(
      within(dialog).getByRole('textbox', { name: 'Title' }).getAttribute('aria-describedby'),
    ).toBeTruthy();
    expect(within(dialog).getByText('Enter a title.')).toBeDefined();
    expect(
      within(dialog).getByText('Enter a web address that starts with http:// or https://.'),
    ).toBeDefined();

    const skills = within(dialog).getByRole('group', { name: 'Skills' });

    expect(skills.getAttribute('aria-describedby')).toBe(
      within(dialog).getByText('Pick at least one skill or subskill.').id,
    );
    expect(fake.received('exercises.create')).toEqual([]);
  });

  it('refuses a title that’s too long, and stops the link and note at their limits', async () => {
    fake.seedSkillTree([design()]);
    await renderExercises();

    const dialog = await openDialog('Add exercise', 'Add exercise');
    const title = within(dialog).getByRole('textbox', { name: 'Title' });

    await userEvent.click(title);
    await userEvent.paste('x'.repeat(201));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add exercise' }));

    expect(within(dialog).getByText('Use at most 200 characters.')).toBeDefined();
    expect(fake.received('exercises.create')).toEqual([]);
    expect(
      within(dialog).getByRole('textbox', { name: 'Link (optional)' }).getAttribute('maxlength'),
    ).toBe('2000');
    expect(
      within(dialog).getByRole('textbox', { name: 'Note (optional)' }).getAttribute('maxlength'),
    ).toBe('2000');
  });

  it('disables the rest at 3, with a note that says so', async () => {
    fake.seedSkillTree([design(), coding, treeNode({ name: 'Behavioral' })]);
    await renderExercises();

    const dialog = await openDialog('Add exercise', 'Add exercise');

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Subskills of System design' }),
    );
    await userEvent.click(checkbox(dialog, 'Caching'));
    await userEvent.click(checkbox(dialog, 'Queues'));
    await userEvent.click(checkbox(dialog, 'Coding'));

    expect(
      within(dialog).getByText('You can pick at most 3. Untick one to pick another.'),
    ).toBeDefined();
    expect(checkbox(dialog, 'Behavioral').hasAttribute('data-disabled')).toBe(true);
    expect(checkbox(dialog, 'Sharding').hasAttribute('data-disabled')).toBe(true);
  });

  it('shows an API error in the dialog', async () => {
    fake.seedSkillTree([design()]);
    fake.on('exercises.create', () => Response.json({ _tag: 'TooManyExercises' }, { status: 400 }));
    await renderExercises();

    const dialog = await openDialog('Add exercise', 'Add exercise');

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Title' }),
      'Cache a timeline{Enter}',
    );

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'You can have at most 500 exercises, archived ones included.',
    );
  });

  it('edits one on what it has, keeping a subskill no longer available, which can be unticked', async () => {
    fake.seedSkillTree([
      design({
        subskills: [
          subskillNode({ id: CACHING, name: 'Caching', inherited: true }),
          subskillNode({
            id: SHARDING,
            name: 'Sharding',
            available: false,
            archivedAt: new Date(),
          }),
        ],
      }),
    ]);
    fake.seedExercise({
      title: 'Shard the users',
      link: 'https://example.com/shard',
      note: 'By region.',
      skillIds: [SHARDING, CACHING],
    });
    await renderExercises();

    const dialog = await openDialog('Edit Shard the users', 'Edit Shard the users');

    expect(within(dialog).getByRole('textbox', { name: 'Title' })).toHaveProperty(
      'value',
      'Shard the users',
    );
    expect(within(dialog).getByRole('textbox', { name: 'Link (optional)' })).toHaveProperty(
      'value',
      'https://example.com/shard',
    );
    expect(within(dialog).getByRole('textbox', { name: 'Note (optional)' })).toHaveProperty(
      'value',
      'By region.',
    );
    expect(isChecked(dialog, 'System design: Sharding (archived)')).toBe(true);
    expect(isChecked(dialog, 'Caching')).toBe(true);

    const title = within(dialog).getByRole('textbox', { name: 'Title' });

    await userEvent.clear(title);
    await userEvent.type(title, 'Shard the accounts');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(titles()).toEqual(['Shard the accounts']));
    expect(fake.received('exercises.update')).toEqual([
      {
        title: 'Shard the accounts',
        link: 'https://example.com/shard',
        note: 'By region.',
        skillIds: [SHARDING, CACHING],
      },
    ]);

    const again = await openDialog('Edit Shard the accounts', 'Edit Shard the accounts');

    await userEvent.click(checkbox(again, 'System design: Sharding (archived)'));

    expect(isChecked(again, 'System design: Sharding (archived)')).toBe(false);

    await userEvent.click(within(again).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(fake.received('exercises.update')).toHaveLength(2));
    expect(fake.received('exercises.update')[1]).toMatchObject({ skillIds: [CACHING] });
  });

  it('saves one whose only id the tree doesn’t have, counting it toward 3', async () => {
    fake.seedSkillTree([design(), coding, treeNode({ name: 'Behavioral' })]);
    fake.seedExercise({ title: 'Lost one', skillIds: [GONE, DESIGN] });
    await renderExercises();

    const dialog = await openDialog('Edit Lost one', 'Edit Lost one');

    await userEvent.click(checkbox(dialog, 'Coding'));

    // GONE, System design and Coding: 3.
    expect(checkbox(dialog, 'Behavioral').hasAttribute('data-disabled')).toBe(true);

    await userEvent.click(checkbox(dialog, 'System design'));
    await userEvent.click(checkbox(dialog, 'Coding'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(fake.received('exercises.update')).toHaveLength(1));
    expect(fake.received('exercises.update')[0]).toMatchObject({ skillIds: [GONE] });
  });
});
