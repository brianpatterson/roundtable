import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, type ReactNode } from 'react';
import type { Application, ApplicationStatus } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { useDocumentsList } from './documents-list';
import { useSend } from './UnreviewedSuggestions';

// Sending from the application page (ADR-0124) through `useSend`, against the in-memory API: which
// sends ask first, what the confirm says, and where focus goes when it closes. The Next step and the
// status menu send through it; their own tests only check that they do.
const fake = setUpFakeApi();

/** A button per status, sending through `useSend`, and the opener focus returns to. */
function Sender({ id, status }: { readonly id: string; readonly status: ApplicationStatus }) {
  const opener = useRef<HTMLButtonElement>(null);
  const { send, dialog } = useSend({ id, status }, { returnFocusTo: opener });

  return (
    <>
      <button type="button" ref={opener}>
        Opener
      </button>
      {(['applied', 'interviewing', 'rejected', 'saved'] as const).map((to) => (
        <button key={to} type="button" onClick={() => void send(to)}>
          {`Send ${to}`}
        </button>
      ))}
      {dialog}
    </>
  );
}

/** `Sender` beside the page's own read of the Documents list, which says whether it has loaded. */
function SenderOnPage({ application }: { readonly application: Application }) {
  const documents = useDocumentsList(application);

  return (
    <>
      <p>{`List ${documents.state}`}</p>
      <Sender id={application.id} status={application.status} />
    </>
  );
}

const renderWithClient = (ui: ReactNode) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

const mount = (status: ApplicationStatus, id: string) => {
  renderWithClient(<Sender id={id} status={status} />);
};

/** A saved Application whose cover letter's Fork has `count` Suggestions waiting. */
const seedSaved = (count: number) => {
  const persona = fake.seedPersona({ name: 'Backend' });
  const version = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

  const application = fake.seedApplication({
    status: 'saved',
    appliedAt: null,
    personaId: persona.id,
  });

  fake.seedFork(application.id, 'cover-letter', version.id, 'Dear Acme,');

  for (let i = 0; i < count; i += 1) {
    fake.seedSuggestion(application.id, 'cover-letter', { passage: 'Dear' });
  }

  return application;
};

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

/** The statuses sent, oldest first. */
const sent = () => fake.received('applications.update').map((payload) => payload.status);

const listReads = () =>
  fake.calls().filter(({ endpoint }) => endpoint === 'applications.listDocuments').length;

describe('useSend', () => {
  it.each([
    ['applied', 1, '1 suggestion hasn’t been reviewed. Apply anyway?', 'Apply'],
    ['applied', 2, '2 suggestions haven’t been reviewed. Apply anyway?', 'Apply'],
    ['rejected', 1, '1 suggestion hasn’t been reviewed. Change status anyway?', 'Change status'],
  ])(
    'asks before leaving saved for %s while %i Suggestions wait, and Cancel sends nothing',
    async (status, count, question, confirm) => {
      mount('saved', seedSaved(count).id);
      await press(`Send ${status}`);

      let dialog = await screen.findByRole('alertdialog', { name: question });

      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(sent()).toEqual([]);
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Opener' })),
      );

      await press(`Send ${status}`);
      dialog = await screen.findByRole('alertdialog', { name: question });
      await userEvent.click(within(dialog).getByRole('button', { name: confirm }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(sent()).toEqual([status]);
    },
  );

  it('reads the count fresh, so a Suggestion made since the page read it is asked about', async () => {
    const application = seedSaved(0);

    renderWithClient(<SenderOnPage application={application} />);
    await screen.findByText('List ready');
    expect(listReads()).toBe(1);

    fake.seedSuggestion(application.id, 'cover-letter', { passage: 'Dear' });
    await press('Send applied');

    expect(
      await screen.findByRole('alertdialog', {
        name: '1 suggestion hasn’t been reviewed. Apply anyway?',
      }),
    ).toBeDefined();
    expect(listReads()).toBe(2);
  });

  it.each(['applied', 'rejected'])(
    'leaves saved for %s at once when no Suggestions wait',
    async (status) => {
      mount('saved', seedSaved(0).id);
      await press(`Send ${status}`);

      await waitFor(() => expect(sent()).toEqual([status]));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(listReads()).toBe(1);
    },
  );

  it('sends at once without reading the count once the Application is sent', async () => {
    const application = seedSaved(2);

    fake.changeApplication(application.id, {
      status: 'applied',
      appliedAt: new Date('2026-12-01T12:00:00Z'),
    });
    mount('applied', application.id);
    await press('Send interviewing');

    await waitFor(() => expect(sent()).toEqual(['interviewing']));
    expect(listReads()).toBe(0);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('sends nothing for the status the Application has', async () => {
    mount('saved', seedSaved(1).id);
    await press('Send saved');

    // Lets a read or a request that would follow the click show up.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent()).toEqual([]);
    expect(listReads()).toBe(0);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each([
    ['applied', 'Suggestions may be waiting for review. Apply anyway?'],
    ['rejected', 'Suggestions may be waiting for review. Change status anyway?'],
  ])('says Suggestions may wait for %s when they can’t be read', async (status, question) => {
    const application = seedSaved(0);

    fake.on('applications.listDocuments', serverError);
    mount('saved', application.id);
    await press(`Send ${status}`);

    expect(await screen.findByRole('alertdialog', { name: question })).toBeDefined();
    expect(sent()).toEqual([]);
  });

  it('keeps the confirm open with why sending failed', async () => {
    mount('saved', seedSaved(1).id);
    fake.on('applications.update', serverError);
    await press('Send applied');

    const dialog = await screen.findByRole('alertdialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('alertdialog')).toBe(dialog);
  });
});
