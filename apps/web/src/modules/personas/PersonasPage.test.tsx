import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_PERSONA_NAME, MAX_PERSONAS } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider, type TestRouter } from '../../shared/testing/router';
import { PersonasPage, usePersonas } from './index';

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

/**
 * An override that holds a request until `release` is called, then answers with `answer`, or
 * from memory without one.
 */
const hold = (answer?: () => Response) => {
  let release = () => {};

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const override = async () => {
    await held;

    return answer?.();
  };

  return { override, release };
};

/** Renders the page without waiting for the Personas, for a test of what shows before they load. */
const renderLoading = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const router = createTestRouter(
    <>
      <PersonasPage />
      <PersonaNames />
    </>,
    '/personas',
  );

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
const renderPage = async () => {
  const router = renderLoading();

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

    const { override, release } = hold();

    fake.on('personas.list', override);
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
    const { override, release } = hold(serverError);

    fake.on('personas.list', override);
    renderLoading();

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(newPersonaButton()).toBeDefined();

    release();

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(newPersonaButton()).toBeDefined();
  });
});

describe('PersonasPage: the list', () => {
  it('lists the active Personas by name with their Skill counts, each linking to its page', async () => {
    const backend = fake.seedPersona({
      name: 'Backend engineer',
      skillIds: [fake.seedSkill({ name: 'Coding' }).id, fake.seedSkill({ name: 'SQL' }).id],
    });

    fake.seedPersona({ name: 'Architect', skillIds: [fake.seedSkill({ name: 'Design' }).id] });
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
    const { override, release } = hold();

    fake.on('personas.list', override);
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

  it('disables its buttons while the Persona is being added, and Escape doesn’t close it', async () => {
    const { override, release } = hold();

    fake.on('personas.create', override);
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

  it('opens again with an empty field and no error from the last try', async () => {
    fake.on('personas.create', nameTaken(false));
    await renderPage();

    await addPersona('Manager');
    expect(await screen.findByText(/You already have a persona/)).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await dialogGone();

    await openDialog();

    expect(nameField()).toHaveProperty('value', '');
    expect(screen.queryByText(/You already have a persona/)).toBeNull();
    expect(nameField().getAttribute('aria-invalid')).not.toBe('true');
  });

  it('opens again without the last blank name’s message', async () => {
    await renderPage();

    await addPersona('   ');
    expect(await screen.findByText('Enter a persona name.')).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await dialogGone();

    await openDialog();

    expect(screen.queryByText('Enter a persona name.')).toBeNull();
    expect(nameField().getAttribute('aria-invalid')).not.toBe('true');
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

  it('offers the field, without the note, below the limit', async () => {
    for (let i = 0; i < MAX_PERSONAS - 1; i += 1) fake.seedPersona({ name: `Persona ${i}` });

    await renderPage();
    await openDialog();

    expect(nameField()).toHaveProperty('disabled', false);
    expect(screen.queryByText(/You've reached the limit/)).toBeNull();
  });

  it('offers the field before the Personas load, with the API’s limit error under it', async () => {
    for (let i = 0; i < MAX_PERSONAS; i += 1) fake.seedPersona({ name: `Persona ${i}` });

    const { override } = hold();

    fake.on('personas.list', override);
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

describe('PersonasPage: the skill library', () => {
  const libraryButton = () => screen.getByRole('button', { name: 'Skill library' });

  it('opens the library from its button beside the heading, with no link to a Skills page', async () => {
    fake.seedSkill({ name: 'System design' });
    await renderPage();

    expect(screen.queryByRole('link', { name: 'Skill library' })).toBeNull();
    expect(libraryButton().parentElement?.contains(newPersonaButton())).toBe(true);

    await userEvent.click(libraryButton());

    const dialog = await screen.findByRole('dialog', { name: 'Skill library' });

    expect(await within(dialog).findByText('System design')).toBeDefined();

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Skill name' }), 'Coding');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add skill' }));

    expect(await within(dialog).findByText('Coding')).toBeDefined();
    expect(fake.received('skills.create')).toEqual([{ name: 'Coding' }]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await dialogGone();
    await waitFor(() => expect(document.activeElement).toBe(libraryButton()));
  });

  it('shows Skill library while the Personas load and when they fail', async () => {
    fake.on('personas.list', serverError);
    renderLoading();

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(libraryButton()).toBeDefined();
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
