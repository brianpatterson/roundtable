import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Application, ApplicationStatus } from '@roundtable/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { ApplicationPage } from './ApplicationPage';
import { applicationsQueryKey } from './queries';
import { statusShown } from './testing';

// The Next step on the application's page, through the real typed client and the in-memory API:
// what each step's actions do, and where focus goes. Which step it is has its own tests
// (next-step.test.ts). Tests run in Los Angeles (vite.config.ts), where it's 10:00 on Thursday,
// Dec 10, 2026.
const fake = setUpFakeApi();

const ACME_ID = '00000000-0000-4000-8000-000000000001';
const HOOLI_ID = '00000000-0000-4000-8000-000000000002';
const NOW = new Date('2026-12-10T10:00:00-08:00');
const JOB_URL = 'https://jobs.example.com/acme/1';
const HOUR = 3_600_000;

beforeEach(() => {
  // The clock runs on from NOW: which Documents list is the newer one is told by when it was read.
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval'],
    now: NOW,
    shouldAdvanceTime: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A saved Acme made as Backend, whose resume is written: ready to tailor once Claude connects. */
const seedSaved = (fields: Partial<Application> = {}) => {
  const persona = fake.seedPersona({ name: 'Backend' });

  fake.seedDocument(persona.id, 'resume', '# Ada');
  fake.seedApplication({
    id: ACME_ID,
    status: 'saved',
    appliedAt: null,
    jobUrl: JOB_URL,
    personaId: persona.id,
    ...fields,
  });

  return persona;
};

/** The same Acme with a tailored resume, so its step is Submit. */
const seedReady = () => {
  const persona = seedSaved();
  const version = fake.seedVersion(persona.id, 'resume', '# Ada');

  fake.seedFork(ACME_ID, 'resume', version.id, '# Ada, for Acme');

  return persona;
};

/** A tailored cover letter with `count` Suggestions waiting, which never change the step. */
const seedWaiting = (personaId: string, count: number) => {
  const version = fake.seedVersion(personaId, 'cover-letter', 'Dear Acme,');

  fake.seedFork(ACME_ID, 'cover-letter', version.id, 'Dear Acme,');

  for (let i = 0; i < count; i += 1) {
    fake.seedSuggestion(ACME_ID, 'cover-letter', { passage: 'Dear' });
  }
};

const seedSent = (status: ApplicationStatus = 'interviewing') =>
  fake.seedApplication({ id: ACME_ID, status, appliedAt: new Date('2026-12-01T12:00:00Z') });

const renderPage = () => {
  // The shell's cache shows an opted-in mutation's errors in a snackbar; this does the same.
  const snackbars = createSnackbars();

  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) snackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(<ApplicationPage applicationId={ACME_ID} />, '/page');

  render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { router, queryClient };
};

/** Acme's page, and a button that shows Hooli's in its place, as following a link would. */
function EitherPage() {
  const [id, setId] = useState(ACME_ID);

  return (
    <>
      <button type="button" onClick={() => setId(HOOLI_ID)}>
        Show Hooli
      </button>
      <ApplicationPage applicationId={id} />
    </>
  );
}

const step = () => screen.findByRole('region', { name: 'Next step' });

/** The step's button `name`, once the step offers it. */
const action = async (name: string) => within(await step()).findByRole('button', { name });

/** Presses the step's button `name`, once what it has to load is in: until then it's another step. */
const press = async (name: string) => {
  await waitFor(async () => expect((await step()).textContent).not.toContain('Loading…'));
  await userEvent.click(await action(name));
};

/** The step's buttons and links, in order. */
const offered = async () => {
  const region = await step();

  return [...region.querySelectorAll('a, button')].map((element) => element.textContent);
};

const heading = () => screen.getByRole('heading', { name: 'Acme' });

const expectHeadingFocused = () => waitFor(() => expect(document.activeElement).toBe(heading()));

/** Waits for the page to have focused its heading as it opened, so later moves are the step's. */
const opened = async () => {
  await screen.findByRole('heading', { name: 'Acme' });
  await expectHeadingFocused();
};

const closed = (role: 'dialog' | 'alertdialog', name: string | RegExp) =>
  waitFor(() => expect(screen.queryByRole(role, { name })).toBeNull());

/** The status changes the page sent, without the time zone each carries. */
const sent = () =>
  fake.received('applications.update').map((payload) => {
    const { timeZone: _, ...changes } = payload;

    return changes;
  });

const stored = () => fake.application(ACME_ID);

describe('NextStep: getting ready', () => {
  it('picks one of the active Personas, and moves on with focus on the heading', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    const backend = fake.seedPersona({ name: 'Backend' });

    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderPage();
    await opened();

    expect(await offered()).toContain('I already applied');
    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));

    const options = (await screen.findAllByRole('option')).map((option) => option.textContent);

    expect(options).toEqual(['None', 'Backend']);
    await userEvent.click(screen.getByRole('option', { name: 'Backend' }));

    expect(await within(await step()).findByText('Your persona has no resume yet.')).toBeDefined();
    expect(sent()).toEqual([{ personaId: backend.id }]);
    expect(await screen.findByText('Persona set to Backend.')).toBeDefined();
    await expectHeadingFocused();
    expect(
      within(await step())
        .getByRole('link', { name: 'Write your resume' })
        .getAttribute('href'),
    ).toBe(`/personas/${backend.id}/documents/resume`);
  });

  it('sends nothing when None, what the Application already has, is picked', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.seedPersona({ name: 'Backend' });
    renderPage();

    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'None' }));

    expect(within(await step()).getByRole('combobox', { name: 'Persona' }).textContent).toContain(
      'None',
    );
    expect(sent()).toEqual([]);
    expect(screen.queryByText('Persona cleared.')).toBeNull();
  });

  it('never says a picked Persona has no resume while its Documents are read', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    const backend = fake.seedPersona({ name: 'Backend' });

    fake.seedDocument(backend.id, 'resume', '# Ada');

    let release = () => {};

    fake.on('applications.update', () => {
      release = fake.hold('applications.listDocuments');

      return undefined;
    });
    renderPage();

    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Backend' }));

    expect(await within(await step()).findByText('Loading…')).toBeDefined();
    expect(await offered()).toEqual(['I already applied']);

    release();
    expect(await within(await step()).findByRole('link', { name: 'Connect Claude' })).toBeDefined();
  });

  it('says why a Persona couldn’t be saved, and keeps the picker', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.seedPersona({ name: 'Backend' });
    fake.on('applications.update', serverError);
    renderPage();

    await userEvent.click(await within(await step()).findByRole('combobox', { name: 'Persona' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Backend' }));

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(within(await step()).getByRole('combobox', { name: 'Persona' }).textContent).toContain(
      'None',
    );
  });

  it('links to the Personas when none is active', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.seedPersona({ name: 'Designer', archivedAt: new Date() });
    renderPage();

    const link = await within(await step()).findByRole('link', { name: 'Add a persona' });

    expect(link.getAttribute('href')).toBe('/personas');
    expect(within(await step()).queryByRole('combobox')).toBeNull();
  });

  it('says why the Personas couldn’t be loaded, still offering I already applied', async () => {
    fake.seedApplication({ id: ACME_ID, status: 'saved', appliedAt: null });
    fake.on('personas.list', serverError);
    renderPage();

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(await offered()).toEqual(['I already applied']);
  });

  it('says why the Documents couldn’t be loaded, still offering I already applied', async () => {
    seedSaved();
    fake.on('applications.listDocuments', serverError);
    renderPage();

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(await offered()).toEqual(['I already applied']);
  });

  it('links to the resume’s Suggestions, counting only the resume’s', async () => {
    const persona = seedReady();

    fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Ada' });
    fake.seedSuggestion(ACME_ID, 'resume', { passage: 'Acme' });
    seedWaiting(persona.id, 1);
    renderPage();

    expect(
      await within(await step()).findByText('2 suggestions for your resume are waiting for you.'),
    ).toBeDefined();
    expect(
      within(await step())
        .getByRole('link', { name: 'Review them' })
        .getAttribute('href'),
    ).toBe(`/applications/${ACME_ID}/documents/resume`);
  });

  it('links to the account page’s Connect Claude section', async () => {
    seedSaved();
    renderPage();

    const link = await within(await step()).findByRole('link', { name: 'Connect Claude' });

    expect(link.getAttribute('href')).toBe('/account#connect-claude');
    expect(await offered()).toEqual([
      'Connect Claude',
      'Tailor it yourself',
      'Submit without tailoring',
      'I already applied',
    ]);
  });

  it('adds the job link, and moves on with focus on the heading', async () => {
    fake.seedConnectedApp();
    seedSaved({ jobUrl: null });
    renderPage();
    await opened();
    await press('Add the job link');

    const dialog = await screen.findByRole('dialog', { name: 'Job link' });
    const field = within(dialog).getByRole('textbox', { name: 'Job link' });

    await userEvent.type(field, 'ftp://jobs.example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      within(dialog).getByText('Enter a web address that starts with http:// or https://.'),
    ).toBeDefined();
    expect(sent()).toEqual([]);

    await userEvent.clear(field);
    await userEvent.type(field, ` ${JOB_URL} `);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await closed('dialog', 'Job link');
    expect(sent()).toEqual([{ jobUrl: JOB_URL }]);
    expect(await action('Tailor')).toBeDefined();
    await expectHeadingFocused();
  });

  it('returns focus to what opened a dialog when the step is still the same', async () => {
    fake.seedConnectedApp();
    seedSaved({ jobUrl: null });
    renderPage();
    await opened();

    for (const [name, title] of [
      ['Add the job link', 'Job link'],
      ['Paste the description', 'Job description'],
      ['I already applied', 'When did you apply?'],
    ] as const) {
      await press(name);

      const dialog = await screen.findByRole('dialog', { name: title });

      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await closed('dialog', title);

      const opener = await action(name);

      await waitFor(() => expect(document.activeElement).toBe(opener));
    }
  });

  it('pastes the Job description in place of a link', async () => {
    fake.seedConnectedApp();
    seedSaved({ jobUrl: null });
    renderPage();
    await opened();
    await press('Paste the description');

    const dialog = await screen.findByRole('dialog', { name: 'Job description' });

    await userEvent.type(within(dialog).getByRole('textbox'), 'We want engines.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await closed('dialog', 'Job description');
    expect(fake.received('applications.putJobDescription')).toEqual([{ text: 'We want engines.' }]);
    expect(await action('Tailor')).toBeDefined();
    await expectHeadingFocused();
  });

  it.each([
    ['Tailor', true],
    ['Tailor it yourself', false],
  ])('%s copies the resume into a Fork and opens its page', async (name, connected) => {
    if (connected) fake.seedConnectedApp();

    seedSaved();
    const { router } = renderPage();

    await press(name);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/applications/${ACME_ID}/documents/resume`),
    );
    expect(fake.received('applications.tailorFork')).toEqual([{ id: ACME_ID, kind: 'resume' }]);
  });

  it('says why tailoring failed', async () => {
    fake.seedConnectedApp();
    seedSaved();
    fake.on('applications.tailorFork', () =>
      Response.json({ _tag: 'DocumentEmpty' }, { status: 409 }),
    );
    renderPage();
    await press('Tailor');

    expect((await within(await step()).findByRole('alert')).textContent).toBe(
      "There's nothing to save yet: this document is empty.",
    );
  });

  it('submits without tailoring until the page is left, with focus on the heading', async () => {
    seedSaved();
    renderPage();
    await opened();
    await press('Submit without tailoring');

    expect(await offered()).toEqual(['I applied', 'Tailor it yourself', 'I already applied']);
    await expectHeadingFocused();
    // Remembered here only: nothing was sent.
    expect(sent()).toEqual([]);
  });

  it('forgets Submit without tailoring on another Application’s page', async () => {
    const persona = seedSaved();

    fake.seedApplication({
      id: HOOLI_ID,
      company: 'Hooli',
      status: 'saved',
      appliedAt: null,
      personaId: persona.id,
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const router = createTestRouter(<EitherPage />, '/page');

    render(
      <SnackbarProvider dismissLabel="Dismiss">
        <QueryClientProvider client={queryClient}>
          <TestRouterProvider router={router} />
        </QueryClientProvider>
      </SnackbarProvider>,
    );
    await press('Submit without tailoring');
    expect(await action('I applied')).toBeDefined();

    // The same page, showing the other one.
    await userEvent.click(screen.getByRole('button', { name: 'Show Hooli' }));
    expect(await screen.findByRole('heading', { name: 'Hooli' })).toBeDefined();
    expect(await action('Submit without tailoring')).toBeDefined();
    expect(within(await step()).queryByRole('button', { name: 'I applied' })).toBeNull();
  });
});

describe('NextStep: I applied', () => {
  it('sends the Application in one click, without a date, and moves on', async () => {
    seedReady();
    renderPage();
    await opened();
    await press('I applied');

    await waitFor(() => expect(statusShown()).toBe('Applied'));
    expect(fake.received('applications.update')).toEqual([
      { status: 'applied', timeZone: 'America/Los_Angeles' },
    ]);
    expect(await action('Add round')).toBeDefined();
    await expectHeadingFocused();
  });

  it.each([
    [1, '1 suggestion hasn’t been reviewed. Apply anyway?'],
    [2, '2 suggestions haven’t been reviewed. Apply anyway?'],
  ])('asks first while %i Suggestions wait, on either document', async (count, question) => {
    const persona = seedReady();

    renderPage();
    await opened();

    const button = await action('I applied');

    // Suggested since the page read its Documents: the count is read again.
    seedWaiting(persona.id, count);
    await userEvent.click(button);

    let confirm = await screen.findByRole('alertdialog', { name: question });

    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await closed('alertdialog', question);
    expect(sent()).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(button));

    await userEvent.click(button);
    confirm = await screen.findByRole('alertdialog', { name: question });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Apply' }));

    await closed('alertdialog', question);
    expect(sent()).toEqual([{ status: 'applied' }]);
    await expectHeadingFocused();
  });

  it('says Suggestions may wait when they can’t be read', async () => {
    seedReady();
    renderPage();

    const button = await action('I applied');

    fake.on('applications.listDocuments', serverError);
    await userEvent.click(button);

    expect(
      await screen.findByRole('alertdialog', {
        name: 'Suggestions may be waiting for review. Apply anyway?',
      }),
    ).toBeDefined();
    expect(sent()).toEqual([]);
  });

  it('keeps the confirm open with why sending failed', async () => {
    seedWaiting(seedReady().id, 1);
    fake.on('applications.update', serverError);
    renderPage();
    await press('I applied');

    const confirm = await screen.findByRole('alertdialog');

    await userEvent.click(within(confirm).getByRole('button', { name: 'Apply' }));

    expect((await within(confirm).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(stored()?.status).toBe('saved');
  });

  it('shows a failure in a snackbar, and the status the server has', async () => {
    seedReady();
    fake.on('applications.update', serverError);
    renderPage();
    await press('I applied');

    // The snackbar's announced copy: no dialog is open to show it in.
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(statusShown()).toBe('Saved');
    expect(await action('I applied')).toBeDefined();
  });
});

describe('NextStep: I already applied', () => {
  const open = async () => {
    await press('I already applied');

    const dialog = await screen.findByRole('dialog', { name: 'When did you apply?' });

    return { dialog, field: within(dialog).getByLabelText('Applied on') };
  };

  const save = (dialog: HTMLElement) =>
    userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

  const setDay = async (field: HTMLElement, day: string) => {
    await userEvent.clear(field);
    await userEvent.type(field, day);
  };

  it('opens on today, which sends no date', async () => {
    seedReady();
    renderPage();
    await opened();

    const { dialog, field } = await open();

    expect(field).toHaveProperty('value', '2026-12-10');
    await save(dialog);

    await closed('dialog', 'When did you apply?');
    expect(sent()).toEqual([{ status: 'applied' }]);
    await expectHeadingFocused();
  });

  it.each(['2026-11-20', '2000-01-02'])('sends noon of %s in the user’s time zone', async (day) => {
    seedReady();
    renderPage();

    const { dialog, field } = await open();

    await setDay(field, day);
    await save(dialog);

    await closed('dialog', 'When did you apply?');
    // Los Angeles is 8 hours behind UTC on each.
    expect(sent()).toEqual([{ status: 'applied', appliedAt: new Date(`${day}T20:00:00.000Z`) }]);
    expect(await screen.findByText(/^Applied \d/)).toBeDefined();
  });

  it.each([
    ['', 'Enter the day you applied.'],
    ['2000-01-01', `Enter a day from ${new Date(2000, 0, 2).toLocaleDateString()} on.`],
    ['2026-12-11', 'Enter a day no later than today.'],
  ])('refuses "%s", sending nothing, until it’s changed', async (day, problem) => {
    seedReady();
    renderPage();

    const { dialog, field } = await open();

    await userEvent.clear(field);

    if (day) await userEvent.type(field, day);

    // Judged only once it's submitted.
    expect(within(dialog).queryByText(problem)).toBeNull();
    await save(dialog);

    expect(within(dialog).getByText(problem)).toBeDefined();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(sent()).toEqual([]);

    await setDay(field, '2026-12-01');
    expect(within(dialog).queryByText(problem)).toBeNull();
  });

  it('warns inside the dialog while Suggestions wait, without a second question', async () => {
    const persona = seedReady();

    renderPage();
    await action('I already applied');
    // Suggested since the page read its Documents: the dialog reads them again.
    seedWaiting(persona.id, 2);

    const { dialog } = await open();

    expect(
      await within(dialog).findByText(
        '2 suggestions haven’t been reviewed. Applying deletes them.',
      ),
    ).toBeDefined();
    await save(dialog);
    await closed('dialog', 'When did you apply?');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(sent()).toEqual([{ status: 'applied' }]);
  });

  it('warns from the list it has while it reads the Suggestions again', async () => {
    const persona = seedReady();

    seedWaiting(persona.id, 2);
    renderPage();
    await action('I already applied');

    const release = fake.hold('applications.listDocuments');
    const { dialog } = await open();

    expect(
      within(dialog).getByText('2 suggestions haven’t been reviewed. Applying deletes them.'),
    ).toBeDefined();
    release();
  });

  it('says Suggestions may wait when they can’t be read', async () => {
    seedReady();
    renderPage();
    await action('I already applied');
    fake.on('applications.listDocuments', serverError);

    const { dialog } = await open();

    expect(
      await within(dialog).findByText(
        'Suggestions may be waiting for review. Applying deletes them.',
      ),
    ).toBeDefined();
  });

  it('stays open with why it failed', async () => {
    seedReady();
    fake.on('applications.update', serverError);
    renderPage();

    const { dialog } = await open();

    await save(dialog);
    expect((await within(dialog).findByText(/^Something went wrong/)).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(stored()?.status).toBe('saved');
  });

  it('stays open when the step becomes another, then sends focus to the heading', async () => {
    seedReady();
    const { queryClient } = renderPage();

    await opened();
    const { dialog } = await open();

    // Its Persona cleared in another tab: the step is now to pick one.
    fake.changeApplication(ACME_ID, { personaId: null });
    await act(() => queryClient.invalidateQueries({ queryKey: applicationsQueryKey }));

    const behind = screen.getByRole('region', { name: 'Next step', hidden: true });

    await waitFor(() => expect(behind.textContent).not.toContain('Ready to send'));
    expect(screen.getByRole('dialog', { name: 'When did you apply?' })).toBe(dialog);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await closed('dialog', 'When did you apply?');
    // The new step has an I already applied too, but it isn't the button that opened this one.
    await expectHeadingFocused();
  });
});

describe('NextStep: interviewing', () => {
  const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

  it('rates the finished Round, naming the next one, then prepares for it', async () => {
    seedSent();
    fake.seedRound(ACME_ID, { interviewType: 'recruiter_screen', startsAt: at(-24) });

    const next = fake.seedRound(ACME_ID, { interviewType: 'coding', startsAt: at(24) });

    renderPage();
    await opened();

    expect(await within(await step()).findByText('How did Recruiter screen 1 go?')).toBeDefined();
    expect((await step()).textContent).toContain('Next: Coding 1, ');

    const link = within(await step()).getByRole('link', { name: 'Go to its prep' });

    expect(link.getAttribute('href')).toBe(`#prep-${next.id}`);
    await userEvent.click(link);
    expect(document.activeElement).toBe(document.getElementById(`prep-${next.id}`));

    await press('Rate Recruiter screen 1');

    const dialog = await screen.findByRole('alertdialog', { name: /Recruiter screen 1/ });

    await userEvent.type(within(dialog).getByRole('textbox'), 'Went well');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await closed('alertdialog', /Recruiter screen 1/);
    expect(await action('Prepare for Coding 1')).toBeDefined();
    await expectHeadingFocused();

    await press('Prepare for Coding 1');
    expect(document.activeElement).toBe(document.getElementById(`prep-${next.id}`));
  });

  it('says how far the next Round’s Prep is', async () => {
    seedSent();
    fake.seedRound(ACME_ID, { startsAt: at(-24) });

    const task = (n: number, done: boolean) => ({
      id: `00000000-0000-4000-8000-0000000000c${n}`,
      title: `Task ${n}`,
      skillId: null,
      completedAt: done ? NOW : null,
    });

    fake.seedRound(ACME_ID, {
      startsAt: at(24),
      prepTasks: [task(1, true), task(2, false), task(3, false)],
    });
    renderPage();

    await waitFor(async () => expect((await step()).textContent).toContain('Prep 1 of 3 done'));
  });

  it('moves on once the Round it prepares for is finished, while the page stays open', async () => {
    seedSent();
    fake.seedRound(ACME_ID, {
      interviewType: 'coding',
      startsAt: at(-1),
      durationMinutes: 61,
    });
    renderPage();
    expect(await action('Prepare for Coding 1')).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(await action('Rate Coding 1')).toBeDefined();
  });

  it('adds a Round, and prepares for it', async () => {
    seedSent('applied');
    renderPage();
    await opened();
    await press('Add round');

    const dialog = await screen.findByRole('dialog', { name: 'Add a round' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add round' }));
    await closed('dialog', 'Add a round');
    expect(await action('Prepare for Recruiter screen 1')).toBeDefined();
    await expectHeadingFocused();
  });

  it.each([
    ['I got an offer', 'interviewing', 'offer', 'Offer'],
    ['I was rejected', 'applied', 'rejected', 'Rejected'],
    ['Accept', 'offer', 'accepted', 'Accepted'],
    ['Decline', 'offer', 'withdrawn', 'Withdrawn'],
  ] as const)('%s on an Application that’s %s sets %s', async (name, from, to, label) => {
    seedSent(from);
    renderPage();
    await opened();
    await press(name);

    await waitFor(() => expect(statusShown()).toBe(label));
    expect(fake.received('applications.update')).toEqual([
      { status: to, timeZone: 'America/Los_Angeles' },
    ]);
    await expectHeadingFocused();
  });

  it.each(['accepted', 'rejected', 'withdrawn'] as const)(
    'shows no step for an Application that’s %s',
    async (status) => {
      seedSent(status);
      renderPage();
      await opened();

      expect(screen.queryByRole('region', { name: 'Next step' })).toBeNull();
    },
  );
});
