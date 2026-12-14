import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from '../../shared/api';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { useNewApplicationDialog } from './NewApplicationDialog';
import { applicationsQueryKey } from './queries';

// The dialog calls the real typed client, answered by the in-memory API.
const fake = setUpFakeApi();

/** The applications the dialog sent, as the contract decoded them. */
const sent = () => fake.received('applications.create');

/** What a caller does with the hook: a button that opens it, and the dialog. */
function Opener() {
  const newApplication = useNewApplicationDialog();

  return (
    <>
      <button type="button" onClick={newApplication.open}>
        New application
      </button>
      {newApplication.dialog}
    </>
  );
}

/** What the list beside the dialog shows: the applications the API has. */
function Companies() {
  const list = useQuery({ queryKey: applicationsQueryKey, queryFn: api.listApplications });

  return (
    <ul aria-label="Applications">
      {list.data?.map((a) => (
        <li key={a.id}>{a.company}</li>
      ))}
    </ul>
  );
}

const renderOpener = (withList = false) => {
  const router = createTestRouter(
    <>
      <Opener />
      {withList && <Companies />}
    </>,
    '/applications',
  );

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TestRouterProvider router={router} />
    </QueryClientProvider>,
  );

  return router;
};

const opener = () => screen.findByRole('button', { name: 'New application' });

const openDialog = async () => {
  await userEvent.click(await opener());

  return screen.findByRole('dialog', { name: 'New application' });
};

const dialogGone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

const fillIn = async () => {
  await userEvent.type(screen.getByLabelText('Company'), 'Acme');
  await userEvent.type(screen.getByLabelText('Job title'), 'Engineer');
};

const value = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label).value;

describe('useNewApplicationDialog', () => {
  it('opens a dialog with empty fields and Cancel, Save for later and Add as applied, in that order', async () => {
    renderOpener();
    const dialog = await openDialog();

    expect(value('Company')).toBe('');
    expect(value('Job title')).toBe('');
    expect(value(/Job description link/)).toBe('');
    expect(within(dialog).getByText('Optional')).toBeDefined();
    expect(within(dialog).queryByRole('alert')).toBeNull();

    const buttons = within(dialog).getAllByRole('button');

    expect(buttons.map((button) => button.textContent)).toEqual([
      'Cancel',
      'Save for later',
      'Add as applied',
    ]);
    // Only Add as applied submits, so Enter in a field adds as applied.
    expect(buttons.map((button) => button.getAttribute('type'))).toEqual([
      'button',
      'button',
      'submit',
    ]);
  });

  it('adds an application as applied, then opens again empty', async () => {
    renderOpener();
    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() =>
      expect(sent()).toEqual([
        { company: 'Acme', jobTitle: 'Engineer', jobUrl: null, status: 'applied', personaId: null },
      ]),
    );
    await dialogGone();

    await openDialog();
    expect(value('Company')).toBe('');
    expect(value('Job title')).toBe('');
  });

  it('sends the job description link, and opens again without it', async () => {
    renderOpener();
    await openDialog();
    await fillIn();
    await userEvent.type(screen.getByLabelText(/Job description link/), 'https://acme.test/job');
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ jobUrl: 'https://acme.test/job' });
    await dialogGone();

    await openDialog();
    expect(value(/Job description link/)).toBe('');
  });

  it('submits without the browser sending the form itself, which would reload the page', async () => {
    // Caught on the way down: the dialog keeps the event from bubbling past its own form.
    const submits: Event[] = [];
    const onSubmit = (e: Event) => submits.push(e);

    document.addEventListener('submit', onSubmit, { capture: true });

    try {
      renderOpener();
      await openDialog();
      await fillIn();
      await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));
      await waitFor(() => expect(sent()).toHaveLength(1));
    } finally {
      document.removeEventListener('submit', onSubmit, { capture: true });
    }

    expect(submits.map((e) => e.defaultPrevented)).toEqual([true]);
  });

  it('refreshes the applications list after adding, and not the Personas', async () => {
    renderOpener(true);
    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    expect(
      await within(screen.getByRole('list', { name: 'Applications' })).findByText('Acme'),
    ).toBeTruthy();
    expect(fake.received('personas.list')).toHaveLength(1);
  });

  it('opens the new Application’s page once it’s added', async () => {
    const router = renderOpener();

    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toMatch(/^\/applications\/[0-9a-f-]{36}$/),
    );

    const id = router.state.location.pathname.split('/').at(-1) ?? '';

    expect(fake.application(id)).toMatchObject({ company: 'Acme', jobTitle: 'Engineer' });
    await dialogGone();
  });

  it('closes before the new Application’s page opens, however long that takes', async () => {
    const router = renderOpener();
    const navigate = router.navigate;
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    // The page is slow to open: the router waits until the test lets it go.
    router.navigate = async (options) => {
      await held;

      return navigate(options);
    };

    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await dialogGone();
    expect(router.state.location.pathname).toBe('/applications');

    release();
    await waitFor(() =>
      expect(router.state.location.pathname).toMatch(/^\/applications\/[0-9a-f-]{36}$/),
    );
  });

  it('saves an application for later without sending it', async () => {
    renderOpener();
    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Save for later' }));

    await waitFor(() =>
      expect(sent()).toEqual([
        { company: 'Acme', jobTitle: 'Engineer', jobUrl: null, status: 'saved', personaId: null },
      ]),
    );
    await dialogGone();
  });

  it('adds as applied when Enter is pressed, even after a save for later', async () => {
    renderOpener();
    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    await dialogGone();

    await openDialog();
    await fillIn();
    await userEvent.type(screen.getByLabelText('Job title'), '{Enter}');

    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ status: 'applied' });
  });

  it('adds as applied on Enter after Save for later was refused for an empty Company', async () => {
    renderOpener();
    await openDialog();
    await userEvent.type(screen.getByLabelText('Job title'), 'Engineer');
    await userEvent.click(screen.getByRole('button', { name: 'Save for later' }));

    // The browser refuses the form: nothing is sent, and the dialog stays.
    expect(sent()).toEqual([]);
    expect(screen.getByRole('dialog', { name: 'New application' })).toBeDefined();

    await userEvent.type(screen.getByLabelText('Company'), 'Acme{Enter}');

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ company: 'Acme', status: 'applied' });
  });

  it('disables its buttons while the request is pending, and Escape doesn’t close it', async () => {
    let release = () => {};

    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    fake.on('applications.create', async () => {
      await held;

      return undefined;
    });
    renderOpener();
    const dialog = await openDialog();

    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() =>
      expect(
        within(dialog)
          .getAllByRole('button')
          .map((button) => button.hasAttribute('disabled')),
      ).toEqual([true, true, true]),
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'New application' })).toBeDefined();

    release();
    await dialogGone();
  });

  it('stays open with the fields as typed and shows why when the API refuses', async () => {
    fake.on('applications.create', serverError);
    renderOpener();
    const dialog = await openDialog();

    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(value('Company')).toBe('Acme');
    expect(value('Job title')).toBe('Engineer');
  });

  it('closes on Cancel, sending nothing, and returns focus to its opener', async () => {
    renderOpener();
    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await dialogGone();
    expect(sent()).toEqual([]);
    await waitFor(async () => expect(document.activeElement).toBe(await opener()));
  });

  it('closes on Escape, sending nothing, and returns focus to its opener', async () => {
    renderOpener();
    await openDialog();
    await fillIn();
    await userEvent.keyboard('{Escape}');

    await dialogGone();
    expect(sent()).toEqual([]);
    await waitFor(async () => expect(document.activeElement).toBe(await opener()));
  });
});

/** A caller that names where focus returns: another button than the one that opened it. */
function OpenerWithReturn() {
  const target = useRef<HTMLButtonElement>(null);
  const newApplication = useNewApplicationDialog({ returnFocusTo: target });

  return (
    <>
      <button type="button" onClick={newApplication.open}>
        New application
      </button>
      <button type="button" ref={target}>
        Return here
      </button>
      {newApplication.dialog}
    </>
  );
}

describe('useNewApplicationDialog: returnFocusTo', () => {
  const renderWithReturn = () =>
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TestRouterProvider router={createTestRouter(<OpenerWithReturn />, '/applications')} />
      </QueryClientProvider>,
    );

  it('leaves focus to the new page once it adds, rather than taking it there', async () => {
    renderWithReturn();
    await openDialog();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    await dialogGone();
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Return here' }));
  });

  it('returns focus there, not to its opener, when it closes', async () => {
    renderWithReturn();
    await openDialog();
    await userEvent.keyboard('{Escape}');

    await dialogGone();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Return here' })),
    );
  });
});

describe('useNewApplicationDialog: Persona', () => {
  const personaSelect = () => screen.findByRole('combobox', { name: 'Persona' });

  it('has no Persona field when the user has no active Persona', async () => {
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderOpener();

    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    await openDialog();
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Persona' })).toBeNull());

    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ personaId: null });
  });

  it('has no Persona field when the Personas fail to load', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    fake.on('personas.list', serverError);
    renderOpener();

    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    await openDialog();

    expect(screen.queryByRole('combobox', { name: 'Persona' })).toBeNull();
  });

  it('asks for the Personas before it opens, so the field is there when it does', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    renderOpener();

    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    await opener();
    // Lets the answer arrive before the dialog opens.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await openDialog();

    expect(screen.getByRole('combobox', { name: 'Persona' })).toBeDefined();
  });

  it('offers None, the default, and the active Personas by name', async () => {
    fake.seedPersona({ name: 'Platform engineer' });
    fake.seedPersona({ name: 'Backend engineer' });
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderOpener();
    await openDialog();

    const select = await personaSelect();

    expect(select.textContent).toContain('None');

    await userEvent.click(select);

    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'None',
      'Backend engineer',
      'Platform engineer',
    ]);
  });

  it('sends the chosen Persona, then opens again with None', async () => {
    const backend = fake.seedPersona({ name: 'Backend engineer' });

    renderOpener();
    await openDialog();
    await userEvent.click(await personaSelect());
    await userEvent.click(await screen.findByRole('option', { name: 'Backend engineer' }));
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() =>
      expect(sent()).toEqual([
        {
          company: 'Acme',
          jobTitle: 'Engineer',
          jobUrl: null,
          status: 'applied',
          personaId: backend.id,
        },
      ]),
    );
    await dialogGone();

    await openDialog();
    expect((await personaSelect()).textContent).toContain('None');
  });

  it('sends no Persona when None is left chosen', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    renderOpener();
    await openDialog();
    await personaSelect();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ personaId: null });
  });
});
