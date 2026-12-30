import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { MAX_PERSONA_NAME, MAX_PERSONAS } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider, type TestRouter } from '../../shared/testing/router';
import { PersonasPage, usePersonas, useSkills } from './index';

// The page calls the real typed client, answered by the in-memory API (ADR-0071). The fake keeps
// Personas in name order but enforces no name rule or limit, so a 409 is an override.
const fake = setUpFakeApi();

const nameTaken = (archived: boolean) => () =>
  Response.json({ _tag: 'PersonaNameTaken', archived }, { status: 409 });

/** Every Persona `usePersonas` returns, by name: what another module would see. */
function PersonaNames() {
  const personas = usePersonas();

  return <output aria-label="Every persona">{personas.data?.map((p) => p.name).join(', ')}</output>;
}

/** The skill library's names, as a Round's prep shows them: something else the app asks for. */
function SkillNames() {
  const skills = useSkills();

  return <output aria-label="Every skill">{skills.data?.map((s) => s.name).join(', ')}</output>;
}

/** The router a test rendered, for `PersonasAndPersona` to follow. */
let shownRouter: TestRouter | undefined;

const subscribeToPath = (onChange: () => void) =>
  shownRouter?.subscribe('onResolved', onChange) ?? (() => {});

const currentPath = () => shownRouter?.state.location.pathname;

/** Whether the New persona dialog was still open over a Persona's page as it opened. */
let dialogOverOpenedPage: boolean | undefined;

/**
 * The page, and below it, away from /personas, a stand-in for a Persona's page: a heading that
 * takes focus as it opens, as PersonaPage's does, and notes any dialog still open over it, which
 * would take focus back as it closed.
 */
function PersonasAndPersona() {
  const path = useSyncExternalStore(subscribeToPath, currentPath);
  const opened = path !== '/personas';
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!opened) return;

    dialogOverOpenedPage = screen.queryByRole('dialog', { name: 'New persona' }) !== null;
    heading.current?.focus();
  }, [opened]);

  return (
    <>
      <PersonasPage />
      {opened && (
        <h2 ref={heading} tabIndex={-1}>
          A persona’s page
        </h2>
      )}
    </>
  );
}

/**
 * Renders the page without waiting for the Personas, for a test of what shows before they load.
 * `queryClient` stands in for the app's, and `ui` for what else shows with the page.
 */
const renderLoading = ({
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  ui = (
    <>
      <PersonasPage />
      <PersonaNames />
    </>
  ),
}: { readonly queryClient?: QueryClient; readonly ui?: ReactNode } = {}) => {
  const router = createTestRouter(ui, '/personas');

  shownRouter = router;

  // The skill library's dialog shows its snackbars through the provider, as in the app.
  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return router;
};

/** Renders the page and waits for the Personas to load. */
const renderPage = async (options?: Parameters<typeof renderLoading>[0]) => {
  const router = renderLoading(options);

  // The router renders the page a tick later: it's there once New persona is.
  await screen.findByRole('button', { name: 'New persona' });
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());

  return router;
};

/** The active Personas, as the list reads them, in order: each one's name and Skill count. */
const activeRows = () =>
  within(screen.getByRole('list', { name: 'Personas' }))
    .getAllByRole('listitem')
    .map((item) => [...item.children].map((child) => child.textContent));

const newPersonaButton = () => screen.getByRole('button', { name: 'New persona' });

const openDialog = async () => {
  await userEvent.click(newPersonaButton());

  return screen.findByRole('dialog', { name: 'New persona' });
};

const dialogGone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

const nameField = () => screen.getByRole('textbox', { name: 'Persona name' });

/** Opens the dialog, types the name and presses Add persona. */
const addPersona = async (name: string) => {
  await openDialog();
  await userEvent.type(nameField(), name);
  await userEvent.click(screen.getByRole('button', { name: 'Add persona' }));
};

/** Where the page navigated to after adding: the new Persona's page, by its id. */
const newPersonaPath = (router: TestRouter) =>
  waitFor(() => {
    const path = router.state.location.pathname;

    expect(path).toMatch(/^\/personas\/[0-9a-f-]{36}$/);

    return path;
  });

describe('PersonasPage: no Personas', () => {
  it('explains what a Persona is for and offers New persona', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { name: 'Personas' })).toBeDefined();
    expect(screen.getByText(/A persona is one way you present yourself/)).toBeDefined();
    expect(newPersonaButton()).toBeDefined();
    expect(screen.queryByRole('textbox', { name: 'Persona name' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Personas' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });
});

describe('PersonasPage: loading', () => {
  it('shows loading, and no list, until the Personas arrive', async () => {
    fake.seedPersona({ name: 'Manager' });

    const release = fake.hold('personas.list');
    renderLoading();

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Personas' })).toBeNull();

    release();

    expect(await screen.findByRole('list', { name: 'Personas' })).toBeDefined();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why the Personas couldn’t be loaded', async () => {
    fake.on('personas.list', serverError);
    renderLoading();

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Personas' })).toBeNull();
  });

  it('shows New persona while the Personas load and when they fail', async () => {
    const release = fake.hold('personas.list', serverError);
    renderLoading();

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(newPersonaButton()).toBeDefined();

    release();

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(newPersonaButton()).toBeDefined();
  });
});

describe('PersonasPage: the list', () => {
  it('lists the active Personas by name with every Skill they have, each linking to its page', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });
    const inherited = { id: crypto.randomUUID(), inherited: true, subskillIds: [] };

    // The count is `allSkills`, inherited ones included: not the user's own `skillIds`.
    const backend = fake.seedPersona({
      name: 'Backend engineer',
      skillIds: [coding.id],
      allSkills: [inherited, { id: coding.id, inherited: false, subskillIds: [] }],
    });

    fake.seedPersona({
      name: 'Architect',
      skillIds: [fake.seedSkill({ name: 'Design' }).id, coding.id],
      allSkills: [inherited],
    });
    fake.seedPersona({ name: 'Manager' });
    const router = await renderPage();

    expect(activeRows()).toEqual([
      ['Architect', '1 skill'],
      ['Backend engineer', '2 skills'],
      ['Manager', '0 skills'],
    ]);

    const link = screen.getByRole('link', { name: 'Backend engineer' });

    expect(link.getAttribute('href')).toBe(`/personas/${backend.id}`);
    await userEvent.click(link);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/personas/${backend.id}`));
  });

  it('keeps archived Personas in a collapsed Archived section, shown by its toggle', async () => {
    const old = fake.seedPersona({ name: 'Data analyst', archivedAt: new Date() });

    fake.seedPersona({ name: 'Backend engineer' });
    await renderPage();

    expect(activeRows()).toEqual([['Backend engineer', '0 skills']]);

    const toggle = screen.getByRole('button', { name: 'Archived (1)' });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('list', { name: 'Archived' })).toBeNull();

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    const archived = screen.getByRole('list', { name: 'Archived' });

    expect(within(archived).getByRole('link', { name: 'Data analyst' }).getAttribute('href')).toBe(
      `/personas/${old.id}`,
    );
  });
});

describe('PersonasPage: adding', () => {
  it('opens a New persona dialog with an empty name field, Cancel and Add persona', async () => {
    await renderPage();

    const dialog = await openDialog();

    expect(nameField()).toHaveProperty('value', '');
    expect(nameField().getAttribute('maxLength')).toBe(String(MAX_PERSONA_NAME));
    expect(nameField().getAttribute('aria-invalid')).not.toBe('true');

    const buttons = within(dialog).getAllByRole('button');

    expect(buttons.map((button) => [button.textContent, button.getAttribute('type')])).toEqual([
      ['Cancel', 'button'],
      ['Add persona', 'submit'],
    ]);
  });

  it('sends the name trimmed, then lists it in name order and opens its page', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    fake.seedPersona({ name: 'Manager' });
    const router = await renderPage();

    await addPersona('  Frontend engineer  ');

    const path = await newPersonaPath(router);

    expect(fake.received('personas.create')).toEqual([{ name: 'Frontend engineer' }]);
    expect(path.split('/').at(-1)).toBe(
      screen
        .getByRole('link', { name: 'Frontend engineer' })
        .getAttribute('href')
        ?.split('/')
        .at(-1),
    );
    expect(activeRows().map(([name]) => name)).toEqual([
      'Backend engineer',
      'Frontend engineer',
      'Manager',
    ]);
    await dialogGone();
  });

  it('adds on Enter in the field', async () => {
    const router = await renderPage();

    await openDialog();
    await userEvent.type(nameField(), 'Manager{Enter}');

    await newPersonaPath(router);
    expect(fake.received('personas.create')).toEqual([{ name: 'Manager' }]);
  });

  it('replaces the empty state with the list once one is added', async () => {
    await renderPage();

    await addPersona('Backend engineer');

    await waitFor(() => expect(activeRows()).toEqual([['Backend engineer', '0 skills']]));
    expect(screen.queryByText(/A persona is one way you present yourself/)).toBeNull();
  });

  it('opens the new Persona’s page only once the list has it', async () => {
    const router = await renderPage();
    const release = fake.hold('personas.list');
    await addPersona('Manager');
    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(2));

    // The refetch is held: the dialog waits with its buttons disabled.
    expect(router.state.location.pathname).toBe('/personas');

    const dialog = screen.getByRole('dialog', { name: 'New persona' });

    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.hasAttribute('disabled')),
    ).toEqual([true, true]);

    release();

    await newPersonaPath(router);
    await dialogGone();
    expect(activeRows()).toEqual([['Manager', '0 skills']]);
  });

  it('asks again for the Personas and the Skills, so the new page has what it inherits', async () => {
    fake.seedSkill({ name: 'Coding' });

    // The skill library is on screen too, as a Round's prep shows it.
    const router = await renderPage({
      ui: (
        <>
          <PersonasPage />
          <SkillNames />
        </>
      ),
    });

    await waitFor(() => expect(fake.received('skills.list')).toHaveLength(1));
    await addPersona('Manager');
    await newPersonaPath(router);
    await dialogGone();

    expect(fake.received('personas.list')).toHaveLength(2);
    expect(fake.received('skills.list')).toHaveLength(2);
  });

  it('closes before the new Persona’s page opens, so focus stays on that page', async () => {
    dialogOverOpenedPage = undefined;
    const router = await renderPage({ ui: <PersonasAndPersona /> });

    await addPersona('Manager');
    await newPersonaPath(router);

    const heading = await screen.findByRole('heading', { name: 'A persona’s page' });

    expect(dialogOverOpenedPage).toBe(false);
    await dialogGone();
    expect(document.activeElement).toBe(heading);
  });

  it('disables its buttons while the Persona is being added, and Escape doesn’t close it', async () => {
    const release = fake.hold('personas.create');
    const router = await renderPage();

    const dialog = await openDialog();

    await userEvent.type(nameField(), 'Manager');
    await userEvent.click(screen.getByRole('button', { name: 'Add persona' }));

    await waitFor(() =>
      expect(
        within(dialog)
          .getAllByRole('button')
          .map((button) => button.hasAttribute('disabled')),
      ).toEqual([true, true]),
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'New persona' })).toBeDefined();

    release();

    await newPersonaPath(router);
    await dialogGone();
  });

  it.each([
    [false, 'You already have a persona with that name.'],
    [true, 'You have an archived persona with that name. Restore it instead.'],
  ])(
    'stays open with the name as typed and a taken name’s message by the field (archived: %s)',
    async (archived, message) => {
      fake.on('personas.create', nameTaken(archived));
      const router = await renderPage();

      await addPersona('Manager');

      const dialog = screen.getByRole('dialog', { name: 'New persona' });

      expect(await within(dialog).findByText(message)).toBeDefined();
      expect(nameField()).toHaveProperty('value', 'Manager');
      expect(nameField().getAttribute('aria-invalid')).toBe('true');
      expect(nameField().getAttribute('aria-describedby')).toContain(screen.getByText(message).id);
      expect(router.state.location.pathname).toBe('/personas');
    },
  );

  it('clears a taken name’s message once the name is edited', async () => {
    fake.on('personas.create', nameTaken(false));
    await renderPage();

    await addPersona('Manager');
    expect(await screen.findByText(/You already have a persona/)).toBeDefined();

    await userEvent.type(nameField(), 's');

    expect(screen.queryByText(/You already have a persona/)).toBeNull();
  });

  it('says a name of only spaces is blank, and sends nothing', async () => {
    await renderPage();

    await addPersona('   ');

    expect(await screen.findByText('Enter a persona name.')).toBeDefined();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(fake.received('personas.create')).toEqual([]);
    expect(screen.getByRole('dialog', { name: 'New persona' })).toBeDefined();

    await userEvent.type(nameField(), 'Manager');

    expect(screen.queryByText('Enter a persona name.')).toBeNull();
  });

  it('starts no request for a blank name, so the app hears of no failed one', async () => {
    // The app's MutationCache hears every failed request, as the shell's does.
    const failures: unknown[] = [];

    const queryClient = new QueryClient({
      mutationCache: new MutationCache({ onError: (error) => void failures.push(error) }),
      defaultOptions: { queries: { retry: false } },
    });

    const router = await renderPage({ queryClient });

    await addPersona('   ');
    expect(await screen.findByText('Enter a persona name.')).toBeDefined();

    await userEvent.type(nameField(), 'Manager');
    await userEvent.click(screen.getByRole('button', { name: 'Add persona' }));
    await newPersonaPath(router);

    expect(fake.received('personas.create')).toEqual([{ name: 'Manager' }]);
    expect(failures).toEqual([]);
  });

  it.each([
    ['Cancel', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('closes on %s, sending nothing, and returns focus to New persona', async (_, close) => {
    await renderPage();
    await openDialog();
    await userEvent.type(nameField(), 'Manager');
    await close();

    await dialogGone();
    expect(fake.received('personas.create')).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(newPersonaButton()));
  });

  it(`says the limit is reached, with only Close, at ${MAX_PERSONAS} Personas`, async () => {
    for (let i = 0; i < MAX_PERSONAS; i += 1) {
      fake.seedPersona({ name: `Persona ${i}`, archivedAt: i % 2 ? new Date() : null });
    }

    await renderPage();

    expect(newPersonaButton()).toHaveProperty('disabled', false);

    const dialog = await openDialog();

    const note = within(dialog).getByText(
      `You've reached the limit: at most ${MAX_PERSONAS} personas, archived ones included.`,
    );

    expect(note.tagName).toBe('P');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => [button.textContent, button.getAttribute('type')]),
    ).toEqual([['Close', 'button']]);

    // A submit (there's no submit button, but the form is still one) sends nothing.
    const form = note.closest('form');

    if (form) fireEvent.submit(form);
    expect(fake.received('personas.create')).toEqual([]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await dialogGone();
    expect(fake.received('personas.create')).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(newPersonaButton()));
  });

  it('sends nothing once the Personas arrive at the limit, though a name was typed before', async () => {
    for (let i = 0; i < MAX_PERSONAS; i += 1) fake.seedPersona({ name: `Persona ${i}` });

    const release = fake.hold('personas.list');
    renderLoading();
    expect(await screen.findByText('Loading…')).toBeDefined();

    const dialog = await openDialog();

    await userEvent.type(nameField(), 'Manager');
    release();

    const note = await within(dialog).findByText(/You've reached the limit/);

    // The field is gone, but the form is still one, and the name typed is still held.
    const form = note.closest('form');

    if (form) fireEvent.submit(form);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await dialogGone();
    expect(fake.received('personas.create')).toEqual([]);
  });

  it('offers the field, without the note, below the limit', async () => {
    for (let i = 0; i < MAX_PERSONAS - 1; i += 1) fake.seedPersona({ name: `Persona ${i}` });

    await renderPage();
    await openDialog();

    expect(nameField()).toHaveProperty('disabled', false);
    expect(screen.queryByText(/You've reached the limit/)).toBeNull();
  });

  it('offers the field before the Personas load, with the API’s limit error under it', async () => {
    for (let i = 0; i < MAX_PERSONAS; i += 1) fake.seedPersona({ name: `Persona ${i}` });

    fake.hold('personas.list');
    fake.on('personas.create', () => Response.json({ _tag: 'TooManyPersonas' }, { status: 400 }));
    renderLoading();
    expect(await screen.findByText('Loading…')).toBeDefined();

    await addPersona('Manager');

    expect(
      await screen.findByText(
        `You can have at most ${MAX_PERSONAS} personas, archived ones included.`,
      ),
    ).toBeDefined();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText(/You've reached the limit/)).toBeNull();
  });

  it('offers the field when the Personas failed to load', async () => {
    fake.on('personas.list', serverError);
    renderLoading();
    expect(await screen.findByRole('alert')).toBeDefined();

    await openDialog();

    expect(nameField()).toBeDefined();
  });
});

describe('PersonasPage: adding, based on Archetypes', () => {
  const FRONTEND = '30000000-0000-4000-8000-000000000001';
  const DATA = '30000000-0000-4000-8000-000000000002';
  const RETIRED = '30000000-0000-4000-8000-000000000003';

  const seedArchetypes = () =>
    fake.seedArchetypes([
      { id: FRONTEND, name: 'Frontend engineer', skillIds: [], retired: false },
      { id: RETIRED, name: 'Webmaster', skillIds: [], retired: true },
      { id: DATA, name: 'Data engineer', skillIds: [], retired: false },
    ]);

  const basedOn = () => screen.getByRole('group', { name: 'Based on' });

  it('offers a box for each Archetype, none ticked, and no retired one', async () => {
    seedArchetypes();
    await renderPage();
    await openDialog();

    await waitFor(() =>
      expect(
        within(basedOn())
          .getAllByRole('checkbox')
          .map((box) => [box.closest('label')?.textContent, box.getAttribute('aria-checked')]),
      ).toEqual([
        ['Frontend engineer', 'false'],
        ['Data engineer', 'false'],
      ]),
    );
  });

  it('adds the Persona based on those ticked, and opens its page asking about names', async () => {
    seedArchetypes();
    const router = await renderPage();

    await openDialog();
    await userEvent.type(nameField(), 'Web');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Data engineer' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Frontend engineer' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Data engineer' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add persona' }));

    await newPersonaPath(router);
    expect(fake.received('personas.create')).toEqual([{ name: 'Web', archetypeIds: [FRONTEND] }]);
    expect(router.state.location.state).toMatchObject({ askAboutNames: true });
  });

  it('opens the page without asking when it’s based on none', async () => {
    seedArchetypes();
    const router = await renderPage();

    await addPersona('Web');

    await newPersonaPath(router);
    expect(fake.received('personas.create')).toEqual([{ name: 'Web' }]);
    expect(router.state.location.state).not.toHaveProperty('askAboutNames');
  });

  it('says the Archetypes are loading, and still adds a Persona', async () => {
    seedArchetypes();
    fake.hold('archetypes.list');
    const router = await renderPage();

    await openDialog();

    expect(await screen.findByText('Loading archetypes…')).toBeDefined();
    await userEvent.type(nameField(), 'Web{Enter}');
    await newPersonaPath(router);
    expect(fake.received('personas.create')).toEqual([{ name: 'Web' }]);
  });

  it('says the Archetypes couldn’t load, and still adds a Persona', async () => {
    fake.on('archetypes.list', serverError);
    const router = await renderPage();

    await openDialog();

    expect(await screen.findByText(/Couldn't load the archetypes/)).toBeDefined();
    expect(screen.queryByRole('group', { name: 'Based on' })).toBeNull();
    await userEvent.type(nameField(), 'Web{Enter}');
    await newPersonaPath(router);
    expect(fake.received('personas.create')).toEqual([{ name: 'Web' }]);
  });
});

describe('PersonasPage: the Skills link', () => {
  const skillsLink = () => screen.getByRole('link', { name: 'Skills' });

  it('links to the Skills page beside New persona, in place of the skill library', async () => {
    const router = await renderPage();

    expect(screen.queryByRole('button', { name: 'Skill library' })).toBeNull();
    expect(skillsLink().getAttribute('href')).toBe('/skills');
    expect(skillsLink().parentElement?.contains(newPersonaButton())).toBe(true);

    await userEvent.click(skillsLink());

    await waitFor(() => expect(router.state.location.pathname).toBe('/skills'));
  });

  it('shows Skills while the Personas load and when they fail', async () => {
    fake.on('personas.list', serverError);
    renderLoading();

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(skillsLink()).toBeDefined();
  });
});

describe('usePersonas', () => {
  it('returns every Persona, archived ones included, and follows one added on the page', async () => {
    fake.seedPersona({ name: 'Data analyst', archivedAt: new Date() });
    fake.seedPersona({ name: 'Manager' });
    await renderPage();

    const every = screen.getByRole('status', { name: 'Every persona' });

    await waitFor(() => expect(every.textContent).toBe('Data analyst, Manager'));

    await addPersona('Backend engineer');

    await waitFor(() => expect(every.textContent).toBe('Backend engineer, Data analyst, Manager'));
    // One list for both: the page and the hook share the module's query.
    expect(fake.received('personas.list').length).toBeLessThanOrEqual(2);
  });
});
