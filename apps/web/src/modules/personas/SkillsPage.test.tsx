import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_SKILL_NAME, MAX_SKILLS } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi, subskillNode, treeNode } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { SkillsPage } from './index';

// The page calls the real typed client, answered by the in-memory API (ADR-0071). Unseeded, the
// fake's tree is its own Skills'; inherited ones come from `seedSkillTree`.
const fake = setUpFakeApi();

const renderLoading = () => {
  const appSnackbars = createSnackbars();

  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) appSnackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(<SkillsPage />, '/skills');

  render(
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return router;
};

const renderPage = async () => {
  const router = renderLoading();

  await screen.findByRole('button', { name: 'New skill' });
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());

  return router;
};

/** A list's rows: each one's name and its count of subskills. */
const rows = (name: string) =>
  within(screen.getByRole('list', { name, hidden: true }))
    .getAllByRole('listitem', { hidden: true })
    .map((item) => [...item.children].map((child) => child.textContent));

const openDialog = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'New skill' }));

  return screen.findByRole('dialog', { name: 'New skill' });
};

const nameField = () => screen.getByRole('textbox', { name: 'Skill name' });

describe('SkillsPage: the list', () => {
  it('lists every available Skill by name, each a link to its page, with its available subskills counted', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    fake.seedSkill({ name: 'Trees', parentId: coding.id });
    fake.seedSkill({ name: 'Tries', parentId: coding.id, archivedAt: new Date() });
    fake.seedSkill({ name: 'Algorithms' });
    await renderPage();

    expect(screen.getByRole('heading', { name: 'Skills' })).toBeDefined();
    expect(rows('Skills')).toEqual([
      ['Algorithms', '0 subskills'],
      ['Coding', '2 subskills'],
    ]);
    expect(screen.getByRole('link', { name: 'Coding' }).getAttribute('href')).toBe(
      `/skills/${coding.id}`,
    );
  });

  it('lists inherited Skills a Persona has, by the tree’s id, and leaves out one none has', async () => {
    const design = 'a1a1a1a1-0000-4000-8000-000000000001';

    fake.seedSkillTree([
      treeNode({ name: 'Behavioral', inherited: true, available: false }),
      treeNode({
        id: design,
        name: 'System design',
        inherited: true,
        subskills: [
          subskillNode({ name: 'Caching', inherited: true }),
          subskillNode({ name: 'Queues', inherited: true, available: false }),
        ],
      }),
    ]);
    await renderPage();

    expect(rows('Skills')).toEqual([['System design', '1 subskill']]);
    expect(screen.getByRole('link', { name: 'System design' }).getAttribute('href')).toBe(
      `/skills/${design}`,
    );
    expect(screen.queryByText('Behavioral')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it('puts archived top-level Skills in a section closed by default, each a link too', async () => {
    const leadership = fake.seedSkill({ name: 'Leadership', archivedAt: new Date() });

    fake.seedSkill({ name: 'Coding' });
    await renderPage();

    const toggle = screen.getByRole('button', { name: 'Archived (1)' });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'Leadership' })).toBeNull();
    expect(rows('Skills')).toEqual([['Coding', '0 subskills']]);

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rows('Archived')).toEqual([['Leadership', '0 subskills']]);
    expect(screen.getByRole('link', { name: 'Leadership' }).getAttribute('href')).toBe(
      `/skills/${leadership.id}`,
    );
  });

  it('explains what a Skill is for when there are none', async () => {
    await renderPage();

    expect(screen.getByText(/A skill is something you practice for interviews/)).toBeDefined();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('says it’s loading, then why the Skills couldn’t load', async () => {
    fake.on('skills.tree', serverError);
    renderLoading();

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByRole('button', { name: 'New skill' })).toBeDefined();
  });
});

describe('SkillsPage: New skill', () => {
  it('adds a top-level Skill, lists it and stays on the page, with focus back on New skill', async () => {
    fake.seedSkill({ name: 'Coding' });
    const router = await renderPage();

    const dialog = await openDialog();

    expect(nameField().getAttribute('maxLength')).toBe(String(MAX_SKILL_NAME));
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    await userEvent.type(nameField(), '  Algorithms ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add skill' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New skill' })).toBeNull());
    expect(fake.received('skills.create')).toEqual([{ name: 'Algorithms', parentId: null }]);
    expect(rows('Skills')).toEqual([
      ['Algorithms', '0 subskills'],
      ['Coding', '0 subskills'],
    ]);
    expect(router.state.location.pathname).toBe('/skills');
    // The polite snackbar, a confirmation.
    expect(await screen.findByText('Added Algorithms.')).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New skill' })),
    );
  });

  it('shows why a taken name is refused on the field, and keeps the dialog open', async () => {
    fake.on('skills.create', () =>
      Response.json({ _tag: 'SkillNameTaken', archived: true }, { status: 409 }),
    );
    await renderPage();

    const dialog = await openDialog();

    await userEvent.type(nameField(), 'Coding{Enter}');

    expect(
      await within(dialog).findByText(
        'You have an archived skill with that name. Restore it instead.',
      ),
    ).toBeDefined();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'New skill' })).toBeDefined();
  });

  it('says a blank name needs a name, and sends nothing', async () => {
    await renderPage();

    const dialog = await openDialog();

    await userEvent.type(nameField(), '   {Enter}');

    expect(await within(dialog).findByText('Enter a skill name.')).toBeDefined();
    expect(fake.received('skills.create')).toEqual([]);
  });

  it(`says so in place of the field at ${MAX_SKILLS} Skills and subskills, with only Close`, async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    for (let i = 1; i < MAX_SKILLS; i += 1) {
      fake.seedSkill({ name: `Sub ${i}`, parentId: coding.id, archivedAt: new Date() });
    }

    await renderPage();

    const dialog = await openDialog();

    expect(
      within(dialog).getByText(
        `You've reached the limit: at most ${MAX_SKILLS} skills and subskills together, archived ones included.`,
      ),
    ).toBeDefined();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Close']);
  });
});
