import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { PersonaPage } from '../personas';
import { ApplicationDocuments } from './ApplicationDocuments';
import { ApplicationPage } from './ApplicationPage';
import { ApplicationsTable } from './ApplicationsTable';
import { ForkPage } from './ForkPage';
import { applicationQueryKey } from './queries';

// The page calls the real typed client, answered by the in-memory API. Its Rounds have their
// own tests (Rounds.test.tsx).
const fake = setUpFakeApi();

const ACME_ID = '00000000-0000-4000-8000-000000000001';
const MISSING_ID = '00000000-0000-4000-8000-000000000009';

const APPLIED_AT = '2026-10-30T12:00:00.000Z';

beforeEach(() => {
  fake.seedApplication({
    id: ACME_ID,
    status: 'interviewing',
    appliedAt: new Date(APPLIED_AT),
    jobUrl: 'https://jobs.example.com/acme/1',
  });
});

/** The endpoints the page called, in order. */
const called = () => fake.calls().map((call) => call.endpoint);

/** A request the fake holds until `release` is called. */
const hold = () => {
  let release = () => {};

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { held, release };
};

const renderPage = (
  applicationId: string,
  page: ReactNode = <ApplicationPage applicationId={applicationId} />,
  // A cache that already holds something, for a page opened after other pages used it.
  given?: QueryClient,
) => {
  // The shell's cache shows an opted-in mutation's errors in a snackbar; this does the same.
  const appSnackbars = createSnackbars();

  const queryClient =
    given ??
    new QueryClient({
      mutationCache: new MutationCache({
        onError: (error, _variables, _context, mutation) => {
          if (mutation.meta?.errorSnackbar) appSnackbars.show(error.message);
        },
      }),
      defaultOptions: { queries: { retry: false } },
    });

  const router = createTestRouter(page, '/elsewhere');

  render(
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return router;
};

/** The page's fields, as label → value. */
const fields = () => {
  const labels = screen.getAllByRole('term').map((term) => term.textContent);
  const values = screen.getAllByRole('definition').map((value) => value.textContent);

  return Object.fromEntries(labels.map((label, i) => [label, values[i]]));
};

const expectNotFound = async () => {
  expect(await screen.findByRole('heading', { name: 'Application not found' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Back to my applications' }).getAttribute('href')).toBe(
    '/applications',
  );
  expect(screen.queryByText('Acme')).toBeNull();
};

describe('ApplicationPage', () => {
  it('shows the application’s company, job title, job link, status and applied date', async () => {
    renderPage(ACME_ID);

    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    await screen.findByRole('link', { name: 'Add a persona' });
    expect(fields()).toEqual({
      'Job title': 'Engineer',
      'Job link': 'https://jobs.example.com/acme/1',
      Status: 'Interviewing',
      Applied: new Date(APPLIED_AT).toLocaleDateString(),
      Persona: 'None. Add a persona',
    });

    const jobLink = screen.getByRole('link', { name: 'https://jobs.example.com/acme/1' });

    expect(jobLink.getAttribute('href')).toBe('https://jobs.example.com/acme/1');
    // A page outside the app opens in its own tab, without access to this one.
    expect(jobLink.getAttribute('target')).toBe('_blank');
    expect(jobLink.getAttribute('rel')).toBe('noreferrer');
  });

  it('shows a saved application as Not sent, with no job link when it has none', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, jobUrl: null });
    renderPage(ACME_ID);

    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    await screen.findByRole('link', { name: 'Add a persona' });
    expect(fields()).toEqual({
      'Job title': 'Engineer',
      Status: 'Saved',
      Applied: 'Not sent',
      Persona: 'None. Add a persona',
    });
  });

  it('links back to the applications', async () => {
    const router = renderPage(ACME_ID);

    await screen.findByRole('heading', { name: 'Acme' });
    await userEvent.click(screen.getByRole('link', { name: 'Back to my applications' }));

    expect(router.state.location.pathname).toBe('/applications');
  });

  it('says the application is not found when the server has none with that id', async () => {
    renderPage(MISSING_ID);

    await expectNotFound();
    // An answer, not a failure: no error, and asked only once.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(called()).toEqual(['applications.get']);
    expect(fake.received('applications.get')).toEqual([{ id: MISSING_ID }]);
  });

  it('says a malformed id is not found, without asking the server', async () => {
    renderPage('not-an-id');

    await expectNotFound();
    expect(called()).toEqual([]);
  });

  it('shows any other failure as an error, with the way back', async () => {
    // A 500 has nothing to do with the application.
    fake.on('applications.get', serverError);
    fake.on('applications.listRounds', serverError);
    renderPage(ACME_ID);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.queryByRole('heading', { name: 'Application not found' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to my applications' })).toBeDefined();
  });

  it('focuses its heading once the Application has loaded', async () => {
    renderPage(ACME_ID);

    const heading = await screen.findByRole('heading', { name: 'Acme' });

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('leaves focus on the status control when a status change refetches the Application', async () => {
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ApplicationsTable />
      </>,
    );

    const heading = await screen.findByRole('heading', { name: 'Acme' });

    await waitFor(() => expect(document.activeElement).toBe(heading));

    const status = await screen.findByRole('combobox', { name: 'Status for Acme' });

    await userEvent.click(status);
    await userEvent.click(await screen.findByRole('option', { name: 'Offer' }));

    await waitFor(() => expect(fields().Status).toBe('Offer'));
    expect(called().filter((endpoint) => endpoint === 'applications.get')).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(status));
  });

  it('shows loading until the server answers', async () => {
    renderPage(ACME_ID);

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    // The Persona row waits for the Personas, which come separately.
    expect(await screen.findByRole('link', { name: 'Add a persona' })).toBeDefined();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('reads Loading… under an Application heading and the way back while the Application is on its way', async () => {
    const { held, release } = hold();

    fake.on('applications.get', async () => {
      await held;

      return undefined;
    });
    renderPage(ACME_ID);

    expect((await screen.findByText('Loading…')).tagName).toBe('P');
    expect(screen.getByRole('region', { name: 'Application' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Application' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my applications' })).toBeDefined();

    release();
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Acme' })).toBeDefined();
  });

  it('heads a failure Application, so its region is named', async () => {
    fake.on('applications.get', serverError);
    renderPage(ACME_ID);

    await screen.findByRole('alert');
    expect(screen.getByRole('region', { name: 'Application' })).toBeDefined();
  });

  it('names its not-found region by its heading', async () => {
    renderPage(MISSING_ID);

    expect(await screen.findByRole('region', { name: 'Application not found' })).toBeDefined();
  });

  it('keeps its heading out of the Tab order: Tab from the top reaches the way back first', async () => {
    renderPage(ACME_ID);

    const heading = await screen.findByRole('heading', { name: 'Acme' });

    await waitFor(() => expect(document.activeElement).toBe(heading));
    heading.blur();
    await userEvent.tab();

    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Back to my applications' }),
    );
  });

  it('doesn’t take focus again when the Application comes back after going missing', async () => {
    let missing = false;

    fake.on('applications.get', () =>
      missing ? Response.json({ _tag: 'ApplicationNotFound' }, { status: 404 }) : undefined,
    );
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ApplicationsTable />
      </>,
    );

    const heading = await screen.findByRole('heading', { name: 'Acme' });

    await waitFor(() => expect(document.activeElement).toBe(heading));

    const status = await screen.findByRole('combobox', { name: 'Status for Acme' });

    const changeStatus = async (name: string) => {
      await userEvent.click(status);
      await userEvent.click(await screen.findByRole('option', { name }));
    };

    // Deleted in another tab: the refresh after a status change finds none.
    missing = true;
    await changeStatus('Offer');
    expect(await screen.findByRole('heading', { name: 'Application not found' })).toBeDefined();

    // Back again: the user is still at the status control, and stays there.
    missing = false;
    await changeStatus('Applied');
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    await waitFor(() => expect(fields().Status).toBe('Applied'));
    expect(document.activeElement).toBe(status);
  });

  it('shows the Application once it loads, when a failed refresh left an error behind', async () => {
    const acme = fake.application(ACME_ID);

    if (!acme) throw new Error('Acme is missing');

    // Another page had it, then failed to refresh it: the cache holds the Application and an error.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    queryClient.setQueryData(applicationQueryKey(ACME_ID), acme);
    await queryClient.prefetchQuery({
      queryKey: applicationQueryKey(ACME_ID),
      queryFn: () => Promise.reject(new Error('The server is down')),
    });
    renderPage(ACME_ID, undefined, queryClient);

    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ApplicationPage: sent documents', () => {
  const sentSection = () => screen.findByRole('region', { name: 'Sent documents' });

  /** The section's lines, as the user reads them. */
  const sentLines = async () =>
    within(await sentSection())
      .queryAllByRole('listitem')
      .map((item) => item.textContent);

  const seedSent = () => {
    const persona = fake.seedPersona({ name: 'Backend focus' });

    fake.seedVersion(persona.id, 'resume', 'First');
    fake.seedVersion(persona.id, 'resume', 'Second');
    const resume = fake.seedVersion(persona.id, 'resume', '# Ada', { label: 'Final' });
    const coverLetter = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

    return { persona, resume, coverLetter };
  };

  it('lists the resume and cover letter it was sent with, each linking to its Version', async () => {
    const { persona, resume, coverLetter } = seedSent();

    fake.changeApplication(ACME_ID, {
      personaId: persona.id,
      sentResumeId: resume.id,
      sentCoverLetterId: coverLetter.id,
    });
    const router = renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await sentLines()).toEqual([
        'Resume v3 – Final · Backend focus',
        'Cover letter v1 · Backend focus',
      ]),
    );

    const link = within(await sentSection()).getByRole('link', {
      name: 'Resume v3 – Final · Backend focus',
    });

    expect(link.getAttribute('href')).toBe(`/versions/${resume.id}`);
    await userEvent.click(link);
    expect(router.state.location.pathname).toBe(`/versions/${resume.id}`);
  });

  it('lists only the cover letter when the resume was empty when sent', async () => {
    const { persona, coverLetter } = seedSent();

    fake.changeApplication(ACME_ID, {
      personaId: persona.id,
      sentResumeId: null,
      sentCoverLetterId: coverLetter.id,
    });
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await sentLines()).toEqual(['Cover letter v1 · Backend focus']),
    );
  });

  it('lists only the resume when the cover letter was empty when sent', async () => {
    const { persona, resume } = seedSent();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await sentLines()).toEqual(['Resume v3 – Final · Backend focus']),
    );
  });

  it('says no documents were recorded when it was sent with neither', async () => {
    renderPage(ACME_ID);

    const section = await sentSection();

    await waitFor(() =>
      expect(section.textContent).toContain('No documents were recorded when this was sent.'),
    );
    expect(within(section).queryAllByRole('listitem')).toEqual([]);
    // Everything it shows comes from the Application's Documents (ADR-0092).
    expect(called()).toContain('applications.listDocuments');
    expect(called()).not.toContain('versions.get');
  });

  it('links the Fork it was sent with to the Fork’s page, by the Fork’s name', async () => {
    const { persona, resume, coverLetter } = seedSent();

    const fork = fake.seedFork(ACME_ID, 'resume', resume.id, '# Ada, for Acme', {
      sentAt: new Date(APPLIED_AT),
    });

    fake.changeApplication(ACME_ID, {
      personaId: persona.id,
      sentResumeId: fork.id,
      sentCoverLetterId: coverLetter.id,
    });
    const router = renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await sentLines()).toEqual([
        'Resume, tailored from v3',
        'Cover letter v1 · Backend focus',
      ]),
    );

    const link = within(await sentSection()).getByRole('link', {
      name: 'Resume, tailored from v3',
    });

    expect(link.getAttribute('href')).toBe(`/applications/${ACME_ID}/documents/resume`);
    // A sent Fork can't be discarded or tailored again.
    expect(within(await sentSection()).queryByRole('button')).toBeNull();
    await userEvent.click(link);
    expect(router.state.location.pathname).toBe(`/applications/${ACME_ID}/documents/resume`);
  });

  it('says the documents couldn’t be loaded, and the rest of the page works', async () => {
    fake.on('applications.listDocuments', serverError);
    renderPage(ACME_ID);

    const section = await sentSection();

    expect((await within(section).findByRole('alert')).textContent).toBe(
      "Couldn't load this application's documents. Something went wrong. Please try again.",
    );
    expect(screen.getByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Rounds' })).toBeDefined();
    expect(await screen.findByRole('link', { name: 'Add a persona' })).toBeDefined();
  });

  it('reads Loading… until the Personas come, so a link’s name never changes', async () => {
    const { persona, resume } = seedSent();
    const { held, release } = hold();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    fake.on('personas.list', async () => {
      await held;

      return undefined;
    });
    renderPage(ACME_ID);

    await waitFor(() => expect(called()).toContain('applications.listDocuments'));
    // Lets the list's answer arrive.
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The Version has come, but not its Persona: no link named without it yet.
    expect(await sentLines()).toEqual(['Loading…']);
    expect(within(await sentSection()).queryByRole('link')).toBeNull();

    release();
    await waitFor(async () =>
      expect(await sentLines()).toEqual(['Resume v3 – Final · Backend focus']),
    );
  });

  it('still links to a Version by its own name when the Personas fail to load', async () => {
    const { persona, resume } = seedSent();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    fake.on('personas.list', serverError);
    renderPage(ACME_ID);

    const link = await within(await sentSection()).findByRole('link', {
      name: 'Resume v3 – Final',
    });

    expect(link.getAttribute('href')).toBe(`/versions/${resume.id}`);
  });

  it('shows the newly recorded Versions once it’s moved back to saved and sent again', async () => {
    const { persona, resume } = seedSent();
    const resent = fake.seedVersion(persona.id, 'resume', 'Fourth');

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    // The API records the Versions when the Application leaves `saved`; the fake infers nothing.
    fake.on('applications.update', async (request) => {
      const body = await request.clone().text();

      if (body.includes('"status":"applied"'))
        fake.changeApplication(ACME_ID, { sentResumeId: resent.id });

      return undefined;
    });
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ApplicationsTable />
      </>,
    );
    await waitFor(async () =>
      expect(await sentLines()).toEqual(['Resume v3 – Final · Backend focus']),
    );

    const changeStatus = async (status: string) => {
      await userEvent.click(await screen.findByRole('combobox', { name: 'Status for Acme' }));
      await userEvent.click(await screen.findByRole('option', { name: status }));
    };

    await changeStatus('Saved');
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Sent documents' })).toBeNull(),
    );
    expect(await screen.findByRole('region', { name: 'Will send' })).toBeDefined();

    await changeStatus('Applied');
    await waitFor(async () => expect(await sentLines()).toEqual(['Resume v4 · Backend focus']));
  });

  it('reads Loading… while the list catches up with a new status, rather than a wrong answer', async () => {
    const persona = fake.seedPersona({ name: 'Backend focus' });
    const resume = fake.seedVersion(persona.id, 'resume', '# Ada');

    fake.seedDocument(persona.id, 'resume', '# Ada, again');
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, personaId: persona.id });

    const { held, release } = hold();
    let holding = false;

    fake.on('applications.update', async () => {
      fake.changeApplication(ACME_ID, { sentResumeId: resume.id });
      holding = true;

      return undefined;
    });
    // The Application answers with its new status before the list does.
    fake.on('applications.listDocuments', async () => {
      if (holding) await held;

      return undefined;
    });
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ApplicationsTable />
      </>,
    );
    await screen.findByRole('button', { name: 'Tailor resume' });

    await userEvent.click(await screen.findByRole('combobox', { name: 'Status for Acme' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Applied' }));

    const section = await sentSection();

    // The list still holds the draft it would have sent: it says nothing about what was sent.
    expect(section.textContent).toContain('Loading…');
    expect(section.textContent).not.toContain('No documents were recorded');
    expect(within(section).queryByRole('button')).toBeNull();

    release();
    await waitFor(async () => expect(await sentLines()).toEqual(['Resume v1 · Backend focus']));
  });

  it('reads Loading… while the list catches up with a move back to saved, rather than a wrong answer', async () => {
    const { persona, resume } = seedSent();

    fake.seedDocument(persona.id, 'resume', '# Ada, again');
    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });

    const { held, release } = hold();
    let holding = false;

    fake.on('applications.update', async () => {
      holding = true;

      return undefined;
    });
    fake.on('applications.listDocuments', async () => {
      if (holding) await held;

      return undefined;
    });
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ApplicationsTable />
      </>,
    );
    await waitFor(async () =>
      expect(await sentLines()).toEqual(['Resume v3 – Final · Backend focus']),
    );

    await userEvent.click(await screen.findByRole('combobox', { name: 'Status for Acme' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Saved' }));

    const section = await screen.findByRole('region', { name: 'Will send' });

    // The list still holds the Version it was sent with: it says nothing about what it will send.
    expect(section.textContent).toContain('Loading…');
    expect(within(section).queryAllByRole('listitem')).toEqual([]);

    release();
    await waitFor(() =>
      expect(within(section).getAllByRole('listitem')[0]?.textContent).toBe(
        "Resume: Backend focus's current draft, sent as v4Tailor",
      ),
    );
  });

  it('names each sent Version by its own Persona, among several', async () => {
    // First in the list of Personas, but not the one the Version is of.
    fake.seedPersona({ name: 'Alpha' });
    const { persona, resume } = seedSent();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await sentLines()).toEqual(['Resume v3 – Final · Backend focus']),
    );
  });
});

describe('ApplicationPage: will send', () => {
  const willSend = () => screen.findByRole('region', { name: 'Will send' });

  /** The section's lines, as the user reads them. */
  const lines = async () =>
    within(await willSend())
      .queryAllByRole('listitem')
      .map((item) => item.textContent);

  /** A saved Acme made as Backend, whose resume has two Versions and a draft past them. */
  const seedSaved = () => {
    const persona = fake.seedPersona({ name: 'Backend' });

    fake.seedVersion(persona.id, 'resume', 'First');
    const v2 = fake.seedVersion(persona.id, 'resume', 'Second');

    fake.seedDocument(persona.id, 'resume', 'Third');
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, personaId: persona.id });

    return { persona, v2 };
  };

  it('says the Persona’s draft goes out as the next Version, and nothing for an unwritten one', async () => {
    const { persona } = seedSaved();
    const router = renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await lines()).toEqual([
        "Resume: Backend's current draft, sent as v3Tailor",
        'No cover letter written. Write the cover letter',
      ]),
    );

    const section = await willSend();

    expect(
      within(section).getByRole('link', { name: "Backend's current draft" }).getAttribute('href'),
    ).toBe(`/personas/${persona.id}/documents/resume`);
    expect(screen.queryByRole('region', { name: 'Sent documents' })).toBeNull();

    await userEvent.click(within(section).getByRole('link', { name: 'Write the cover letter' }));
    expect(router.state.location.pathname).toBe(`/personas/${persona.id}/documents/cover-letter`);
  });

  it('says the latest Version goes out unchanged when the draft is its text', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'resume', 'Second');
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe(
        "Resume: Backend's current draft, sent as v2, unchangedTailor",
      ),
    );
  });

  it('shows a Persona’s name as written, even when it looks like markup', async () => {
    const persona = fake.seedPersona({ name: 'A <i>b</i> <draft>c</draft>' });

    fake.seedDocument(persona.id, 'resume', 'Draft');
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, personaId: persona.id });
    renderPage(ACME_ID);

    const link = await within(await willSend()).findByRole('link', {
      name: "A <i>b</i> <draft>c</draft>'s current draft",
    });

    expect(link.getAttribute('href')).toBe(`/personas/${persona.id}/documents/resume`);
  });

  it('asks for a Persona when the Application has none', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null });
    renderPage(ACME_ID);

    const section = await willSend();

    await waitFor(() => expect(section.textContent).toContain('Pick a Persona to send documents.'));
    expect(within(section).queryAllByRole('listitem')).toEqual([]);
  });

  it('tailors the draft into a Fork and opens its page', async () => {
    seedSaved();
    const router = renderPage(ACME_ID);

    await userEvent.click(
      await within(await willSend()).findByRole('button', { name: 'Tailor resume' }),
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/applications/${ACME_ID}/documents/resume`),
    );
    expect(fake.received('applications.tailorFork')).toEqual([{ id: ACME_ID, kind: 'resume' }]);
    expect(fake.fork(ACME_ID, 'resume')?.text).toBe('Third');
    // Refreshed, so it never shows the draft it no longer sends.
    await waitFor(async () =>
      expect(await lines()).toEqual([
        'Resume, tailored from v3Discard',
        'No cover letter written. Write the cover letter',
      ]),
    );
    // Only what it sends is asked again: not the Application or its Rounds.
    expect(called().filter((endpoint) => endpoint === 'applications.get')).toHaveLength(1);
    expect(called().filter((endpoint) => endpoint === 'applications.listRounds')).toHaveLength(1);
  });

  it('opens the new Fork’s page from what Tailor answered, without asking for it again', async () => {
    seedSaved();
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ForkPage applicationId={ACME_ID} kind="resume" />
      </>,
    );
    // The Fork's page, open before there's a Fork, asked once and found none.
    await waitFor(() => expect(fake.received('applications.getFork')).toHaveLength(1));

    await userEvent.click(
      await within(await willSend()).findByRole('button', { name: 'Tailor resume' }),
    );

    expect(await screen.findByRole('textbox', { name: 'Tailored resume' })).toHaveProperty(
      'value',
      'Third',
    );
    expect(fake.received('applications.getFork')).toHaveLength(1);
  });

  it('keeps its lines while the list is asked again after tailoring fails', async () => {
    seedSaved();

    const { held, release } = hold();
    let holding = false;

    fake.on('applications.tailorFork', () => {
      holding = true;

      return Response.json({ _tag: 'DocumentEmpty' }, { status: 409 });
    });
    fake.on('applications.listDocuments', async () => {
      if (holding) await held;

      return undefined;
    });
    renderPage(ACME_ID);

    const section = await willSend();

    await userEvent.click(await within(section).findByRole('button', { name: 'Tailor resume' }));
    // The failure asks for the list again; what it still holds fits a saved Application.
    await waitFor(() =>
      expect(called().filter((endpoint) => endpoint === 'applications.listDocuments')).toHaveLength(
        2,
      ),
    );
    expect(section.textContent).not.toContain('Loading…');
    expect(await lines()).toEqual([
      "Resume: Backend's current draft, sent as v3Tailor",
      'No cover letter written. Write the cover letter',
    ]);

    release();
    expect((await within(section).findByRole('alert')).textContent).toBe(
      "There's nothing to save yet: this document is empty.",
    );
  });

  it('reads Loading… on a draft’s line until the Personas come, so its link’s name never changes', async () => {
    seedSaved();

    const { held, release } = hold();

    fake.on('personas.list', async () => {
      await held;

      return undefined;
    });
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await lines()).toEqual([
        'Loading…',
        'No cover letter written. Write the cover letter',
      ]),
    );
    expect(within(await willSend()).queryByRole('link', { name: /current draft/ })).toBeNull();

    release();
    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Tailor"),
    );
  });

  it('still links to the draft when the Personas fail to load, naming no Persona', async () => {
    const { persona } = seedSaved();

    fake.on('personas.list', serverError);
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: the Persona's current draft, sent as v3Tailor"),
    );
    expect(
      within(await willSend())
        .getByRole('link', { name: "the Persona's current draft" })
        .getAttribute('href'),
    ).toBe(`/personas/${persona.id}/documents/resume`);
  });

  it('shows nothing for a Version in the list, which only a sent Application has', async () => {
    const { persona, v2 } = seedSaved();

    // The API still has it sent with v2; the caller already has it saved again.
    fake.changeApplication(ACME_ID, { status: 'applied', sentResumeId: v2.id });

    const acme = fake.application(ACME_ID);

    if (!acme) throw new Error('Acme is missing');

    renderPage(
      ACME_ID,
      <ApplicationDocuments application={{ ...acme, status: 'saved', personaId: persona.id }} />,
    );

    await waitFor(async () =>
      expect(await lines()).toEqual(['', 'No cover letter written. Write the cover letter']),
    );
  });

  it('shows why tailoring failed on that line, and the rest of the section still works', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');
    fake.on('applications.tailorFork', () =>
      Response.json({ _tag: 'DocumentEmpty' }, { status: 409 }),
    );
    renderPage(ACME_ID);

    const section = await willSend();

    await userEvent.click(await within(section).findByRole('button', { name: 'Tailor resume' }));

    const line = (name: RegExp) =>
      within(section)
        .getAllByRole('listitem')
        .find((item) => name.test(item.textContent));

    const resume = line(/^Resume/);
    const coverLetter = line(/^Cover letter/);

    if (!resume || !coverLetter) throw new Error('A line is missing');

    expect((await within(resume).findByRole('alert')).textContent).toBe(
      "There's nothing to save yet: this document is empty.",
    );
    expect(within(coverLetter).queryByRole('alert')).toBeNull();
    expect(within(coverLetter).getByRole('button', { name: 'Tailor cover letter' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('shows ApplicationSent’s message when the Application was sent elsewhere', async () => {
    seedSaved();
    fake.on('applications.tailorFork', () =>
      Response.json({ _tag: 'ApplicationSent' }, { status: 409 }),
    );
    renderPage(ACME_ID);

    await userEvent.click(
      await within(await willSend()).findByRole('button', { name: 'Tailor resume' }),
    );

    expect((await within(await willSend()).findByRole('alert')).textContent).toBe(
      'This application was sent, so its tailored documents can no longer change.',
    );
  });

  it('links a Fork to its page and discards it behind the Fork page’s confirm', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);

    await waitFor(async () => expect((await lines())[0]).toBe('Resume, tailored from v2Discard'));

    const section = await willSend();

    expect(
      within(section).getByRole('link', { name: 'Resume, tailored from v2' }).getAttribute('href'),
    ).toBe(`/applications/${ACME_ID}/documents/resume`);

    await userEvent.click(within(section).getByRole('button', { name: 'Discard tailored resume' }));

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard the tailored resume?',
    });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));

    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Tailor"),
    );
    expect(fake.fork(ACME_ID, 'resume')).toBeUndefined();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('closes the confirm once the Fork is discarded, before the list is asked again', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');

    const { held, release } = hold();
    let holding = false;

    fake.on('applications.discardFork', async () => {
      holding = true;

      return undefined;
    });
    fake.on('applications.listDocuments', async () => {
      if (holding) await held;

      return undefined;
    });
    renderPage(ACME_ID);

    await userEvent.click(
      await within(await willSend()).findByRole('button', { name: 'Discard tailored resume' }),
    );
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // The list hasn't answered yet, so the line still shows the Fork.
    expect((await lines())[0]).toBe('Resume, tailored from v2Discard');

    release();
    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Tailor"),
    );
  });

  it('keeps the Fork when the confirm is cancelled', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);

    await userEvent.click(
      await within(await willSend()).findByRole('button', { name: 'Discard tailored resume' }),
    );
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );

    expect(fake.received('applications.discardFork')).toEqual([]);
    expect((await lines())[0]).toBe('Resume, tailored from v2Discard');
  });

  it('refreshes what it will send once the Persona changes', async () => {
    seedSaved();
    const other = fake.seedPersona({ name: 'Frontend' });

    fake.seedDocument(other.id, 'cover-letter', 'Dear Acme,');
    renderPage(ACME_ID);
    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Tailor"),
    );

    await userEvent.click(await screen.findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Frontend' }));

    await waitFor(async () =>
      expect(await lines()).toEqual([
        'No resume written. Write the resume',
        "Cover letter: Frontend's current draft, sent as v1Tailor",
      ]),
    );
  });

  it('shows why the Persona can’t change while it has tailored documents, on the Persona row', async () => {
    const { persona, v2 } = seedSaved();

    fake.seedPersona({ name: 'Frontend' });
    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);
    await waitFor(async () =>
      expect((await screen.findByRole('combobox', { name: 'Persona' })).textContent).toContain(
        'Backend',
      ),
    );

    await userEvent.click(await screen.findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Frontend' }));

    await waitFor(() =>
      expect(fields().Persona).toContain(
        'This application has tailored documents. Discard them to change its persona.',
      ),
    );
    expect(fake.application(ACME_ID)?.personaId).toBe(persona.id);
  });
});

describe('ApplicationPage: Persona', () => {
  const personaSelect = () => screen.findByRole('combobox', { name: 'Persona' });

  /** The Persona picker's options, by name. */
  const personaOptions = async () => {
    await userEvent.click(await personaSelect());

    const names = (await screen.findAllByRole('option')).map((option) => option.textContent);

    await userEvent.keyboard('{Escape}');

    return names;
  };

  const pickPersona = async (name: string) => {
    await userEvent.click(await personaSelect());
    await userEvent.click(await screen.findByRole('option', { name }));
  };

  /** The polite snackbar's text: a confirmation, not an error. */
  const confirmation = async () =>
    (await screen.findByRole('dialog', { hidden: true })).textContent;

  const personaOf = () => fake.application(ACME_ID)?.personaId;

  it('offers None and the active Personas by name, without archived ones', async () => {
    fake.seedPersona({ name: 'Platform engineer' });
    fake.seedPersona({ name: 'Backend engineer' });
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderPage(ACME_ID);

    expect((await personaSelect()).textContent).toContain('None');
    expect(await personaOptions()).toEqual(['None', 'Backend engineer', 'Platform engineer']);
  });

  it('offers the Application’s own Persona if it’s archived, labeled so', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    const designer = fake.seedPersona({ name: 'Designer', archivedAt: new Date() });

    fake.changeApplication(ACME_ID, { personaId: designer.id });
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await personaSelect()).textContent).toContain('Designer (archived)'),
    );
    expect(await personaOptions()).toEqual(['None', 'Backend engineer', 'Designer (archived)']);
  });

  it('saves the Persona the user picks and confirms it', async () => {
    const backend = fake.seedPersona({ name: 'Backend engineer' });

    renderPage(ACME_ID);
    await pickPersona('Backend engineer');

    await waitFor(() => expect(personaOf()).toBe(backend.id));
    expect(fake.received('applications.update')).toEqual([{ personaId: backend.id }]);
    expect(await confirmation()).toContain('Persona set to Backend engineer.');
    expect((await personaSelect()).textContent).toContain('Backend engineer');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('clears the Persona when the user picks None', async () => {
    const backend = fake.seedPersona({ name: 'Backend engineer' });

    fake.changeApplication(ACME_ID, { personaId: backend.id });
    renderPage(ACME_ID);
    await waitFor(async () =>
      expect((await personaSelect()).textContent).toContain('Backend engineer'),
    );
    await pickPersona('None');

    await waitFor(() => expect(personaOf()).toBeNull());
    expect(fake.received('applications.update')).toEqual([{ personaId: null }]);
    expect(await confirmation()).toContain('Persona cleared.');
  });

  it('reads None with a link to the Personas when the user has none', async () => {
    const router = renderPage(ACME_ID);

    await userEvent.click(await screen.findByRole('link', { name: 'Add a persona' }));

    expect(screen.queryByRole('combobox', { name: 'Persona' })).toBeNull();
    expect(router.state.location.pathname).toBe('/personas');
  });

  it('keeps the picker when every Persona is archived', async () => {
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderPage(ACME_ID);

    expect(await personaOptions()).toEqual(['None']);
    expect(screen.queryByRole('link', { name: 'Add a persona' })).toBeNull();
  });

  it('reads Loading… in the Persona row until the Personas come', async () => {
    const { held, release } = hold();

    fake.on('personas.list', async () => {
      await held;

      return undefined;
    });
    renderPage(ACME_ID);

    await screen.findByRole('heading', { name: 'Acme' });
    expect(fields().Persona).toBe('Loading…');

    release();
    expect(await screen.findByRole('link', { name: 'Add a persona' })).toBeDefined();
  });

  it('keeps the picker when the Application has a Persona the list doesn’t have yet', async () => {
    // Made in another tab after this one asked for the Personas.
    fake.changeApplication(ACME_ID, { personaId: '00000000-0000-4000-8000-0000000000b1' });
    renderPage(ACME_ID);

    expect(await personaSelect()).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Add a persona' })).toBeNull();
  });

  it('refreshes the list’s Last updated, but not the Rounds, once a Persona is saved', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    fake.changeApplication(ACME_ID, { updatedAt: new Date('2020-01-01T12:00:00.000Z') });
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ApplicationsTable />
      </>,
    );

    const lastUpdated = async () => {
      const row = await screen.findByRole('row', { name: /Acme/ });

      return within(row).getAllByRole('cell')[4]?.textContent;
    };

    expect(await lastUpdated()).toBe(new Date('2020-01-01T12:00:00.000Z').toLocaleDateString());

    await pickPersona('Backend engineer');

    await waitFor(async () => expect(await lastUpdated()).toBe(new Date().toLocaleDateString()));
    expect(await confirmation()).toContain('Persona set to Backend engineer.');
    // A Persona doesn't change the Rounds: they were asked for once, when the page opened.
    expect(called().filter((endpoint) => endpoint === 'applications.listRounds')).toHaveLength(1);
    expect(called().filter((endpoint) => endpoint === 'personas.list')).toHaveLength(1);
  });

  it('shows the saved Persona as the Application’s at once, before the page is asked again', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    const designer = fake.seedPersona({ name: 'Designer', archivedAt: new Date() });

    fake.changeApplication(ACME_ID, { personaId: designer.id });
    renderPage(ACME_ID);
    await waitFor(async () =>
      expect((await personaSelect()).textContent).toContain('Designer (archived)'),
    );

    // The page's refresh after saving stays in flight.
    const { held, release } = hold();

    fake.on('applications.get', async () => {
      await held;

      return undefined;
    });
    await pickPersona('Backend engineer');
    expect(await confirmation()).toContain('Persona set to Backend engineer.');

    // The archived Persona is no longer the Application's, so it's no longer offered.
    await waitFor(async () => expect(await personaOptions()).toEqual(['None', 'Backend engineer']));

    release();
    await waitFor(() => expect(fake.received('applications.get')).toHaveLength(2));
  });

  it('goes back to the stored Persona and shows why when saving fails', async () => {
    fake.seedPersona({ name: 'Backend engineer' });
    // Archived in another tab after the page loaded.
    fake.on('applications.update', () =>
      Response.json({ _tag: 'PersonaArchived' }, { status: 409 }),
    );
    renderPage(ACME_ID);
    await pickPersona('Backend engineer');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'That persona is archived. Restore it to pick it.',
    );
    await waitFor(async () => expect((await personaSelect()).textContent).toContain('None'));
    expect(personaOf()).toBeNull();
  });

  it('shows a Persona’s new name once it’s renamed, without reloading', async () => {
    const backend = fake.seedPersona({ name: 'Backend engineer' });

    fake.changeApplication(ACME_ID, { personaId: backend.id });
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <PersonaPage personaId={backend.id} />
      </>,
    );
    await waitFor(async () =>
      expect((await personaSelect()).textContent).toContain('Backend engineer'),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const name = await screen.findByLabelText('Name');

    await userEvent.clear(name);
    await userEvent.type(name, 'Staff engineer');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () =>
      expect((await personaSelect()).textContent).toContain('Staff engineer'),
    );
    expect(fake.calls().filter((call) => call.endpoint === 'applications.get')).toHaveLength(1);
  });
});
