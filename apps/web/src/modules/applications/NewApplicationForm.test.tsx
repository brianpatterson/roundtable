import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '../../shared/api';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { NewApplicationForm } from './NewApplicationForm';
import { applicationsQueryKey } from './queries';

// The form calls the real typed client, answered by the in-memory API.
const fake = setUpFakeApi();

/** The applications the form sent, as the contract decoded them. */
const sent = () => fake.received('applications.create');

const renderForm = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NewApplicationForm />
    </QueryClientProvider>,
  );

const fillIn = async () => {
  await userEvent.type(screen.getByLabelText('Company'), 'Acme');
  await userEvent.type(screen.getByLabelText('Job title'), 'Engineer');
};

describe('NewApplicationForm', () => {
  it('adds an application as applied, then clears the fields', async () => {
    renderForm();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() =>
      expect(sent()).toEqual([
        { company: 'Acme', jobTitle: 'Engineer', jobUrl: null, status: 'applied', personaId: null },
      ]),
    );
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Company').value).toBe(''));
    expect(screen.getByLabelText<HTMLInputElement>('Job title').value).toBe('');
  });

  it('sends the job description link, then clears it', async () => {
    renderForm();
    await fillIn();
    await userEvent.type(screen.getByLabelText(/Job description link/), 'https://acme.test/job');
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ jobUrl: 'https://acme.test/job' });
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>(/Job description link/).value).toBe(''),
    );
  });

  it('submits without the browser sending the form itself, which would reload the page', async () => {
    const submits: boolean[] = [];
    const onSubmit = (e: Event) => submits.push(e.defaultPrevented);

    document.addEventListener('submit', onSubmit);

    try {
      renderForm();
      await fillIn();
      await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));
      await waitFor(() => expect(sent()).toHaveLength(1));
    } finally {
      document.removeEventListener('submit', onSubmit);
    }

    expect(submits).toEqual([true]);
  });

  it('refreshes the applications list after adding, and not the Personas', async () => {
    const client = new QueryClient();

    // What the list beside the form shows: the applications the API has.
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

    render(
      <QueryClientProvider client={client}>
        <NewApplicationForm />
        <Companies />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    expect(
      await within(screen.getByRole('list', { name: 'Applications' })).findByText('Acme'),
    ).toBeTruthy();
    expect(fake.received('personas.list')).toHaveLength(1);
  });

  it('saves an application for later without sending it', async () => {
    renderForm();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Save for later' }));

    await waitFor(() =>
      expect(sent()).toEqual([
        { company: 'Acme', jobTitle: 'Engineer', jobUrl: null, status: 'saved', personaId: null },
      ]),
    );
  });

  it('adds as applied when Enter is pressed, even after a save for later', async () => {
    renderForm();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    await fillIn();
    await userEvent.type(screen.getByLabelText('Job title'), '{Enter}');

    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ status: 'applied' });
  });
});

describe('NewApplicationForm: Persona', () => {
  const personaSelect = () => screen.findByRole('combobox', { name: 'Persona' });

  it('has no Persona field when the user has no active Persona', async () => {
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderForm();

    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    // Let the answer render before checking it added nothing.
    await screen.findByLabelText('Company');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Persona' })).toBeNull());

    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ personaId: null });
  });

  it('has no Persona field when the Personas fail to load', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    fake.on('personas.list', serverError);
    renderForm();

    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(1));
    await screen.findByLabelText('Company');

    expect(screen.queryByRole('combobox', { name: 'Persona' })).toBeNull();
  });

  it('offers None, the default, and the active Personas by name', async () => {
    fake.seedPersona({ name: 'Platform engineer' });
    fake.seedPersona({ name: 'Backend engineer' });
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderForm();

    const select = await personaSelect();

    expect(select.textContent).toContain('None');

    await userEvent.click(select);

    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'None',
      'Backend engineer',
      'Platform engineer',
    ]);
  });

  it('sends the chosen Persona, then goes back to None', async () => {
    const backend = fake.seedPersona({ name: 'Backend engineer' });

    renderForm();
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
    await waitFor(async () => expect((await personaSelect()).textContent).toContain('None'));
  });

  it('sends no Persona when None is left chosen', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    renderForm();
    await personaSelect();
    await fillIn();
    await userEvent.click(screen.getByRole('button', { name: 'Add as applied' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ personaId: null });
  });
});
