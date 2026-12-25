import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APPLICATION_STATUSES, MAX_JOB_DESCRIPTION } from '@roundtable/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { applicationsQueryKey, jobDescriptionQueryKey } from './queries';
import { openMore } from './testing';
import { signedInPages } from './testing-pages';

// The Job description on the application's page, through the real typed client and the in-memory
// API, signed in as Ada inside AuthGate, as in the app.
const fake = setUpFakeApi();

const { modules, ApplicationPage } = signedInPages();

const ACME_ID = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  fake.seedApplication({ id: ACME_ID, status: 'interviewing' });
});

/** The application's page with More open, which holds the section, in a cache the test can look into. */
const renderPage = async () => {
  const { AuthGate, SnackbarProvider, createSnackbars } = modules();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createTestRouter(<ApplicationPage applicationId={ACME_ID} />, '/elsewhere');

  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  await openMore();
  await screen.findByRole('region', { name: 'Job description' });

  return queryClient;
};

const section = () => screen.getByRole('region', { name: 'Job description' });

/** How many times the page asked `endpoint`. */
const asked = (endpoint: string) =>
  fake.calls().filter((call) => call.endpoint === endpoint).length;

/** Presses Add or Edit, once the section has loaded, and returns the dialog it opens. */
const openDialog = async (button: 'Add' | 'Edit') => {
  await userEvent.click(
    await within(section()).findByRole('button', { name: `${button} job description` }),
  );

  return screen.findByRole('dialog', { name: 'Job description' });
};

const field = (dialog: HTMLElement) =>
  within(dialog).getByRole('textbox', { name: 'Job description' });

/** Submits the dialog's form the way Enter in a field would, whatever its buttons allow. */
const submit = (dialog: HTMLElement) => {
  const form = field(dialog).closest('form');

  if (!form) throw new Error('The Job description field is not inside a form');

  fireEvent.submit(form);
};

/** What a text field holds. */
const valueOf = (element: HTMLElement) =>
  element instanceof HTMLTextAreaElement ? element.value : undefined;

describe('JobDescription', () => {
  it('sits in More below its fields and above the cover letter, saying there is none yet', async () => {
    await renderPage();

    expect(await within(section()).findByText('No job description yet.')).toBeDefined();

    const button = within(section()).getByRole('button', { name: 'Add job description' });

    expect(button.textContent).toBe('Add');

    const follows = (before: Node, after: Node) =>
      (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

    expect(follows(screen.getByText('Job link'), section())).toBe(true);
    expect(follows(section(), screen.getByRole('region', { name: 'Cover letter' }))).toBe(true);
  });

  it('shows the text with its line breaks, and Edit', async () => {
    fake.seedJobDescription(ACME_ID, 'We’re hiring.\n\nRemote, full time.');
    await renderPage();

    const shown = await within(section()).findByText(/We’re hiring/);

    expect(shown.textContent).toBe('We’re hiring.\n\nRemote, full time.');
    expect(within(section()).queryByText('No job description yet.')).toBeNull();
    expect(
      within(section()).getByRole('button', { name: 'Edit job description' }).textContent,
    ).toBe('Edit');
  });

  it('says "Saved by Claude" beside the heading when Claude saved it', async () => {
    fake.seedJobDescription(ACME_ID, 'We’re hiring.', true);
    await renderPage();

    await within(section()).findByText('We’re hiring.');

    const chip = within(section()).getByText('Saved by Claude');
    const heading = within(section()).getByRole('heading', { name: 'Job description' });

    // Beside the heading: in the same row, right after it.
    expect(heading.nextElementSibling?.contains(chip)).toBe(true);
  });

  it('says nothing of Claude when the user saved it', async () => {
    fake.seedJobDescription(ACME_ID, 'We’re hiring.');
    await renderPage();

    await within(section()).findByText('We’re hiring.');

    expect(within(section()).queryByText('Saved by Claude')).toBeNull();
  });

  it('takes "Saved by Claude" away once the user saves the text themselves', async () => {
    fake.seedJobDescription(ACME_ID, 'We’re hiring.', true);
    await renderPage();

    await within(section()).findByText('Saved by Claude');

    const dialog = await openDialog('Edit');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(within(section()).queryByText('Saved by Claude')).toBeNull();
    expect(within(section()).getByText('We’re hiring.')).toBeDefined();
  });

  it('shows text that looks like HTML as text', async () => {
    fake.seedJobDescription(ACME_ID, '<b>Bold</b> claims');
    await renderPage();

    expect(await within(section()).findByText('<b>Bold</b> claims')).toBeDefined();
  });

  it('reads Loading… and offers no button until the Job description comes', async () => {
    const release = fake.hold('applications.getJobDescription');
    await renderPage();

    expect(within(section()).getByText('Loading…')).toBeDefined();
    expect(within(section()).queryByRole('button')).toBeNull();

    release();
    expect(
      await within(section()).findByRole('button', { name: 'Add job description' }),
    ).toBeDefined();
  });

  it('says why when the Job description can’t be loaded', async () => {
    fake.on('applications.getJobDescription', serverError);
    await renderPage();

    expect((await within(section()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(within(section()).queryByRole('button')).toBeNull();
  });

  it.each(APPLICATION_STATUSES)('is the same for a %s Application', async (status) => {
    fake.changeApplication(ACME_ID, { status, appliedAt: status === 'saved' ? null : new Date() });
    await renderPage();

    expect(await within(section()).findByText('No job description yet.')).toBeDefined();
    expect(within(section()).getByRole('button', { name: 'Add job description' })).toBeDefined();
  });

  it('adds one, closes, shows it, and puts focus back on the button, now Edit', async () => {
    const queryClient = await renderPage();

    // The list, as if it had been opened before.
    queryClient.setQueryData(applicationsQueryKey, []);

    const dialog = await openDialog('Add');

    expect(valueOf(field(dialog))).toBe('');
    await userEvent.type(field(dialog), 'Backend engineer{Enter}Remote');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.received('applications.putJobDescription')).toEqual([
      { text: 'Backend engineer\nRemote' },
    ]);

    const shown = await within(section()).findByText(/Backend engineer/);

    expect(shown.textContent).toBe('Backend engineer\nRemote');

    const button = within(section()).getByRole('button', { name: 'Edit job description' });

    await waitFor(() => expect(document.activeElement).toBe(button));
    // The response is the section's data: it isn't asked again.
    expect(asked('applications.getJobDescription')).toBe(1);
    // A save changes `updatedAt`: the list and the Application, exactly, not its Rounds.
    expect(queryClient.getQueryState(applicationsQueryKey)?.isInvalidated).toBe(true);
    await waitFor(() => expect(asked('applications.get')).toBe(2));
    expect(asked('applications.listRounds')).toBe(1);
  });

  it('edits one, opening on its text', async () => {
    fake.seedJobDescription(ACME_ID, 'Old posting');
    await renderPage();

    const dialog = await openDialog('Edit');

    expect(valueOf(field(dialog))).toBe('Old posting');
    await userEvent.clear(field(dialog));
    await userEvent.type(field(dialog), 'New posting');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(section()).findByText('New posting')).toBeDefined();
    expect(within(section()).queryByText('Old posting')).toBeNull();
  });

  it('sends a paste trimmed of its surrounding whitespace and line breaks', async () => {
    await renderPage();

    const dialog = await openDialog('Add');

    await userEvent.click(field(dialog));
    await userEvent.paste('\n\n  We’re hiring…\n');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.received('applications.putJobDescription')).toEqual([{ text: 'We’re hiring…' }]);

    const shown = await within(section()).findByText(/hiring/);

    expect(shown.textContent).toBe('We’re hiring…');
  });

  it('clears it when saved empty', async () => {
    fake.seedJobDescription(ACME_ID, 'Old posting');
    await renderPage();

    const dialog = await openDialog('Edit');

    await userEvent.clear(field(dialog));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(section()).findByText('No job description yet.')).toBeDefined();
    expect(fake.received('applications.putJobDescription')).toEqual([{ text: '' }]);
    expect(within(section()).queryByText('Old posting')).toBeNull();
    expect(within(section()).getByRole('button', { name: 'Add job description' })).toBeDefined();
  });

  it('refuses a paste over the limit, and gives the limit', async () => {
    await renderPage();

    const dialog = await openDialog('Add');

    expect(within(dialog).getByText('Up to 20,000 characters.')).toBeDefined();

    await userEvent.click(field(dialog));
    await userEvent.paste('x'.repeat(21034));

    expect(
      within(dialog).getByText(
        'The job description is 21,034 characters; it can be at most 20,000.',
      ),
    ).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('isn’t too long when only its surrounding whitespace is over the limit', async () => {
    await renderPage();

    const dialog = await openDialog('Add');
    const text = 'x'.repeat(MAX_JOB_DESCRIPTION);

    await userEvent.click(field(dialog));
    await userEvent.paste(`  ${text}\n`);

    expect(within(dialog).queryByText(/The job description is/)).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.received('applications.putJobDescription')).toEqual([{ text }]),
    );
  });

  it('closes on Cancel and on Escape without saving', async () => {
    fake.seedJobDescription(ACME_ID, 'Old posting');
    await renderPage();

    let dialog = await openDialog('Edit');

    await userEvent.type(field(dialog), ' changed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    dialog = await openDialog('Edit');
    expect(valueOf(field(dialog))).toBe('Old posting');
    await userEvent.type(field(dialog), ' changed');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(fake.received('applications.putJobDescription')).toEqual([]);
    expect(within(section()).getByText('Old posting')).toBeDefined();
  });

  it('stays open with why a save failed, keeping what was typed', async () => {
    fake.on('applications.putJobDescription', serverError);
    await renderPage();

    const dialog = await openDialog('Add');

    await userEvent.type(field(dialog), 'Backend engineer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await within(dialog).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
    expect(valueOf(field(dialog))).toBe('Backend engineer');

    // Behind the open dialog, hidden from screen readers while it's open, nothing changed.
    const behind = screen.getByRole('region', { name: 'Job description', hidden: true });

    expect(within(behind).getByText('No job description yet.')).toBeDefined();
  });

  it('says in the dialog what the Job description is for, read out with its title', async () => {
    await renderPage();

    const dialog = await openDialog('Add');
    const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

    expect(description?.textContent).toBe(
      'The posting’s text, kept here once it’s taken down. Clear it to remove it.',
    );
  });

  it('sends nothing when its form is submitted with text over the limit', async () => {
    await renderPage();

    const dialog = await openDialog('Add');

    await userEvent.click(field(dialog));
    await userEvent.paste('x'.repeat(MAX_JOB_DESCRIPTION + 1));
    submit(dialog);

    // Something that is sent would close the dialog: let it answer first.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.received('applications.putJobDescription')).toEqual([]);
  });

  it('sends a save once, though its form is submitted again while it’s on its way', async () => {
    const release = fake.hold('applications.putJobDescription');

    await renderPage();

    const dialog = await openDialog('Add');

    await userEvent.type(field(dialog), 'Backend engineer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(
        true,
      ),
    );
    submit(dialog);

    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.received('applications.putJobDescription')).toEqual([{ text: 'Backend engineer' }]);
  });

  it('keeps the dialog and what was typed while the Job description is asked again from scratch', async () => {
    fake.seedJobDescription(ACME_ID, 'Old posting');

    const queryClient = await renderPage();
    const dialog = await openDialog('Edit');

    await userEvent.type(field(dialog), ' changed');

    // As when the cache is cleared (a session that ends): the section has no data for a while.
    const release = fake.hold('applications.getJobDescription');

    let reset = Promise.resolve();

    act(() => {
      reset = queryClient.resetQueries({ queryKey: jobDescriptionQueryKey(ACME_ID) });
    });

    const behind = screen.getByRole('region', { name: 'Job description', hidden: true });

    expect(await within(behind).findByText('Loading…')).toBeDefined();
    expect(valueOf(field(dialog))).toBe('Old posting changed');

    release();
    await reset;
    expect(await within(behind).findByText('Old posting')).toBeDefined();
    expect(valueOf(field(dialog))).toBe('Old posting changed');
  });
});
