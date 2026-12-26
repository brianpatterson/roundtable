import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APPLICATION_STATUSES } from '@roundtable/contract';
import type { ComponentProps, ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { freshModules } from '../../shared/testing/fresh-modules';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import type { PersonaPage as PersonaPageComponent } from '../personas';
import type { ApplicationDocuments as ApplicationDocumentsComponent } from './ApplicationDocuments';
import type { ApplicationPage as ApplicationPageComponent } from './ApplicationPage';
import type { ForkPage as ForkPageComponent } from './ForkPage';
import { applicationQueryKey } from './queries';
import { openMore, statusShown } from './testing';

// The page calls the real typed client, answered by the in-memory API. Its Rounds have their
// own tests (Rounds.test.tsx). Inside AuthGate, as in the app (Submit names the file it downloads
// with the account's name), signed in as Ada: the pages come from fresh modules for each test.
const fake = setUpFakeApi();

const modules = freshModules(async () => ({
  ...(await import('./ApplicationDocuments')),
  ...(await import('./ApplicationPage')),
  ...(await import('./ApplicationsTable')),
  ...(await import('./ForkPage')),
  ...(await import('../identity')),
  ...(await import('../personas')),
  ...(await import('../../design-system')),
}));

// Each page, from this test's modules.
function ApplicationPage(props: ComponentProps<typeof ApplicationPageComponent>) {
  const { ApplicationPage: Page } = modules();

  return <Page {...props} />;
}

function ApplicationDocuments(props: ComponentProps<typeof ApplicationDocumentsComponent>) {
  const { ApplicationDocuments: Documents } = modules();

  return <Documents {...props} />;
}

function ApplicationsTable() {
  const { ApplicationsTable: Table } = modules();

  return <Table />;
}

function ForkPage(props: ComponentProps<typeof ForkPageComponent>) {
  const { ForkPage: Page } = modules();

  return <Page {...props} />;
}

function PersonaPage(props: ComponentProps<typeof PersonaPageComponent>) {
  const { PersonaPage: Page } = modules();

  return <Page {...props} />;
}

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

/** The endpoints the page called, in order: not AuthGate's reads of the session and preferences. */
const called = () =>
  fake
    .calls()
    .map((call) => call.endpoint)
    .filter((endpoint) => endpoint !== 'auth.getSession' && endpoint !== 'me.getPreferences');

const renderPage = (
  applicationId: string,
  page: ReactNode = <ApplicationPage applicationId={applicationId} />,
  // A cache that already holds something, for a page opened after other pages used it.
  given?: QueryClient,
) => {
  const { AuthGate, SnackbarProvider, createSnackbars } = modules();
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
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return router;
};

/** The fields in More, once it's open, as label → value. */
const fields = () => {
  const labels = screen.getAllByRole('term').map((term) => term.textContent);
  const values = screen.getAllByRole('definition').map((value) => value.textContent);

  return Object.fromEntries(labels.map((label, i) => [label, values[i]]));
};

const resumeSection = () => screen.findByRole('region', { name: 'Resume' });

/** The cover letter's section, which More holds. */
const coverLetterSection = async () => {
  await openMore();

  return screen.findByRole('region', { name: 'Cover letter' });
};

/** The lines of the resume, then of the cover letter, as the user reads them. */
const lines = async () =>
  [await resumeSection(), await coverLetterSection()].flatMap((section) =>
    within(section)
      .queryAllByRole('listitem')
      .map((item) => item.textContent),
  );

const expectNotFound = async () => {
  expect(await screen.findByRole('heading', { name: 'Application not found' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Back to my applications' }).getAttribute('href')).toBe(
    '/applications',
  );
  expect(screen.queryByText('Acme')).toBeNull();
};

describe('ApplicationPage', () => {
  it('shows the application’s company, status, job title, applied date and posting', async () => {
    renderPage(ACME_ID);

    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(statusShown()).toBe('Interviewing');
    expect(screen.getByText('Engineer')).toBeDefined();
    expect(screen.getByText(`Applied ${new Date(APPLIED_AT).toLocaleDateString()}`)).toBeDefined();

    const posting = screen.getByRole('link', { name: 'Open job posting' });

    expect(posting.getAttribute('href')).toBe('https://jobs.example.com/acme/1');
    // A page outside the app opens in its own tab, without access to this one.
    expect(posting.getAttribute('target')).toBe('_blank');
    expect(posting.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('shows no applied date on a saved application, and no posting without a job link', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, jobUrl: null });
    renderPage(ACME_ID);

    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(statusShown()).toBe('Saved');
    expect(screen.queryByText(/^Applied/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open job posting' })).toBeNull();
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

    await waitFor(() => expect(statusShown()).toBe('Offer'));
    expect(called().filter((endpoint) => endpoint === 'applications.get')).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(status));
  });

  it('shows loading until the server answers', async () => {
    renderPage(ACME_ID);

    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    // The Next step, the Documents and the Rounds come separately.
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  });

  it('reads Loading… under an Application heading and the way back while the Application is on its way', async () => {
    const release = fake.hold('applications.get');
    renderPage(ACME_ID);

    expect((await screen.findByText('Loading…')).tagName).toBe('P');
    expect(screen.getByRole('region', { name: 'Application' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Application' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my applications' })).toBeDefined();

    release();
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Acme' })).toBeDefined();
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
    await waitFor(() => expect(statusShown()).toBe('Applied'));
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
      expect(await lines()).toEqual([
        'Resume v3 – Final · Backend focus',
        'Cover letter v1 · Backend focus',
      ]),
    );

    const link = within(await resumeSection()).getByRole('link', {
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

    await waitFor(async () => expect(await lines()).toEqual(['Cover letter v1 · Backend focus']));
  });

  it('lists only the resume when the cover letter was empty when sent', async () => {
    const { persona, resume } = seedSent();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    renderPage(ACME_ID);

    await waitFor(async () => expect(await lines()).toEqual(['Resume v3 – Final · Backend focus']));
  });

  it('says no documents were recorded when it was sent with neither', async () => {
    renderPage(ACME_ID);

    for (const section of [await resumeSection(), await coverLetterSection()]) {
      await waitFor(() =>
        expect(section.textContent).toContain('No documents were recorded when this was sent.'),
      );
      expect(within(section).queryAllByRole('listitem')).toEqual([]);
    }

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
      expect(await lines()).toEqual([
        'Resume, tailored from v3',
        'Cover letter v1 · Backend focus',
      ]),
    );

    const link = within(await resumeSection()).getByRole('link', {
      name: 'Resume, tailored from v3',
    });

    expect(link.getAttribute('href')).toBe(`/applications/${ACME_ID}/documents/resume`);
    // A sent Fork can't be discarded or tailored again.
    expect(within(await resumeSection()).queryByRole('button')).toBeNull();
    await userEvent.click(link);
    expect(router.state.location.pathname).toBe(`/applications/${ACME_ID}/documents/resume`);
  });

  it('says the documents couldn’t be loaded, and the rest of the page works', async () => {
    fake.on('applications.listDocuments', serverError);
    renderPage(ACME_ID);

    const section = await resumeSection();

    expect((await within(section).findByRole('alert')).textContent).toBe(
      "Couldn't load this application's documents. Something went wrong. Please try again.",
    );
    expect(screen.getByRole('heading', { name: 'Acme' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Rounds' })).toBeDefined();
    await openMore();
    expect(await screen.findByRole('link', { name: 'Add a persona' })).toBeDefined();
  });

  it('reads Loading… until the Personas come, so a link’s name never changes', async () => {
    const { persona, resume } = seedSent();
    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });

    const release = fake.hold('personas.list');
    renderPage(ACME_ID);

    await waitFor(() => expect(called()).toContain('applications.listDocuments'));
    // Lets the list's answer arrive.
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The Version has come, but not its Persona: no link named without it yet.
    expect(await lines()).toEqual(['Loading…']);
    expect(within(await resumeSection()).queryByRole('link')).toBeNull();

    release();
    await waitFor(async () => expect(await lines()).toEqual(['Resume v3 – Final · Backend focus']));
  });

  it('still links to a Version by its own name when the Personas fail to load', async () => {
    const { persona, resume } = seedSent();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    fake.on('personas.list', serverError);
    renderPage(ACME_ID);

    const link = await within(await resumeSection()).findByRole('link', {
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
    await waitFor(async () => expect(await lines()).toEqual(['Resume v3 – Final · Backend focus']));

    const changeStatus = async (status: string) => {
      await userEvent.click(await screen.findByRole('combobox', { name: 'Status for Acme' }));
      await userEvent.click(await screen.findByRole('option', { name: status }));
    };

    await changeStatus('Saved');
    await waitFor(async () =>
      expect(await lines()).toEqual([
        'No resume written. Write the resume',
        'No cover letter written. Write the cover letter',
      ]),
    );

    await changeStatus('Applied');
    await waitFor(async () => expect(await lines()).toEqual(['Resume v4 · Backend focus']));
  });

  it('reads Loading… while the list catches up with a move to applied, and the step shows none of it', async () => {
    const persona = fake.seedPersona({ name: 'Backend focus' });
    const resume = fake.seedVersion(persona.id, 'resume', '# Ada');

    fake.seedDocument(persona.id, 'resume', '# Ada, again');
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, personaId: persona.id });

    let release = () => {};

    // Then holds the list, so the Application answers with its new status before it does.
    fake.on('applications.update', async () => {
      fake.changeApplication(ACME_ID, { sentResumeId: resume.id });
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage(ACME_ID);
    await within(await resumeSection()).findByRole('link', { name: /current draft/ });

    const step = await screen.findByRole('region', { name: 'Next step' });

    await within(step).findByRole('link', { name: 'Connect Claude' });
    await userEvent.click(await screen.findByRole('button', { name: /^Status: / }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Applied' }));

    const section = await resumeSection();

    // The list still holds the draft it would have sent: it says nothing about what was sent.
    await waitFor(() => expect(section.textContent).toContain('Loading…'));
    expect(section.textContent).not.toContain('No documents were recorded');
    expect(within(section).queryByRole('button')).toBeNull();
    // An applied Application's step doesn't read the list: it's never the saved one's.
    await within(step).findByRole('button', { name: 'Add round' });
    expect(within(step).queryByRole('link', { name: 'Connect Claude' })).toBeNull();

    release();
    await waitFor(async () => expect(await lines()).toEqual(['Resume v1 · Backend focus']));
  });

  it('reads Loading… in the Next step and the resume while the list catches up with a move back to saved', async () => {
    const { persona, resume } = seedSent();

    fake.seedDocument(persona.id, 'resume', '# Ada, again');
    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });

    let release = () => {};

    fake.on('applications.update', async () => {
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage(ACME_ID);
    await waitFor(async () => expect(await lines()).toEqual(['Resume v3 – Final · Backend focus']));

    await userEvent.click(await screen.findByRole('button', { name: /^Status: / }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Saved' }));

    const section = await resumeSection();
    const step = await screen.findByRole('region', { name: 'Next step' });

    // The list still holds the Version it was sent with: it says nothing about what it will send.
    await waitFor(() => expect(section.textContent).toContain('Loading…'));
    expect(within(section).queryAllByRole('listitem')).toEqual([]);
    expect(within(step).getByText('Loading…')).toBeDefined();
    expect(within(step).queryByRole('link', { name: 'Connect Claude' })).toBeNull();

    release();
    await within(step).findByRole('link', { name: 'Connect Claude' });
    await waitFor(() =>
      expect(within(section).getAllByRole('listitem')[0]?.textContent).toBe(
        "Resume: Backend focus's current draft, sent as v4Preview resume",
      ),
    );
  });

  it('names each sent Version by its own Persona, among several', async () => {
    // First in the list of Personas, but not the one the Version is of.
    fake.seedPersona({ name: 'Alpha' });
    const { persona, resume } = seedSent();

    fake.changeApplication(ACME_ID, { personaId: persona.id, sentResumeId: resume.id });
    renderPage(ACME_ID);

    await waitFor(async () => expect(await lines()).toEqual(['Resume v3 – Final · Backend focus']));
  });
});

describe('ApplicationPage: will send', () => {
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
        "Resume: Backend's current draft, sent as v3Preview resume",
        'No cover letter written. Write the cover letter',
      ]),
    );

    const section = await resumeSection();

    expect(
      within(section).getByRole('link', { name: "Backend's current draft" }).getAttribute('href'),
    ).toBe(`/personas/${persona.id}/documents/resume`);
    // The Next step has the resume's Tailor: the line has only Preview.
    expect(
      within(section)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Preview resume']);

    await userEvent.click(
      within(await coverLetterSection()).getByRole('link', { name: 'Write the cover letter' }),
    );
    expect(router.state.location.pathname).toBe(`/personas/${persona.id}/documents/cover-letter`);
  });

  it('says the latest Version goes out unchanged when the draft is its text', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'resume', 'Second');
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe(
        "Resume: Backend's current draft, sent as v2, unchangedPreview resume",
      ),
    );
  });

  it('shows a Persona’s name as written, even when it looks like markup', async () => {
    const persona = fake.seedPersona({ name: 'A <i>b</i> <draft>c</draft>' });

    fake.seedDocument(persona.id, 'resume', 'Draft');
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, personaId: persona.id });
    renderPage(ACME_ID);

    const link = await within(await resumeSection()).findByRole('link', {
      name: "A <i>b</i> <draft>c</draft>'s current draft",
    });

    expect(link.getAttribute('href')).toBe(`/personas/${persona.id}/documents/resume`);
  });

  it('asks for a Persona when the Application has none', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null });
    renderPage(ACME_ID);

    const section = await resumeSection();

    await waitFor(() => expect(section.textContent).toContain('Pick a Persona to send documents.'));
    expect(within(section).queryAllByRole('listitem')).toEqual([]);
  });

  it('tailors the draft into a Fork and opens its page', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');
    const router = renderPage(ACME_ID);

    await userEvent.click(
      await within(await coverLetterSection()).findByRole('button', {
        name: 'Tailor cover letter',
      }),
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/applications/${ACME_ID}/documents/cover-letter`,
      ),
    );
    expect(fake.received('applications.tailorFork')).toEqual([
      { id: ACME_ID, kind: 'cover-letter' },
    ]);
    expect(fake.fork(ACME_ID, 'cover-letter')?.text).toBe('Dear Acme,');
    // Refreshed, so it never shows the draft it no longer sends.
    await waitFor(async () =>
      expect(await lines()).toEqual([
        "Resume: Backend's current draft, sent as v3Preview resume",
        'Cover letter, tailored from v1Discard',
      ]),
    );
    // Only what it sends is asked again: not the Application or its Rounds.
    expect(called().filter((endpoint) => endpoint === 'applications.get')).toHaveLength(1);
    expect(called().filter((endpoint) => endpoint === 'applications.listRounds')).toHaveLength(1);
  });

  it('opens the new Fork’s page from what Tailor answered, without asking for it again', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');
    renderPage(
      ACME_ID,
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <ForkPage applicationId={ACME_ID} kind="cover-letter" />
      </>,
    );
    // The Fork's page, open before there's a Fork, asked once and found none.
    await waitFor(() => expect(fake.received('applications.getFork')).toHaveLength(1));

    await userEvent.click(
      await within(await coverLetterSection()).findByRole('button', {
        name: 'Tailor cover letter',
      }),
    );

    expect(await screen.findByRole('textbox', { name: 'Tailored cover letter' })).toHaveProperty(
      'value',
      'Dear Acme,',
    );
    expect(fake.received('applications.getFork')).toHaveLength(1);
  });

  it('keeps its lines while the list is asked again after tailoring fails', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');

    let release = () => {};

    fake.on('applications.tailorFork', () => {
      release = fake.hold('applications.listDocuments');

      return Response.json({ _tag: 'DocumentEmpty' }, { status: 409 });
    });
    renderPage(ACME_ID);

    const section = await coverLetterSection();

    await userEvent.click(
      await within(section).findByRole('button', { name: 'Tailor cover letter' }),
    );
    // The failure asks for the list again; what it still holds fits a saved Application.
    await waitFor(() =>
      expect(called().filter((endpoint) => endpoint === 'applications.listDocuments')).toHaveLength(
        2,
      ),
    );
    expect(section.textContent).not.toContain('Loading…');
    expect(await lines()).toEqual([
      "Resume: Backend's current draft, sent as v3Preview resume",
      "Cover letter: Backend's current draft, sent as v1Tailor",
    ]);

    release();
    expect((await within(section).findByRole('alert')).textContent).toBe(
      "There's nothing to save yet: this document is empty.",
    );
  });

  it('reads Loading… on a draft’s line until the Personas come, so its link’s name never changes', async () => {
    seedSaved();

    const release = fake.hold('personas.list');
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect(await lines()).toEqual([
        'Loading…Preview resume',
        'No cover letter written. Write the cover letter',
      ]),
    );
    expect(within(await resumeSection()).queryByRole('link', { name: /current draft/ })).toBeNull();

    release();
    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Preview resume"),
    );
  });

  it('still links to the draft when the Personas fail to load, naming no Persona', async () => {
    const { persona } = seedSaved();

    fake.on('personas.list', serverError);
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe(
        "Resume: the Persona's current draft, sent as v3Preview resume",
      ),
    );
    expect(
      within(await resumeSection())
        .getByRole('link', { name: "the Persona's current draft" })
        .getAttribute('href'),
    ).toBe(`/personas/${persona.id}/documents/resume`);
  });

  it('reads Loading… for a list with a Version, which only a sent Application has', async () => {
    const { persona, v2 } = seedSaved();

    // The API still has it sent with v2; the caller already has it saved again.
    fake.changeApplication(ACME_ID, { status: 'applied', sentResumeId: v2.id });

    const acme = fake.application(ACME_ID);

    if (!acme) throw new Error('Acme is missing');

    renderPage(
      ACME_ID,
      <ApplicationDocuments
        application={{ ...acme, status: 'saved', personaId: persona.id }}
        kind="resume"
        tailor
      />,
    );

    // The list was read, and says nothing of what a saved Application will send.
    await waitFor(() => expect(called()).toContain('applications.listDocuments'));
    await new Promise((resolve) => setTimeout(resolve, 100));

    const section = await resumeSection();

    expect(section.textContent).toContain('Loading…');
    expect(within(section).queryAllByRole('listitem')).toEqual([]);
  });

  it('shows why tailoring failed on that line, and still offers Tailor', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');
    fake.on('applications.tailorFork', () =>
      Response.json({ _tag: 'DocumentEmpty' }, { status: 409 }),
    );
    renderPage(ACME_ID);

    const section = await coverLetterSection();

    await userEvent.click(
      await within(section).findByRole('button', { name: 'Tailor cover letter' }),
    );

    expect((await within(section).findByRole('alert')).textContent).toBe(
      "There's nothing to save yet: this document is empty.",
    );
    expect(within(await resumeSection()).queryByRole('alert')).toBeNull();
    expect(within(section).getByRole('button', { name: 'Tailor cover letter' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('shows ApplicationSent’s message when the Application was sent elsewhere', async () => {
    const { persona } = seedSaved();

    fake.seedDocument(persona.id, 'cover-letter', 'Dear Acme,');
    fake.on('applications.tailorFork', () =>
      Response.json({ _tag: 'ApplicationSent' }, { status: 409 }),
    );
    renderPage(ACME_ID);

    await userEvent.click(
      await within(await coverLetterSection()).findByRole('button', {
        name: 'Tailor cover letter',
      }),
    );

    expect((await within(await coverLetterSection()).findByRole('alert')).textContent).toBe(
      'This application was sent, so its tailored documents can no longer change.',
    );
  });

  it('links a Fork to its page and discards it behind the Fork page’s confirm', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe('Resume, tailored from v2DiscardPreview resume'),
    );

    const section = await resumeSection();

    expect(
      within(section).getByRole('link', { name: 'Resume, tailored from v2' }).getAttribute('href'),
    ).toBe(`/applications/${ACME_ID}/documents/resume`);

    await userEvent.click(within(section).getByRole('button', { name: 'Discard tailored resume' }));

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard the tailored resume?',
    });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));

    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Preview resume"),
    );
    expect(fake.fork(ACME_ID, 'resume')).toBeUndefined();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each([
    [1, '1 suggestion'],
    [3, '3 suggestions'],
  ])('says how many Suggestions wait on a Fork with %i', async (count, words) => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');

    for (let i = 0; i < count; i += 1) {
      fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Second' });
    }

    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe(`Resume, tailored from v2${words}DiscardPreview resume`),
    );
  });

  it('says nothing of Suggestions on a Fork with none', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);

    await waitFor(async () =>
      expect((await lines())[0]).toBe('Resume, tailored from v2DiscardPreview resume'),
    );
    expect(within(await resumeSection()).queryByText(/suggestion/)).toBeNull();
  });

  it('closes the confirm once the Fork is discarded, before the list is asked again', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');

    let release = () => {};

    fake.on('applications.discardFork', async () => {
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage(ACME_ID);

    await userEvent.click(
      await within(await resumeSection()).findByRole('button', { name: 'Discard tailored resume' }),
    );
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    );

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // The list hasn't answered yet, so the line still shows the Fork.
    expect((await lines())[0]).toBe('Resume, tailored from v2DiscardPreview resume');

    release();
    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Preview resume"),
    );
  });

  it('keeps the Fork when the confirm is cancelled', async () => {
    const { v2 } = seedSaved();

    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);

    await userEvent.click(
      await within(await resumeSection()).findByRole('button', { name: 'Discard tailored resume' }),
    );
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );

    expect(fake.received('applications.discardFork')).toEqual([]);
    expect((await lines())[0]).toBe('Resume, tailored from v2DiscardPreview resume');
  });

  it('refreshes what it will send once the Persona changes', async () => {
    seedSaved();
    const other = fake.seedPersona({ name: 'Frontend' });

    fake.seedDocument(other.id, 'cover-letter', 'Dear Acme,');
    renderPage(ACME_ID);
    await openMore();
    await waitFor(async () =>
      expect((await lines())[0]).toBe("Resume: Backend's current draft, sent as v3Preview resume"),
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

  it('reads Loading… in the Next step and the resume until the list for the new Persona comes', async () => {
    seedSaved();
    fake.seedPersona({ name: 'Frontend' });

    let release = () => {};

    fake.on('applications.update', () => {
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage(ACME_ID);

    const step = await screen.findByRole('region', { name: 'Next step' });

    await within(step).findByRole('link', { name: 'Connect Claude' });
    await openMore();
    await userEvent.click(await screen.findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Frontend' }));

    const section = await resumeSection();

    // The list still holds Backend's draft, which fits a saved Application as well as Frontend's.
    await waitFor(() => expect(section.textContent).toContain('Loading…'));
    expect(within(section).queryAllByRole('listitem')).toEqual([]);
    expect(within(step).getByText('Loading…')).toBeDefined();
    expect(within(step).queryByRole('link', { name: 'Connect Claude' })).toBeNull();

    release();
    expect(await within(step).findByText('Your persona has no resume yet.')).toBeDefined();
    await waitFor(async () =>
      expect((await lines())[0]).toBe('No resume written. Write the resume'),
    );
  });

  it('shows the cover letter’s Suggestions only once the list catches up with a move back to saved', async () => {
    const { persona } = seedSaved();
    const version = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');
    const fork = fake.seedFork(ACME_ID, 'cover-letter', version.id, 'Dear Acme,');

    fake.seedSuggestion(ACME_ID, 'cover-letter', { passage: 'Dear' });
    // Recorded as sent with the Fork, whose Suggestions the list still counts.
    fake.changeApplication(ACME_ID, {
      status: 'applied',
      appliedAt: new Date(APPLIED_AT),
      sentCoverLetterId: fork.id,
    });

    let release = () => {};

    fake.on('applications.update', () => {
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage(ACME_ID);
    await waitFor(async () =>
      expect((await lines()).at(-1)).toBe('Cover letter, tailored from v1'),
    );

    await userEvent.click(await screen.findByRole('button', { name: /^Status: / }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Saved' }));
    await waitFor(() => expect(statusShown()).toBe('Saved'));

    // The list from before names the Fork with 1 pending, which fits saved too: not shown yet.
    expect(screen.queryByRole('region', { name: /^Cover letter suggestions/ })).toBeNull();

    release();
    expect(
      await screen.findByRole('region', { name: 'Cover letter suggestions (1)' }),
    ).toBeDefined();
  });

  it('shows why the Persona can’t change while it has tailored documents, on the Persona row', async () => {
    const { persona, v2 } = seedSaved();

    fake.seedPersona({ name: 'Frontend' });
    fake.seedFork(ACME_ID, 'resume', v2.id, 'Second, for Acme');
    renderPage(ACME_ID);
    await openMore();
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
  /** The Persona field's picker, which More holds. */
  const personaSelect = async () => {
    await openMore();

    return screen.findByRole('combobox', { name: 'Persona' });
  };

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

    await openMore();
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
    const release = fake.hold('personas.list');
    renderPage(ACME_ID);

    await openMore();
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
    const release = fake.hold('applications.get');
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

describe('ApplicationPage: its order', () => {
  /** The page's sections, in order. */
  const sections = () =>
    within(screen.getByRole('region', { name: 'Acme' }))
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);

  it('has the Next step, the resume, the Rounds, then More with the rest, closed', async () => {
    renderPage(ACME_ID);
    await screen.findByRole('region', { name: 'Rounds' });

    expect(sections()).toEqual(['Next step', 'Resume', 'Rounds']);

    const more = screen.getByRole('button', { name: 'More' });

    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Job description' })).toBeNull();

    await userEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(sections()).toEqual([
      'Next step',
      'Resume',
      'Rounds',
      'Job description',
      'Cover letter',
    ]);

    await userEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Job description' })).toBeNull();
  });

  it('hides the Rounds of a saved Application while they load and when it has none', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null });

    const release = fake.hold('applications.listRounds');

    renderPage(ACME_ID);
    await resumeSection();
    expect(screen.queryByRole('region', { name: 'Rounds' })).toBeNull();

    release();
    await waitFor(() => expect(called()).toContain('applications.listRounds'));
    expect(screen.queryByRole('region', { name: 'Rounds' })).toBeNull();
  });

  it('shows the Rounds a saved Application has', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null });
    fake.seedRound(ACME_ID);
    renderPage(ACME_ID);

    expect(await screen.findByRole('region', { name: 'Rounds' })).toBeDefined();
  });

  it('says a saved Application’s Rounds couldn’t be loaded', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null });
    fake.on('applications.listRounds', serverError);
    renderPage(ACME_ID);

    const rounds = await screen.findByRole('region', { name: 'Rounds' });

    expect(within(rounds).getByRole('alert')).toBeDefined();
  });
});

describe('ApplicationPage: job link', () => {
  const dialog = () => screen.findByRole('dialog', { name: 'Job link' });

  it('changes the link, and puts focus back on Edit', async () => {
    renderPage(ACME_ID);
    await openMore();
    expect(fields()['Job link']).toBe('https://jobs.example.com/acme/1Edit');

    const edit = screen.getByRole('button', { name: 'Edit job link' });

    await userEvent.click(edit);

    const field = within(await dialog()).getByRole('textbox', { name: 'Job link' });

    expect(field).toHaveProperty('value', 'https://jobs.example.com/acme/1');
    await userEvent.clear(field);
    await userEvent.type(field, 'https://jobs.example.com/acme/2');
    await userEvent.click(within(await dialog()).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(fields()['Job link']).toBe('https://jobs.example.com/acme/2Edit'));
    await waitFor(() => expect(document.activeElement).toBe(edit));
  });

  it('clears the link when saved empty, and offers Add', async () => {
    renderPage(ACME_ID);
    await openMore();
    await userEvent.click(screen.getByRole('button', { name: 'Edit job link' }));
    await userEvent.clear(within(await dialog()).getByRole('textbox', { name: 'Job link' }));
    await userEvent.click(within(await dialog()).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Add job link' })).toBeDefined();
    expect(fake.received('applications.update')).toEqual([{ jobUrl: null }]);
    expect(fields()['Job link']).toBe('NoneAdd');
    expect(screen.queryByRole('link', { name: 'Open job posting' })).toBeNull();
  });

  it('stays open with why it couldn’t be saved', async () => {
    fake.on('applications.update', serverError);
    renderPage(ACME_ID);
    await openMore();
    await userEvent.click(screen.getByRole('button', { name: 'Edit job link' }));
    await userEvent.click(within(await dialog()).getByRole('button', { name: 'Save' }));

    expect(
      await within(await dialog()).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
  });
});

describe('ApplicationPage: status menu', () => {
  const trigger = () => screen.findByRole('button', { name: /^Status: / });

  const choose = async (status: string) => {
    await userEvent.click(await trigger());
    await userEvent.click(await screen.findByRole('menuitemradio', { name: status }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  };

  /** A saved Acme with one Suggestion waiting on its resume. */
  const seedWaiting = () => {
    const persona = fake.seedPersona({ name: 'Backend' });
    const version = fake.seedVersion(persona.id, 'resume', '# Ada');

    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null, personaId: persona.id });
    fake.seedFork(ACME_ID, 'resume', version.id, '# Ada');
    fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Ada' });
  };

  it('offers every status in order, the current one checked, which sends nothing', async () => {
    renderPage(ACME_ID);
    await userEvent.click(await trigger());

    const items = await screen.findAllByRole('menuitemradio');

    expect(items.map((item) => item.textContent?.toLowerCase())).toEqual([...APPLICATION_STATUSES]);
    expect(
      items
        .filter((item) => item.getAttribute('aria-checked') === 'true')
        .map((i) => i.textContent),
    ).toEqual(['Interviewing']);
    await userEvent.keyboard('{Escape}');

    await choose('Interviewing');
    expect(fake.received('applications.update')).toEqual([]);
  });

  it('sets the status with the user’s time zone, asking nothing once it’s sent', async () => {
    renderPage(ACME_ID);
    await choose('Rejected');

    await waitFor(() => expect(statusShown()).toBe('Rejected'));
    expect(fake.received('applications.update')).toEqual([
      { status: 'rejected', timeZone: 'America/Los_Angeles' },
    ]);
  });

  it('leaves saved at once when no Suggestions wait', async () => {
    fake.changeApplication(ACME_ID, { status: 'saved', appliedAt: null });
    renderPage(ACME_ID);
    await choose('Withdrawn');

    await waitFor(() => expect(statusShown()).toBe('Withdrawn'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each([
    ['Applied', '1 suggestion hasn’t been reviewed. Apply anyway?', 'Apply'],
    ['Rejected', '1 suggestion hasn’t been reviewed. Change status anyway?', 'Change status'],
  ])('asks before leaving saved for %s while Suggestions wait', async (status, name, confirm) => {
    seedWaiting();
    renderPage(ACME_ID);
    await choose(status);

    await userEvent.click(
      within(await screen.findByRole('alertdialog', { name })).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.update')).toEqual([]);

    const button = await trigger();

    await waitFor(() => expect(document.activeElement).toBe(button));

    await choose(status);
    await userEvent.click(
      within(await screen.findByRole('alertdialog', { name })).getByRole('button', {
        name: confirm,
      }),
    );
    await waitFor(() => expect(statusShown()).toBe(status));
  });

  it('says Suggestions may wait when they can’t be read', async () => {
    seedWaiting();
    renderPage(ACME_ID);
    await trigger();
    fake.on('applications.listDocuments', serverError);
    await choose('Rejected');

    expect(
      await screen.findByRole('alertdialog', {
        name: 'Suggestions may be waiting for review. Change status anyway?',
      }),
    ).toBeDefined();
  });

  it('shows a failure in a snackbar, and the status the server has', async () => {
    fake.on('applications.update', serverError);
    renderPage(ACME_ID);
    await choose('Offer');

    // The snackbar's announced copy: no dialog is open to show it in.
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(statusShown()).toBe('Interviewing');
  });
});
