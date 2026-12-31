import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InterviewType, Round } from '@roundtable/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi, subskillNode, treeNode } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { statusShown } from './testing';
import { signedInPages } from './testing-pages';

// The page calls the real typed client, answered by the in-memory API, which keeps one applied
// application and its Rounds. It infers nothing: a test that needs an inferred Outcome, or the
// move to interviewing, makes it in an override, as the API would. Signed in as Ada inside
// AuthGate, as in the app.
const fake = setUpFakeApi();

const { modules, ApplicationPage, AgendaPage } = signedInPages();

const ACME_ID = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  fake.seedApplication({ id: ACME_ID, status: 'applied' });
});

const roundId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Round `n` of `interviewType`, with the fields a test cares about; a start as ISO 8601. */
const round = (
  n: number,
  interviewType: InterviewType,
  { startsAt, ...fields }: Partial<Omit<Round, 'startsAt'>> & { startsAt?: string } = {},
): Partial<Round> => ({
  ...fields,
  id: roundId(n),
  interviewType,
  startsAt: startsAt === undefined ? null : new Date(startsAt),
});

/** Gives Acme these Rounds, in the order they were added. */
const seed = (...rounds: Partial<Round>[]) => {
  for (const fields of rounds) fake.seedRound(ACME_ID, fields);
};

/** Acme's Rounds, as the fake holds them. */
const stored = () => fake.rounds(ACME_ID);

/** The Rounds the page added, without the time zone it sent with each. */
const added = () =>
  fake.received('applications.createRound').map((payload) => {
    const { timeZone: _, ...body } = payload;

    return body;
  });

/** What Edit round sent. */
const updated = () => fake.received('applications.updateRound');

/** The schedules Edit round sent, without the type and Skills sent with each. */
const scheduled = () =>
  updated().map((payload) => {
    const { interviewType: _, skillIds: __, ...when } = payload;

    return when;
  });

const ratings = () => fake.received('applications.rateRound');

const outcomes = () => fake.received('applications.setRoundOutcome');

const renderPage = async () => {
  const { AuthGate, SnackbarProvider } = modules();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createTestRouter(<ApplicationPage applicationId={ACME_ID} />, '/elsewhere');

  // The shell mounts the snackbars around every page; the page's Persona picker confirms in one.
  render(
    <SnackbarProvider dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  await screen.findByRole('heading', { name: 'Rounds' });
};

/** Formatted dates' narrow spaces become plain. */
const plain = (text: string | null | undefined) => text?.replace(/\s+/g, ' ');

/** The Rounds' items in the list, in order: only the Rounds, though each holds a list of its Tags. */
const items = async () => {
  const list = await screen.findByRole('list', { name: 'Rounds' });

  return within(list)
    .getAllByRole('listitem')
    .filter((item) => item.parentElement === list);
};

/** A listed Round's name, as its heading says it: `Coding 2`. */
const nameOf = (item: HTMLElement) =>
  plain(within(item).getByRole('heading', { level: 4 }).textContent) ?? '';

const roundsButtons = (open: boolean) =>
  within(roundsRegion()).queryAllByRole('button', { expanded: open });

/** Opens every Round listed, and every part of each, for tests of what's in them. */
const openAll = async () => {
  await items();

  for (let [closed] = roundsButtons(false); closed; [closed] = roundsButtons(false)) {
    await userEvent.click(closed);
  }
};

/** The page with every Round and every part of it open. */
const renderOpened = async () => {
  await renderPage();
  await openAll();
};

/** The Rounds as the page names them (their type and which of that type), in order. */
const listed = async () => (await items()).map(nameOf);

/** The name a listed Round shows. */
const nameShown = (item: HTMLElement) => within(item).getByRole('heading', { level: 4 });

/** Where a Round's Tags are shown and added, e.g. `tagsGroup('Coding 1')`. */
const tagsGroup = (name: string) => screen.getByRole('group', { name: `${name} tags` });

/** The Tags a Round shows, in order. */
const tagsShown = (name: string) =>
  within(tagsGroup(name))
    .queryAllByRole('listitem')
    .map((item) => item.textContent);

const addTag = async (name: string, tag: string) => {
  const group = tagsGroup(name);

  await userEvent.type(within(group).getByRole('textbox', { name: 'Tag' }), tag);
  await userEvent.click(within(group).getByRole('button', { name: 'Add tag' }));
};

/** The button beside the Rounds heading that opens the Add round dialog. */
const addOpener = () => within(roundsRegion()).getByRole('button', { name: 'Add round' });

/** Opens the Add round dialog, once focus has moved into it. */
const openAddDialog = async () => {
  await userEvent.click(addOpener());
  const dialog = await screen.findByRole('dialog', { name: 'Add a round' });

  // Base UI moves focus in on the next frame.
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

  return dialog;
};

/** The dialog's own Add round: while it's open, the opener beside the heading has the name too. */
const addButtonIn = (dialog: HTMLElement) =>
  within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Add round' });

const pickType = async (dialog: HTMLElement, type: string) => {
  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Interview type' }));
  await userEvent.click(await screen.findByRole('option', { name: type }));
};

const addRound = async (type: string) => {
  const dialog = await openAddDialog();

  await pickType(dialog, type);
  await userEvent.click(addButtonIn(dialog));
};

/** Waits for the Add round dialog to close. */
const addDialogClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a round' })).toBeNull());

/**
 * The polite snackbar's text: the only other dialog, hidden from assistive tech until the user
 * moves into the notifications (see Snackbar.test.tsx).
 */
const confirmation = async () => (await screen.findByRole('dialog', { hidden: true })).textContent;

/** When each listed Round is, as the list shows it under its name. */
const whenListed = async () =>
  (await items()).map((item) =>
    plain(nameShown(item).nextElementSibling?.firstElementChild?.textContent),
  );

/** Picks how a Round is scheduled, in the Add round dialog or the edit dialog. */
const pickWhen = async (scope: HTMLElement, label: string) => {
  await userEvent.click(within(scope).getByRole('combobox', { name: 'When' }));
  await userEvent.click(await screen.findByRole('option', { name: label }));
};

/** Sets a date or time field the way the browser's picker does: the whole value at once. */
const fill = (scope: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });

/** Opens Edit round for the Round named `name`, once focus has moved into it. */
const openEditDialog = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name: `Edit round ${name}` }));
  const dialog = await screen.findByRole('dialog', { name: `Edit ${name}` });

  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

  return dialog;
};

/** Waits for Edit round to close. */
const editDialogClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog', { name: /^Edit / })).toBeNull());

/** The page's Rounds section. */
const roundsRegion = () => screen.getByRole('region', { name: 'Rounds' });

const openDeleteDialog = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name: `Delete ${name}` }));
  const dialog = await screen.findByRole('alertdialog', { name: 'Delete round?' });

  // Base UI moves focus in on the next frame.
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

  return dialog;
};

describe('Rounds on an application’s page', () => {
  it('says there are none yet', async () => {
    await renderPage();

    expect(await screen.findByText('No rounds yet.')).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Rounds' })).toBeNull();
  });

  it('names each Round by its type and which of that type it is, the latest first', async () => {
    seed(
      round(1, 'coding'),
      round(2, 'take_home'),
      round(3, 'coding'),
      round(4, 'behavioral'),
      round(5, 'coding'),
    );
    await renderPage();

    expect(await listed()).toEqual([
      'Coding 3',
      'Behavioral 1',
      'Coding 2',
      'Take-home 1',
      'Coding 1',
    ]);
    expect((await items()).map((item) => nameShown(item).textContent)).toEqual(await listed());
  });

  it('names a Round of either Interview type added last (ADR-0137)', async () => {
    seed(round(1, 'algorithms'), round(2, 'low_level_design'), round(3, 'algorithms'));
    await renderPage();

    expect(await listed()).toEqual(['Algorithms 2', 'Low-level design 1', 'Algorithms 1']);
  });

  it('offers every Interview type, in the fixed order', async () => {
    await renderPage();

    const dialog = await openAddDialog();

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Interview type' }));

    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);

    expect(options).toEqual([
      'Recruiter screen',
      'Hiring manager',
      'Coding',
      'Algorithms',
      'Low-level design',
      'System design',
      'Behavioral',
      'Take-home',
      'Presentation',
      'Other',
    ]);
  });

  it('adds a Round of either new Interview type', async () => {
    await renderPage();
    await addRound('Low-level design');

    expect(added().map(({ interviewType }) => interviewType)).toEqual(['low_level_design']);
  });

  it('adds a Round of the picked type to the list', async () => {
    await renderPage();
    await addRound('Coding');

    await waitFor(async () => expect(await listed()).toEqual(['Coding 1']));
    expect(added()).toEqual([{ interviewType: 'coding' }]);
    expect(screen.queryByText('No rounds yet.')).toBeNull();
  });

  it('adds a Recruiter screen when the type isn’t changed', async () => {
    await renderPage();

    const dialog = await openAddDialog();

    expect(within(dialog).getByRole('combobox', { name: 'Interview type' }).textContent).toBe(
      'Recruiter screen',
    );
    await userEvent.click(addButtonIn(dialog));

    await waitFor(async () => expect(await listed()).toEqual(['Recruiter screen 1']));
  });

  it('opens the Add round dialog from beside the Rounds heading, with no form on the page', async () => {
    await renderPage();

    expect(roundsRegion().querySelector('form')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Interview type' })).toBeNull();

    const dialog = await openAddDialog();

    expect(within(dialog).getByRole('combobox', { name: 'Interview type' })).toBeDefined();
    expect(within(dialog).getByRole('combobox', { name: 'When' }).textContent).toBe(
      'Not scheduled yet',
    );
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDefined();
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('closes once the Round is added, listing it, returning focus and saying so', async () => {
    await renderPage();
    await addRound('Coding');

    await addDialogClosed();
    // The dialog closes only once the list has been asked again, so the Round is already there.
    expect((await items()).map(nameOf)).toEqual(['Coding 1']);
    await waitFor(() => expect(document.activeElement).toBe(addOpener()));

    const said = await confirmation();

    expect(said).toContain('Round added.');
    expect(said).not.toContain('Coding');
  });

  it('disables both buttons while the Round is being added, and stays open on Escape', async () => {
    const release = fake.hold('applications.createRound');
    await renderPage();

    const dialog = await openAddDialog();

    await userEvent.click(addButtonIn(dialog));
    await waitFor(() => expect(addButtonIn(dialog).disabled).toBe(true));
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
      true,
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Add a round' })).toBe(dialog);

    release();

    await addDialogClosed();
    expect(await listed()).toEqual(['Recruiter screen 1']);
  });

  it.each([
    ['Cancel', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('closes on %s, adding nothing and returning focus', async (_name, close) => {
    await renderPage();

    const dialog = await openAddDialog();

    await pickType(dialog, 'Coding');
    await close();

    await addDialogClosed();
    expect(added()).toEqual([]);
    expect(screen.getByText('No rounds yet.')).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(addOpener()));
  });

  it('shows the application as interviewing once its first Round is added', async () => {
    // The API moves an applied application to interviewing with its first Round.
    fake.on('applications.createRound', () => {
      fake.changeApplication(ACME_ID, { status: 'interviewing' });

      return undefined;
    });
    await renderPage();
    expect(statusShown()).toBe('Applied');

    await addRound('Behavioral');

    await waitFor(() => expect(statusShown()).toBe('Interviewing'));
  });

  it('shows why a Round couldn’t be added', async () => {
    fake.on('applications.createRound', serverError);
    await renderPage();
    await addRound('Coding');

    const dialog = screen.getByRole('dialog', { name: 'Add a round' });

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    // Still open, with the fields as chosen.
    expect(within(dialog).getByRole('combobox', { name: 'Interview type' }).textContent).toBe(
      'Coding',
    );
    expect(screen.getByText('No rounds yet.')).toBeDefined();
  });

  it('deletes a Round after confirming, naming it in the dialog', async () => {
    seed(round(1, 'coding'), round(2, 'behavioral'));
    await renderOpened();

    const dialog = await openDeleteDialog('Behavioral 1');

    expect(dialog.textContent).toContain('Behavioral 1 will be deleted.');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(await listed()).toEqual(['Coding 1']);
    expect(stored().map((r) => r.id)).toEqual([roundId(1)]);
  });

  it('keeps the Round when the user cancels', async () => {
    seed(round(1, 'coding'));
    await renderPage();

    const dialog = await openDeleteDialog('Coding 1');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(stored()).toHaveLength(1);
    expect(await listed()).toEqual(['Coding 1']);
  });

  it('closes the dialog when the Round was already deleted elsewhere', async () => {
    seed(round(1, 'coding'));
    await renderPage();

    const dialog = await openDeleteDialog('Coding 1');

    fake.removeRound(roundId(1));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(await screen.findByText('No rounds yet.')).toBeDefined();
  });

  it('keeps the dialog open with the error inside when the delete fails', async () => {
    seed(round(1, 'coding'));
    await renderPage();

    const dialog = await openDeleteDialog('Coding 1');

    fake.on('applications.deleteRound', serverError);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('alertdialog')).toBe(dialog);
  });

  it('closes the delete dialog with Escape, keeping the Round', async () => {
    seed(round(1, 'coding'));
    await renderPage();
    await openDeleteDialog('Coding 1');

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(stored()).toHaveLength(1);
    expect(await listed()).toEqual(['Coding 1']);
  });

  it('shows the Rounds are loading until the server answers', async () => {
    const release = fake.hold('applications.listRounds');
    await renderPage();

    expect(within(roundsRegion()).getByText('Loading rounds…')).toBeDefined();

    release();

    expect(await within(roundsRegion()).findByText('No rounds yet.')).toBeDefined();
    expect(within(roundsRegion()).queryByText('Loading rounds…')).toBeNull();
  });

  it('says why the Rounds couldn’t be loaded', async () => {
    fake.on('applications.listRounds', serverError);
    await renderPage();

    expect((await within(roundsRegion()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(within(roundsRegion()).queryByText('Loading rounds…')).toBeNull();
  });

  it('adds a Round without the browser submitting the form and leaving the page', async () => {
    await renderPage();

    const before = window.location.href;
    const { form } = addButtonIn(await openAddDialog());

    // `fireEvent` returns false when the page cancelled the browser's own handling of the event.
    expect(form && fireEvent.submit(form)).toBe(false);
    await waitFor(async () => expect(await listed()).toEqual(['Recruiter screen 1']));
    expect(window.location.href).toBe(before);
  });
});

const tagField = (name: string) =>
  within(tagsGroup(name)).getByRole<HTMLInputElement>('textbox', { name: 'Tag' });

describe('Tags on a Round', () => {
  it('shows a Round’s Tags in order', async () => {
    seed(round(1, 'coding', { tags: ['React', 'SQL'] }), round(2, 'behavioral'));
    await renderOpened();
    await listed();

    expect(tagsShown('Coding 1')).toEqual(['React', 'SQL']);
    expect(tagsShown('Behavioral 1')).toEqual([]);
  });

  it('adds a Tag to that Round only, and empties the field', async () => {
    seed(round(1, 'coding', { tags: ['React'] }), round(2, 'behavioral'));
    await renderOpened();
    await listed();
    await addTag('Coding 1', 'live debugging');

    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['React', 'live debugging']));
    expect(tagsShown('Behavioral 1')).toEqual([]);
    expect(tagField('Coding 1').value).toBe('');
  });

  it('adds a Tag with Enter', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();
    await userEvent.type(tagField('Coding 1'), 'SQL[Enter]');

    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['SQL']));
  });

  it('removes a Tag', async () => {
    seed(round(1, 'coding', { tags: ['React', 'SQL', 'Go'] }));
    await renderOpened();
    await listed();
    await userEvent.click(
      within(tagsGroup('Coding 1')).getByRole('button', { name: 'Remove SQL' }),
    );

    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['React', 'Go']));
    expect(stored()[0]?.tags).toEqual(['React', 'Go']);
  });

  it('keeps one Tag when the same one is added in another case or with spaces', async () => {
    seed(round(1, 'coding', { tags: ['SQL'] }));
    await renderOpened();
    await listed();
    await addTag('Coding 1', '  sql ');

    await waitFor(() => expect(tagField('Coding 1').value).toBe(''));
    expect(tagsShown('Coding 1')).toEqual(['SQL']);
    expect(stored()[0]?.tags).toEqual(['SQL']);
  });

  it('says why a blank Tag isn’t added', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();
    await addTag('Coding 1', '   ');

    expect(await within(tagsGroup('Coding 1')).findByText('Enter a tag.')).toBeDefined();
    expect(fake.received('applications.addTag')).toEqual([]);
    expect(tagField('Coding 1').getAttribute('aria-invalid')).toBe('true');
    expect(tagsShown('Coding 1')).toEqual([]);
  });

  it('says why a Tag over 40 characters isn’t added', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();
    await addTag('Coding 1', `  ${'x'.repeat(40)}  `);
    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['x'.repeat(40)]));

    await addTag('Coding 1', 'y'.repeat(41));

    expect(
      await within(tagsGroup('Coding 1')).findByText('A tag can be at most 40 characters.'),
    ).toBeDefined();
    expect(tagsShown('Coding 1')).toEqual(['x'.repeat(40)]);
  });

  it('says why an eleventh Tag isn’t added, keeping what was typed', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `tag ${i + 1}`);

    seed(round(1, 'coding', { tags: ten }));
    await renderOpened();
    await listed();
    await addTag('Coding 1', 'one more');

    expect(
      await within(tagsGroup('Coding 1')).findByText('A round can have at most 10 tags.'),
    ).toBeDefined();
    expect(tagField('Coding 1').value).toBe('one more');
    expect(tagsShown('Coding 1')).toEqual(ten);
  });

  it('clears the message once the user types again', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();
    await addTag('Coding 1', ' ');
    await within(tagsGroup('Coding 1')).findByText('Enter a tag.');
    await userEvent.type(tagField('Coding 1'), 'R');

    expect(within(tagsGroup('Coding 1')).queryByText('Enter a tag.')).toBeNull();
  });

  it('says why a Tag couldn’t be removed', async () => {
    seed(round(1, 'coding', { tags: ['React'] }));
    await renderOpened();
    await listed();

    fake.on('applications.removeTag', serverError);
    await userEvent.click(
      within(tagsGroup('Coding 1')).getByRole('button', { name: 'Remove React' }),
    );

    expect((await within(tagsGroup('Coding 1')).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(tagsShown('Coding 1')).toEqual(['React']);
  });

  it('clears a failed removal’s message once the user types and adds a Tag', async () => {
    seed(round(1, 'coding', { tags: ['React'] }));
    await renderOpened();
    await listed();

    fake.on('applications.removeTag', serverError);
    await userEvent.click(
      within(tagsGroup('Coding 1')).getByRole('button', { name: 'Remove React' }),
    );
    await within(tagsGroup('Coding 1')).findByRole('alert');

    fake.off('applications.removeTag');
    await addTag('Coding 1', 'SQL');

    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['React', 'SQL']));
    expect(within(tagsGroup('Coding 1')).queryByRole('alert')).toBeNull();
  });

  it('clears a failed removal’s message once the user types', async () => {
    seed(round(1, 'coding', { tags: ['React'] }));
    await renderOpened();
    await listed();

    fake.on('applications.removeTag', serverError);
    await userEvent.click(
      within(tagsGroup('Coding 1')).getByRole('button', { name: 'Remove React' }),
    );
    await within(tagsGroup('Coding 1')).findByRole('alert');

    await userEvent.type(tagField('Coding 1'), 'S');

    expect(within(tagsGroup('Coding 1')).queryByRole('alert')).toBeNull();
  });

  it('clears a failed removal’s message once a Tag typed before it is added', async () => {
    seed(round(1, 'coding', { tags: ['React'] }));
    await renderOpened();
    await listed();
    await userEvent.type(tagField('Coding 1'), 'SQL');

    fake.on('applications.removeTag', serverError);
    await userEvent.click(
      within(tagsGroup('Coding 1')).getByRole('button', { name: 'Remove React' }),
    );
    await within(tagsGroup('Coding 1')).findByRole('alert');

    await userEvent.click(within(tagsGroup('Coding 1')).getByRole('button', { name: 'Add tag' }));

    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['React', 'SQL']));
    expect(within(tagsGroup('Coding 1')).queryByRole('alert')).toBeNull();
  });

  it('clears why a Tag wasn’t added once the user types again', async () => {
    seed(round(1, 'coding', { tags: Array.from({ length: 10 }, (_, i) => `tag ${i + 1}`) }));
    await renderOpened();
    await listed();
    await addTag('Coding 1', 'one more');
    await within(tagsGroup('Coding 1')).findByText('A round can have at most 10 tags.');

    await userEvent.type(tagField('Coding 1'), '!');

    expect(
      within(tagsGroup('Coding 1')).queryByText('A round can have at most 10 tags.'),
    ).toBeNull();
    expect(tagField('Coding 1').getAttribute('aria-invalid')).not.toBe('true');
  });

  it('shows no list of Tags on a Round without any', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();

    expect(within(tagsGroup('Coding 1')).queryByRole('list', { name: 'Tags' })).toBeNull();
  });

  it('adds a Tag without the browser submitting the form and leaving the page', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();
    await userEvent.type(tagField('Coding 1'), 'SQL');

    const { form } = within(tagsGroup('Coding 1')).getByRole<HTMLButtonElement>('button', {
      name: 'Add tag',
    });

    // `fireEvent` returns false when the page cancelled the browser's own handling of the event.
    expect(form && fireEvent.submit(form)).toBe(false);
    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['SQL']));
  });

  it('reloads only the Rounds after adding or removing a Tag, not the application', async () => {
    seed(round(1, 'coding', { tags: ['React'] }));
    await renderOpened();
    await listed();
    await addTag('Coding 1', 'SQL');
    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['React', 'SQL']));

    await userEvent.click(
      within(tagsGroup('Coding 1')).getByRole('button', { name: 'Remove React' }),
    );
    await waitFor(() => expect(tagsShown('Coding 1')).toEqual(['SQL']));

    expect(fake.calls().filter((call) => call.endpoint === 'applications.get')).toHaveLength(1);
  });
});

// The tests run in America/Los_Angeles (vite.config.ts): UTC−8 on these November dates.
describe('a Round’s schedule', () => {
  it('adds a Round at a local time with a duration, and shows its start and end', async () => {
    await renderPage();

    const dialog = await openAddDialog();

    await pickWhen(dialog, 'At a time');
    fill(dialog, 'Starts', '2026-11-25T10:00');
    fill(dialog, 'Duration (minutes)', '90');
    await userEvent.click(addButtonIn(dialog));

    await waitFor(async () =>
      expect(await whenListed()).toEqual(['Nov 25, 2026, 10:00 – 11:30 AM']),
    );
    expect(added()).toEqual([
      {
        interviewType: 'recruiter_screen',
        startsAt: new Date('2026-11-25T18:00:00.000Z'),
        durationMinutes: 90,
      },
    ]);
  });

  it('adds a Round with a start and no duration, showing just its start', async () => {
    await renderPage();

    const dialog = await openAddDialog();

    await pickWhen(dialog, 'At a time');
    fill(dialog, 'Starts', '2026-11-25T16:30');
    await userEvent.click(addButtonIn(dialog));

    await waitFor(async () => expect(await whenListed()).toEqual(['Nov 25, 2026, 4:30 PM']));
    expect(added()).toEqual([
      { interviewType: 'recruiter_screen', startsAt: new Date('2026-11-26T00:30:00.000Z') },
    ]);
  });

  it('shows a start the server sends in the user’s time zone, a day earlier than UTC', async () => {
    seed(round(1, 'coding', { startsAt: '2026-11-26T01:30:00.000Z', durationMinutes: 45 }));
    await renderPage();

    expect(await whenListed()).toEqual(['Nov 25, 2026, 5:30 – 6:15 PM']);
  });

  it('adds a take-home due on a date, and shows it as due that day', async () => {
    await renderPage();

    const dialog = await openAddDialog();

    await pickType(dialog, 'Take-home');
    await pickWhen(dialog, 'Due by a date');
    fill(dialog, 'Due date', '2026-12-01');
    await userEvent.click(addButtonIn(dialog));

    await waitFor(async () => expect(await whenListed()).toEqual(['Due Dec 1, 2026']));
    expect(added()).toEqual([{ interviewType: 'take_home', dueOn: '2026-12-01' }]);
  });

  it('adds a Round with neither as not scheduled yet', async () => {
    await renderPage();
    await userEvent.click(addButtonIn(await openAddDialog()));

    await waitFor(async () => expect(await whenListed()).toEqual(['Not scheduled yet']));
    expect(added()).toEqual([{ interviewType: 'recruiter_screen' }]);
  });

  it('sends only the picked kind’s fields after switching kinds', async () => {
    await renderPage();

    const dialog = await openAddDialog();

    await pickWhen(dialog, 'At a time');
    fill(dialog, 'Starts', '2026-11-25T10:00');
    await pickWhen(dialog, 'Due by a date');
    fill(dialog, 'Due date', '2026-12-01');
    await userEvent.click(addButtonIn(dialog));

    await waitFor(() =>
      expect(added()).toEqual([{ interviewType: 'recruiter_screen', dueOn: '2026-12-01' }]),
    );
  });

  it.each([
    ['a start time', 'At a time', [], 'Enter the date and time it starts.'],
    ['a due date', 'Due by a date', [], 'Enter the date it’s due.'],
    [
      'a duration under 5 minutes',
      'At a time',
      [
        ['Starts', '2026-11-25T10:00'],
        ['Duration (minutes)', '4'],
      ],
      'The duration is a whole number of minutes, from 5 to 480.',
    ],
    [
      'a duration over 480 minutes',
      'At a time',
      [
        ['Starts', '2026-11-25T10:00'],
        ['Duration (minutes)', '481'],
      ],
      'The duration is a whole number of minutes, from 5 to 480.',
    ],
    [
      'a fractional duration',
      'At a time',
      [
        ['Starts', '2026-11-25T10:00'],
        ['Duration (minutes)', '30.5'],
      ],
      'The duration is a whole number of minutes, from 5 to 480.',
    ],
  ] satisfies [string, string, [string, string][], string][])(
    'says what’s missing without sending anything: %s',
    async (_name, kind, fields, message) => {
      await renderPage();

      const dialog = await openAddDialog();

      await pickWhen(dialog, kind);

      for (const [label, value] of fields) fill(dialog, label, value);
      await userEvent.click(addButtonIn(dialog));

      expect((await within(dialog).findByRole('alert')).textContent).toBe(message);
      expect(screen.getByRole('dialog', { name: 'Add a round' })).toBe(dialog);
      expect(added()).toEqual([]);
    },
  );

  it('accepts the shortest and longest durations', async () => {
    await renderPage();

    for (const [i, minutes] of ['5', '480'].entries()) {
      const dialog = await openAddDialog();

      await pickWhen(dialog, 'At a time');
      fill(dialog, 'Starts', '2026-11-25T10:00');
      fill(dialog, 'Duration (minutes)', minutes);
      await userEvent.click(addButtonIn(dialog));
      await addDialogClosed();
      expect(added()).toHaveLength(i + 1);
    }

    const startsAt = new Date('2026-11-25T18:00:00.000Z');

    expect(added()).toEqual([
      { interviewType: 'recruiter_screen', startsAt, durationMinutes: 5 },
      { interviewType: 'recruiter_screen', startsAt, durationMinutes: 480 },
    ]);
  });

  it('opens the editor with the Round’s schedule filled in', async () => {
    seed(round(1, 'coding', { startsAt: '2026-11-26T01:30:00.000Z', durationMinutes: 45 }));
    await renderPage();

    const dialog = await openEditDialog('Coding 1');

    expect(within(dialog).getByRole('combobox', { name: 'When' }).textContent).toBe('At a time');
    expect(within(dialog).getByLabelText<HTMLInputElement>('Starts').value).toBe(
      '2026-11-25T17:30',
    );
    expect(within(dialog).getByLabelText<HTMLInputElement>('Duration (minutes)').value).toBe('45');
  });

  it('opens the editor for a take-home with its due date', async () => {
    seed(round(1, 'take_home', { dueOn: '2026-12-01' }));
    await renderPage();

    const dialog = await openEditDialog('Take-home 1');

    expect(within(dialog).getByRole('combobox', { name: 'When' }).textContent).toBe(
      'Due by a date',
    );
    expect(within(dialog).getByLabelText<HTMLInputElement>('Due date').value).toBe('2026-12-01');
  });

  it('sets, changes and clears a Round’s schedule', async () => {
    seed(round(1, 'coding'));
    await renderPage();

    let dialog = await openEditDialog('Coding 1');

    expect(within(dialog).getByRole('combobox', { name: 'When' }).textContent).toBe(
      'Not scheduled yet',
    );
    await pickWhen(dialog, 'At a time');
    fill(dialog, 'Starts', '2026-11-25T09:15');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await editDialogClosed();
    expect(await whenListed()).toEqual(['Nov 25, 2026, 9:15 AM']);

    dialog = await openEditDialog('Coding 1');
    await pickWhen(dialog, 'Due by a date');
    fill(dialog, 'Due date', '2026-11-30');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(async () => expect(await whenListed()).toEqual(['Due Nov 30, 2026']));

    dialog = await openEditDialog('Coding 1');
    await pickWhen(dialog, 'Not scheduled yet');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(async () => expect(await whenListed()).toEqual(['Not scheduled yet']));
    expect(scheduled()).toEqual([
      { startsAt: new Date('2026-11-25T17:15:00.000Z') },
      { dueOn: '2026-11-30' },
      {},
    ]);
  });

  it('keeps the schedule when the user cancels', async () => {
    seed(round(1, 'take_home', { dueOn: '2026-12-01' }));
    await renderPage();

    const dialog = await openEditDialog('Take-home 1');

    fill(dialog, 'Due date', '2026-12-05');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await editDialogClosed();
    expect(scheduled()).toEqual([]);
    expect(await whenListed()).toEqual(['Due Dec 1, 2026']);
  });

  it('keeps the editor open with what’s missing, sending nothing', async () => {
    seed(round(1, 'coding'));
    await renderPage();

    const dialog = await openEditDialog('Coding 1');

    await pickWhen(dialog, 'At a time');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Enter the date and time it starts.',
    );
    expect(scheduled()).toEqual([]);
  });

  it('closes the editor with Escape, sending nothing', async () => {
    seed(round(1, 'take_home', { dueOn: '2026-12-01' }));
    await renderPage();

    const dialog = await openEditDialog('Take-home 1');

    fill(dialog, 'Due date', '2026-12-05');
    await userEvent.keyboard('{Escape}');

    await editDialogClosed();
    expect(scheduled()).toEqual([]);
    expect(await whenListed()).toEqual(['Due Dec 1, 2026']);
  });

  it.each([
    [500, 'Something went wrong. Please try again.'],
    [404, 'That round no longer exists.'],
  ])(
    'keeps the editor open with the error and what was entered when saving fails (%i)',
    async (code, message) => {
      seed(round(1, 'coding'));
      await renderPage();

      const dialog = await openEditDialog('Coding 1');

      if (code === 404) fake.removeRound(roundId(1));
      else fake.on('applications.updateRound', serverError);

      await pickType(dialog, 'Behavioral');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      expect((await within(dialog).findByRole('alert')).textContent).toBe(message);
      expect(screen.getByRole('dialog', { name: 'Edit Coding 1' })).toBe(dialog);
      expect(within(dialog).getByRole('combobox', { name: 'Interview type' }).textContent).toBe(
        'Behavioral',
      );
    },
  );

  it('orders a take-home by its due day in the user’s time zone, not by midnight UTC', async () => {
    // 5 PM on Nov 30 here is 01:00 UTC on Dec 1, after the server's midnight for a take-home due
    // that day, so the server sends the take-home first.
    seed(
      round(1, 'take_home', { dueOn: '2026-12-01' }),
      round(2, 'coding', { startsAt: '2026-12-01T01:00:00.000Z' }),
      round(3, 'behavioral'),
      round(4, 'presentation', { dueOn: '2026-11-29' }),
    );
    await renderPage();

    expect(await whenListed()).toEqual([
      'Not scheduled yet',
      'Due Dec 1, 2026',
      'Nov 30, 2026, 5:00 PM',
      'Due Nov 29, 2026',
    ]);
  });

  it('renames Rounds of a type when a reschedule moves one ahead of another', async () => {
    seed(round(1, 'coding', { startsAt: '2026-12-01T18:00:00.000Z' }), round(2, 'coding'));
    await renderPage();

    expect(await listed()).toEqual(['Coding 2', 'Coding 1']);
    expect(await whenListed()).toEqual(['Not scheduled yet', 'Dec 1, 2026, 10:00 AM']);

    const dialog = await openEditDialog('Coding 2');

    await pickWhen(dialog, 'At a time');
    fill(dialog, 'Starts', '2026-11-20T09:00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(async () =>
      expect(await whenListed()).toEqual(['Dec 1, 2026, 10:00 AM', 'Nov 20, 2026, 9:00 AM']),
    );
    expect(await listed()).toEqual(['Coding 2', 'Coding 1']);

    // "Coding 1" is now the Round that moved.
    const moved = await openEditDialog('Coding 1');

    expect(within(moved).getByLabelText<HTMLInputElement>('Starts').value).toBe('2026-11-20T09:00');
  });

  it('shows the Rounds latest first, those not scheduled above the dated ones', async () => {
    seed(
      round(1, 'coding', { startsAt: '2026-11-25T18:00:00.000Z' }),
      round(2, 'take_home', { dueOn: '2026-12-01' }),
      round(3, 'behavioral'),
    );
    await renderPage();

    expect(await listed()).toEqual(['Behavioral 1', 'Take-home 1', 'Coding 1']);
    expect(await whenListed()).toEqual([
      'Not scheduled yet',
      'Due Dec 1, 2026',
      'Nov 25, 2026, 10:00 AM',
    ]);
  });
});

/** Where a Round's Self-rating is shown, e.g. `ratingGroup('Coding 1')`. */
const ratingGroup = (name: string) => screen.getByRole('group', { name: `${name} self-rating` });

/** What a Round's Self-rating shows: the rating line, then the note if there is one. */
const ratingShown = (name: string) => {
  const group = ratingGroup(name);
  const line = within(group).getByText(/^(Self-rating: \d of 5|Not rated yet)$/).textContent;
  const note = within(group).queryByRole('paragraph')?.textContent ?? null;

  return { line, note };
};

const openRatingDialog = async (name: string, button = `Rate ${name}`) => {
  await userEvent.click(await screen.findByRole('button', { name: button }));
  const dialog = await screen.findByRole('alertdialog', { name: `Rate ${name}` });

  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

  return dialog;
};

const pickRating = async (dialog: HTMLElement, label: string) => {
  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Self-rating' }));
  await userEvent.click(await screen.findByRole('option', { name: label }));
};

const noteField = (dialog: HTMLElement) =>
  within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'What went wrong' });

const saveRating = async (dialog: HTMLElement) => {
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
};

describe('a Round’s Self-rating', () => {
  it('shows a Round as not rated yet, or with its rating and note', async () => {
    seed(
      round(1, 'coding', { selfRating: 2, ratingNote: 'Ran out of time' }),
      round(2, 'behavioral'),
      round(3, 'system_design', { selfRating: 5 }),
      round(4, 'presentation', { ratingNote: 'Slides too long' }),
    );
    await renderOpened();
    await listed();

    expect(ratingShown('Coding 1')).toEqual({
      line: 'Self-rating: 2 of 5',
      note: 'Ran out of time',
    });
    expect(ratingShown('Behavioral 1')).toEqual({ line: 'Not rated yet', note: null });
    expect(ratingShown('System design 1')).toEqual({ line: 'Self-rating: 5 of 5', note: null });
    expect(ratingShown('Presentation 1')).toEqual({
      line: 'Not rated yet',
      note: 'Slides too long',
    });
  });

  // A rating or a note alone is something to edit; neither is something to give.
  it('offers to rate a Round with neither, and to edit one with a rating or a note', async () => {
    seed(
      round(1, 'coding', { selfRating: 2, ratingNote: 'Ran out of time' }),
      round(2, 'behavioral'),
      round(3, 'system_design', { selfRating: 5 }),
      round(4, 'presentation', { ratingNote: 'Slides too long' }),
    );
    await renderOpened();
    await listed();

    const buttons = ['Coding 1', 'Behavioral 1', 'System design 1', 'Presentation 1'].map(
      (name) => within(ratingGroup(name)).getByRole('button').textContent,
    );

    expect(buttons).toEqual(['Edit rating', 'Rate', 'Edit rating', 'Edit rating']);
    expect(screen.getByRole('button', { name: 'Edit rating of Coding 1' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Rate Behavioral 1' })).toBeDefined();
  });

  it('says what the dialog is for, and that the note is optional', async () => {
    seed(round(1, 'coding'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');

    expect(
      within(dialog).getByText('How it went, from 1 (badly) to 5 (well), and what went wrong.'),
    ).toBeDefined();
    expect(within(dialog).getByText('Optional, up to 2000 characters.')).toBeDefined();
  });

  it('closes with Escape, sending nothing', async () => {
    seed(round(1, 'coding', { selfRating: 2 }));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1', 'Edit rating of Coding 1');

    await pickRating(dialog, '4');
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(ratings()).toEqual([]);
    expect(ratingShown('Coding 1')).toEqual({ line: 'Self-rating: 2 of 5', note: null });
  });

  it('offers ratings from 1 (went badly) to 5 (went well), or none', async () => {
    seed(round(1, 'coding'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Self-rating' }));

    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);

    expect(options).toEqual(['Not rated', '1 – Went badly', '2', '3', '4', '5 – Went well']);
  });

  it('rates a Round with a note, and shows them on it', async () => {
    seed(round(1, 'coding'), round(2, 'behavioral'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');

    expect(within(dialog).getByRole('combobox', { name: 'Self-rating' }).textContent).toBe(
      'Not rated',
    );
    await pickRating(dialog, '4');
    await userEvent.type(noteField(dialog), 'Slow on the{Enter}second part');
    await saveRating(dialog);

    await waitFor(() =>
      expect(ratingShown('Coding 1')).toEqual({
        line: 'Self-rating: 4 of 5',
        note: 'Slow on the\nsecond part',
      }),
    );
    expect(ratingShown('Behavioral 1')).toEqual({ line: 'Not rated yet', note: null });
    expect(ratings()).toEqual([{ selfRating: 4, ratingNote: 'Slow on the\nsecond part' }]);
  });

  it('rates a Round without a note', async () => {
    seed(round(1, 'coding'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');

    await pickRating(dialog, '1 – Went badly');
    await saveRating(dialog);

    await waitFor(() =>
      expect(ratingShown('Coding 1')).toEqual({ line: 'Self-rating: 1 of 5', note: null }),
    );
    expect(ratings()).toEqual([{ selfRating: 1 }]);
  });

  it('opens the dialog with the rating and note filled in, and changes them', async () => {
    seed(round(1, 'coding', { selfRating: 2, ratingNote: 'Nerves' }));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1', 'Edit rating of Coding 1');

    expect(within(dialog).getByRole('combobox', { name: 'Self-rating' }).textContent).toBe('2');
    expect(noteField(dialog).value).toBe('Nerves');

    await pickRating(dialog, '5 – Went well');
    await userEvent.clear(noteField(dialog));
    await userEvent.type(noteField(dialog), 'Calmer');
    await saveRating(dialog);

    await waitFor(() =>
      expect(ratingShown('Coding 1')).toEqual({ line: 'Self-rating: 5 of 5', note: 'Calmer' }),
    );
    expect(ratings()).toEqual([{ selfRating: 5, ratingNote: 'Calmer' }]);
  });

  it('clears the note, keeping the rating', async () => {
    seed(round(1, 'coding', { selfRating: 3, ratingNote: 'Nerves' }));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1', 'Edit rating of Coding 1');

    await userEvent.clear(noteField(dialog));
    await saveRating(dialog);

    await waitFor(() =>
      expect(ratingShown('Coding 1')).toEqual({ line: 'Self-rating: 3 of 5', note: null }),
    );
    expect(ratings()).toEqual([{ selfRating: 3 }]);
  });

  it('sends a note of only spaces as no note', async () => {
    seed(round(1, 'coding'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');

    await pickRating(dialog, '3');
    await userEvent.type(noteField(dialog), '   ');
    await saveRating(dialog);

    expect(ratings()).toEqual([{ selfRating: 3 }]);
  });

  it('clears the rating, keeping the note', async () => {
    seed(round(1, 'coding', { selfRating: 3, ratingNote: 'Nerves' }));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1', 'Edit rating of Coding 1');

    await pickRating(dialog, 'Not rated');
    await saveRating(dialog);

    await waitFor(() =>
      expect(ratingShown('Coding 1')).toEqual({ line: 'Not rated yet', note: 'Nerves' }),
    );
    expect(ratings()).toEqual([{ ratingNote: 'Nerves' }]);
  });

  it('clears both, back to not rated', async () => {
    seed(round(1, 'coding', { selfRating: 3, ratingNote: 'Nerves' }));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1', 'Edit rating of Coding 1');

    await pickRating(dialog, 'Not rated');
    await userEvent.clear(noteField(dialog));
    await saveRating(dialog);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Rate Coding 1' })).toBeDefined(),
    );
    expect(ratingShown('Coding 1')).toEqual({ line: 'Not rated yet', note: null });
    expect(ratings()).toEqual([{}]);
  });

  it('keeps the rating when the user cancels', async () => {
    seed(round(1, 'coding', { selfRating: 2 }));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1', 'Edit rating of Coding 1');

    await pickRating(dialog, '5 – Went well');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(ratings()).toEqual([]);
    expect(ratingShown('Coding 1')).toEqual({ line: 'Self-rating: 2 of 5', note: null });
  });

  it('accepts a note of 2000 characters, and says when one is longer, sending nothing', async () => {
    seed(round(1, 'coding'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');
    const save = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save' });

    fireEvent.change(noteField(dialog), { target: { value: 'x'.repeat(2001) } });

    expect(
      within(dialog).getByText('The note is 2001 characters; it can be at most 2000.'),
    ).toBeDefined();
    expect(noteField(dialog).getAttribute('aria-invalid')).toBe('true');
    expect(save.disabled).toBe(true);

    fireEvent.change(noteField(dialog), { target: { value: 'x'.repeat(2000) } });

    expect(within(dialog).queryByText(/it can be at most 2000/)).toBeNull();
    expect(save.disabled).toBe(false);

    await saveRating(dialog);

    expect(ratings()).toEqual([{ ratingNote: 'x'.repeat(2000) }]);
  });

  it.each([
    [500, 'Something went wrong. Please try again.'],
    [404, 'That round no longer exists.'],
  ])('keeps the dialog open with the error when saving fails (%i)', async (code, message) => {
    seed(round(1, 'coding'));
    await renderOpened();

    const dialog = await openRatingDialog('Coding 1');

    if (code === 404) fake.removeRound(roundId(1));
    else fake.on('applications.rateRound', serverError);

    await pickRating(dialog, '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(message);
    expect(screen.getByRole('alertdialog')).toBe(dialog);
  });
});

/** Where a Round's Outcome is shown and set, e.g. `outcomeGroup('Coding 1')`. */
const outcomeGroup = (name: string) => screen.getByRole('group', { name: `${name} outcome` });

const outcomeMenu = (name: string) =>
  within(outcomeGroup(name)).getByRole('combobox', { name: 'Outcome' });

/** The Outcome a Round's menu shows. */
const outcomeShown = (name: string) => outcomeMenu(name).textContent;

const pickOutcome = async (name: string, label: string) => {
  await userEvent.click(outcomeMenu(name));
  await userEvent.click(await screen.findByRole('option', { name: label }));
};

describe('a Round’s Outcome', () => {
  it('shows a new Round as pending', async () => {
    await renderPage();
    await addRound('Coding');
    await openAll();

    expect(outcomeShown('Coding 1')).toBe('Pending');
  });

  it('shows each Round’s Outcome', async () => {
    seed(
      round(1, 'coding', { outcome: 'passed', outcomeSetByUser: true }),
      round(2, 'behavioral'),
      round(3, 'system_design', { outcome: 'failed', outcomeSetByUser: true }),
      round(4, 'presentation', { outcome: 'unknown', outcomeSetByUser: true }),
    );
    await renderOpened();
    await listed();

    expect(
      ['Coding 1', 'Behavioral 1', 'System design 1', 'Presentation 1'].map(outcomeShown),
    ).toEqual(['Passed', 'Pending', 'Failed', 'Unknown (never told)']);
  });

  it('marks an inferred Outcome, apart from one the user set', async () => {
    seed(
      round(1, 'coding', { outcome: 'passed' }),
      round(2, 'behavioral', { outcome: 'passed', outcomeSetByUser: true }),
      round(3, 'system_design', { outcome: 'failed' }),
      round(4, 'presentation'),
    );
    await renderOpened();
    await listed();

    expect(
      ['Coding 1', 'Behavioral 1', 'System design 1', 'Presentation 1'].map(outcomeShown),
    ).toEqual(['Passed (inferred)', 'Passed', 'Failed (inferred)', 'Pending']);
  });

  it('shows the Outcomes inferred from a Round it adds, sending the user’s time zone', async () => {
    seed(round(1, 'coding'));
    // The API passes the pending Rounds before the new one.
    fake.on('applications.createRound', () => {
      fake.changeRound(roundId(1), { outcome: 'passed' });

      return undefined;
    });
    await renderOpened();
    await listed();

    await addRound('Behavioral');

    await waitFor(() => expect(outcomeShown('Coding 1')).toBe('Passed (inferred)'));
    expect(fake.received('applications.createRound').map(({ timeZone }) => timeZone)).toEqual([
      'America/Los_Angeles',
    ]);
  });

  it('sets an inferred Outcome as the user’s when they change it', async () => {
    seed(round(1, 'coding', { outcome: 'passed' }));
    await renderOpened();
    await listed();

    await pickOutcome('Coding 1', 'Failed');

    await waitFor(() => expect(outcomeShown('Coding 1')).toBe('Failed'));
    expect(stored()[0]).toMatchObject({ outcome: 'failed', outcomeSetByUser: true });
  });

  it('offers the four Outcomes, in order', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();

    await userEvent.click(outcomeMenu('Coding 1'));

    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);

    expect(options).toEqual(['Pending', 'Passed', 'Failed', 'Unknown (never told)']);
  });

  it('sets it to passed, failed, unknown and back to pending, on that Round only', async () => {
    seed(round(1, 'coding'), round(2, 'behavioral'));
    await renderOpened();
    await listed();

    for (const [outcome, label] of [
      ['passed', 'Passed'],
      ['failed', 'Failed'],
      ['unknown', 'Unknown (never told)'],
      ['pending', 'Pending'],
    ] as const) {
      await pickOutcome('Coding 1', label);

      await waitFor(() => expect(outcomeShown('Coding 1')).toBe(label));
      expect(stored()[0]).toMatchObject({ outcome, outcomeSetByUser: true });
    }

    expect(outcomes()).toEqual([
      { outcome: 'passed' },
      { outcome: 'failed' },
      { outcome: 'unknown' },
      { outcome: 'pending' },
    ]);
    expect(outcomeShown('Behavioral 1')).toBe('Pending');
  });

  it('shows the picked Outcome while it saves, and takes no other until it has', async () => {
    seed(round(1, 'coding'));
    await renderOpened();
    await listed();

    const answer = fake.hold('applications.setRoundOutcome');

    await pickOutcome('Coding 1', 'Passed');

    await waitFor(() => expect(outcomes()).toEqual([{ outcome: 'passed' }]));
    expect(outcomeShown('Coding 1')).toBe('Passed');
    expect(outcomeMenu('Coding 1').hasAttribute('data-disabled')).toBe(true);

    answer();

    await waitFor(() => expect(outcomeMenu('Coding 1').hasAttribute('data-disabled')).toBe(false));
    expect(outcomeShown('Coding 1')).toBe('Passed');
  });

  it.each([
    [500, 'Something went wrong. Please try again.'],
    [404, 'That round no longer exists.'],
  ])('says why the Outcome couldn’t be saved (%i), keeping the old one', async (code, message) => {
    seed(round(1, 'coding', { outcome: 'passed', outcomeSetByUser: true }));
    await renderOpened();
    await listed();

    if (code === 404) fake.removeRound(roundId(1));
    else fake.on('applications.setRoundOutcome', serverError);

    await pickOutcome('Coding 1', 'Failed');

    expect((await within(outcomeGroup('Coding 1')).findByRole('alert')).textContent).toBe(message);
    expect(outcomeShown('Coding 1')).toBe('Passed');
  });
});

describe('the Agenda, when a Round changes', () => {
  /** The application's page with the Agenda beside it, sharing one cache as in the app. */
  const renderWithAgenda = async () => {
    const { AuthGate, SnackbarProvider } = modules();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const router = createTestRouter(
      <>
        <ApplicationPage applicationId={ACME_ID} />
        <AgendaPage />
      </>,
      '/elsewhere',
    );

    render(
      <SnackbarProvider dismissLabel="Dismiss">
        <QueryClientProvider client={queryClient}>
          <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
        </QueryClientProvider>
      </SnackbarProvider>,
    );

    await screen.findByRole('heading', { name: 'Rounds' });
  };

  const agenda = () => screen.getByRole('region', { name: 'Agenda' });

  /** The Agenda's day headings. */
  const agendaDays = () =>
    within(agenda())
      .queryAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);

  it('shows a Round once it’s added', async () => {
    await renderWithAgenda();
    await within(agenda()).findByText(/Nothing coming up/);

    await addRound('Coding');

    await waitFor(() => expect(agendaDays()).toEqual(['Not scheduled yet']));
  });

  it('moves a Round once it’s rescheduled', async () => {
    seed(round(1, 'coding'));
    await renderWithAgenda();
    await waitFor(() => expect(agendaDays()).toEqual(['Not scheduled yet']));

    const dialog = await openEditDialog('Coding 1');

    await pickWhen(dialog, 'Due by a date');
    fill(dialog, 'Due date', '2099-01-02');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(agendaDays()).toEqual([
        new Date(2099, 0, 2).toLocaleDateString(undefined, { dateStyle: 'full' }),
      ]),
    );
  });

  it('drops a Round once it’s deleted', async () => {
    seed(round(1, 'coding'));
    await renderWithAgenda();
    await waitFor(() => expect(agendaDays()).toEqual(['Not scheduled yet']));

    const dialog = await openDeleteDialog('Coding 1');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(await within(agenda()).findByText(/Nothing coming up/)).toBeDefined();
  });
});

describe('which Rounds are open', () => {
  const DAY = 24 * 60 * 60_000;
  const daysAway = (days: number) => new Date(Date.now() + days * DAY).toISOString();

  const RESULT = 'Outcome, rating and tags';

  /** The buttons that open and close things in the list, by name, and whether each is open. */
  const folds = async () => {
    await items();

    return within(roundsRegion())
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-expanded') && button.role !== 'combobox')
      .filter((button) => button.closest('h4, h5') !== null)
      .map(
        (button) =>
          `${button.textContent}: ${
            button.getAttribute('aria-expanded') === 'true' ? 'open' : 'closed'
          }`,
      );
  };

  const toggle = (name: string) => screen.getByRole('button', { name });

  /** What a Round's summary says after when it is. */
  const summaryOf = (name: string) => {
    const id = toggle(name).getAttribute('aria-describedby') ?? '';

    const spans = document.getElementById(id)?.querySelectorAll('span') ?? [];

    return [...spans].map((span) => span.textContent);
  };

  it('opens the last finished Round on its Outcome, and the next one on its Prep', async () => {
    seed(
      round(1, 'recruiter_screen', { startsAt: daysAway(-9), outcome: 'passed', selfRating: 4 }),
      round(2, 'hiring_manager', { startsAt: daysAway(-1) }),
      round(3, 'coding', { startsAt: daysAway(2) }),
      round(4, 'system_design', { startsAt: daysAway(3) }),
    );
    await renderPage();

    expect(await folds()).toEqual([
      'System design 1: closed',
      'Coding 1: open',
      'Prep: open',
      `${RESULT}: closed`,
      'Hiring manager 1: open',
      'Prep: closed',
      `${RESULT}: open`,
      'Recruiter screen 1: closed',
    ]);
  });

  it('says on a closed Round what it holds', async () => {
    const prepTasks = [
      { id: roundId(91), title: 'One', skillId: null, completedAt: new Date() },
      { id: roundId(92), title: 'Two', skillId: null, completedAt: null },
    ];

    seed(
      round(1, 'recruiter_screen', {
        startsAt: daysAway(-9),
        outcome: 'passed',
        selfRating: 4,
        tags: ['Zoom'],
        prepTasks,
      }),
      round(2, 'hiring_manager', { startsAt: daysAway(-8) }),
      round(3, 'behavioral', { startsAt: daysAway(-7), ratingNote: 'Rambled' }),
      round(4, 'presentation', { startsAt: daysAway(-1), outcome: 'passed', selfRating: 5 }),
      round(5, 'coding', { startsAt: daysAway(2) }),
      round(6, 'system_design', { startsAt: daysAway(3), tags: ['Kafka'], prepTasks }),
      round(7, 'other'),
    );
    await renderPage();
    await items();

    expect(summaryOf('Recruiter screen 1')).toEqual([
      'Outcome: Passed (inferred)',
      'Self-rating: 4 of 5',
      'Zoom',
    ]);
    expect(summaryOf('Hiring manager 1')).toEqual(['Outcome: Pending', 'Not rated yet']);
    // A note alone is a Self-rating too.
    expect(summaryOf('Behavioral 1')).toEqual(['Outcome: Pending']);
    expect(summaryOf('System design 1')).toEqual(['Prep 1 of 2 done', 'Kafka']);
    expect(summaryOf('Other 1')).toEqual([]);

    // Open, it shows them in its parts instead: closed, a part says them itself.
    await userEvent.click(toggle('System design 1'));
    expect(summaryOf('System design 1')).toEqual([]);
    expect(
      screen
        .getAllByRole('button', { name: RESULT })
        .map((button) => document.getElementById(button.getAttribute('aria-describedby') ?? ''))
        .map((summary) => summary?.textContent),
    ).toEqual(['Kafka', undefined]);
  });

  it('opens the next dated Round though an earlier release passed it before it happened', async () => {
    seed(
      round(1, 'coding', { startsAt: daysAway(2), outcome: 'passed' }),
      round(2, 'behavioral', { startsAt: daysAway(3), outcome: 'passed' }),
      round(3, 'presentation', { startsAt: daysAway(4) }),
    );
    await renderPage();

    const prepOpen = ['Prep: open', `${RESULT}: closed`];

    expect(await folds()).toEqual([
      'Presentation 1: open',
      ...prepOpen,
      'Behavioral 1: closed',
      'Coding 1: open',
      ...prepOpen,
    ]);
  });

  it('leaves the next dated Round closed when the user set its Outcome', async () => {
    seed(round(1, 'coding', { startsAt: daysAway(2), outcome: 'passed', outcomeSetByUser: true }));
    await renderPage();

    expect(await folds()).toEqual(['Coding 1: closed']);
  });

  it('closes the last finished Round once it has an Outcome and a rating', async () => {
    seed(round(1, 'coding', { startsAt: daysAway(-1), outcome: 'passed', selfRating: 4 }));
    await renderPage();

    expect(await folds()).toEqual(['Coding 1: closed']);
  });

  it.each(['accepted', 'rejected', 'withdrawn'] as const)(
    'opens none once the application is %s',
    async (status) => {
      fake.changeApplication(ACME_ID, { status });
      seed(round(1, 'coding', { startsAt: daysAway(-1) }), round(2, 'coding'));
      await renderPage();

      expect(await folds()).toEqual(['Coding 2: closed', 'Coding 1: closed']);
    },
  );

  it('offers Edit round and Delete only while a Round is open', async () => {
    seed(round(1, 'coding'), round(2, 'behavioral'));
    await renderPage();
    await items();

    expect(screen.queryByRole('button', { name: 'Edit round Behavioral 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Behavioral 1' })).toBeNull();

    await userEvent.click(toggle('Behavioral 1'));

    const edit = screen.getByRole('button', { name: 'Edit round Behavioral 1' });
    const remove = screen.getByRole('button', { name: 'Delete Behavioral 1' });

    expect(edit.textContent).toBe('Edit round');
    // In Edit schedule's place: before Delete.
    expect(edit.compareDocumentPosition(remove)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole('button', { name: /Edit schedule/ })).toBeNull();

    await userEvent.click(toggle('Behavioral 1'));

    expect(screen.queryByRole('button', { name: 'Edit round Behavioral 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Behavioral 1' })).toBeNull();
  });

  it('keeps a Round open while the user finishes with it', async () => {
    seed(round(1, 'coding', { startsAt: daysAway(-1), selfRating: 4 }));
    await renderPage();
    await items();
    await pickOutcome('Coding 1', 'Passed');
    await waitFor(() => expect(outcomeShown('Coding 1')).toBe('Passed'));

    expect(await folds()).toEqual(['Coding 1: open', 'Prep: closed', `${RESULT}: open`]);
  });

  it('keeps what’s half typed when a Round is closed and opened again', async () => {
    seed(round(1, 'coding'));
    await renderPage();
    await items();
    await userEvent.type(screen.getByRole('textbox', { name: 'Task' }), 'Redo LRU');
    await userEvent.click(toggle('Coding 1'));
    expect(screen.queryByRole('textbox', { name: 'Task' })).toBeNull();
    await userEvent.click(toggle('Coding 1'));

    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Task' }).value).toBe('Redo LRU');
  });

  it('opens a closed Round and its Prep when the Next step asks for it', async () => {
    seed(round(1, 'coding'));
    await renderPage();
    await items();
    await userEvent.click(toggle('Prep'));
    await userEvent.click(toggle('Coding 1'));
    expect(await folds()).toEqual(['Coding 1: closed']);

    await userEvent.click(await screen.findByRole('button', { name: 'Prepare for Coding 1' }));

    expect(await folds()).toEqual(['Coding 1: open', 'Prep: open', `${RESULT}: closed`]);
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Coding 1 prep' }));

    // It asks once: closing the Prep afterwards isn't undone.
    await userEvent.click(toggle('Prep'));
    expect(await folds()).toEqual(['Coding 1: open', 'Prep: closed', `${RESULT}: closed`]);
  });
});

describe('the Skills a Round tests', () => {
  const skillId = (n: number) => `00000000-0000-4000-8000-${String(500 + n).padStart(12, '0')}`;
  const DESIGN = skillId(1);
  const CACHING = skillId(2);
  const API = skillId(3);
  const ALGORITHMS = skillId(4);
  const SQL = skillId(5);
  const PERL = skillId(6);

  /** The user's own id for System design, matched to the inherited one. */
  const MY_DESIGN = skillId(7);

  /** An id no node of the tree has. */
  const GONE = skillId(8);

  // By name, as the API sends it: two Skills System design tests, one Coding does, one neither does,
  // and one no longer available.
  const tree = [
    treeNode({ id: ALGORITHMS, name: 'Algorithms', interviewTypes: ['coding', 'algorithms'] }),
    treeNode({ id: API, name: 'API design', interviewTypes: ['system_design'] }),
    treeNode({ id: PERL, name: 'Perl', available: false, archivedAt: new Date('2026-11-01') }),
    treeNode({ id: SQL, name: 'SQL' }),
    treeNode({
      id: DESIGN,
      name: 'System design',
      inherited: true,
      otherId: MY_DESIGN,
      interviewTypes: ['system_design'],
      subskills: [subskillNode({ id: CACHING, name: 'Caching', inherited: true })],
    }),
  ];

  beforeEach(() => {
    fake.seedSkillTree(tree);
  });

  /** Makes Acme's Persona "Backend engineer", with these Skills of the tree. */
  const givePersona = (...ids: string[]) => {
    const persona = fake.seedPersona({
      name: 'Backend engineer',
      allSkills: ids.map((id) => ({ id, inherited: true, subskillIds: [] })),
    });

    fake.changeApplication(ACME_ID, { personaId: persona.id });
  };

  /** The Skills picker in `dialog`, once it has loaded. */
  const picker = async (dialog: HTMLElement) => {
    const group = await within(dialog).findByRole('group', { name: 'Skills it tests' });

    await within(group).findAllByRole('checkbox');

    return group;
  };

  /** The boxes in `scope`, each by its label. */
  const boxes = (scope: HTMLElement) =>
    within(scope)
      .getAllByRole('checkbox')
      .map((each) => each.closest('label')?.textContent);

  /** The labels of the boxes ticked in `scope`. */
  const ticked = (scope: HTMLElement) =>
    within(scope)
      .getAllByRole('checkbox')
      .filter((each) => each.getAttribute('aria-checked') === 'true')
      .map((each) => each.closest('label')?.textContent);

  const box = (scope: HTMLElement, name: string) => within(scope).getByRole('checkbox', { name });

  /** The Skills the open Round `name` lists, as their links read, with where each goes. */
  const skillsShown = (name: string) => {
    const item = screen.getByRole('heading', { name, level: 4 }).closest('li');
    const list = item && within(item).queryByRole('list', { name: 'Skills it tests' });

    return list
      ? within(list)
          .getAllByRole('link')
          .map((link) => [link.textContent, link.getAttribute('href')])
      : [];
  };

  describe('in Add round', () => {
    it('groups the Persona’s Skills the type tests, then its others, then every other Skill', async () => {
      givePersona(ALGORITHMS, DESIGN);
      await renderPage();

      const dialog = await openAddDialog();

      await pickType(dialog, 'System design');

      const skills = await picker(dialog);

      const forType = within(skills).getByRole('group', {
        name: 'Backend engineer: System design',
      });

      const others = within(skills).getByRole('group', { name: 'Backend engineer: other skills' });
      const rest = within(skills).getByRole('group', { name: 'Other skills' });

      expect(within(skills).getAllByRole('group')).toEqual([forType, others, rest]);
      expect(boxes(forType)).toEqual(['System design']);
      expect(boxes(others)).toEqual(['Algorithms']);
      expect(boxes(rest)).toEqual(['API design', 'SQL']);

      // Each with all its available subskills.
      await userEvent.click(
        within(forType).getByRole('button', { name: 'Subskills of System design' }),
      );
      expect(boxes(forType)).toEqual(['System design', 'Caching']);
    });

    it('is one group with no heading without a Persona', async () => {
      await renderPage();

      const skills = await picker(await openAddDialog());

      expect(within(skills).queryAllByRole('group')).toEqual([]);
      expect(boxes(skills)).toEqual(['Algorithms', 'API design', 'SQL', 'System design']);
    });

    it('is one group with no heading when the Persona has no available Skills', async () => {
      givePersona(PERL);
      await renderPage();

      const skills = await picker(await openAddDialog());

      expect(within(skills).queryAllByRole('group')).toEqual([]);
      expect(boxes(skills)).toEqual(['Algorithms', 'API design', 'SQL', 'System design']);
    });

    it('picks the Persona’s one Skill for the type, again on each type, until none matches', async () => {
      givePersona(ALGORITHMS, DESIGN);
      await renderPage();

      const dialog = await openAddDialog();

      // It opens on Recruiter screen, which none of them tests.
      expect(ticked(await picker(dialog))).toEqual([]);

      await pickType(dialog, 'System design');
      expect(ticked(await picker(dialog))).toEqual(['System design']);

      await pickType(dialog, 'Coding');
      expect(ticked(await picker(dialog))).toEqual(['Algorithms']);

      await pickType(dialog, 'Behavioral');
      expect(ticked(await picker(dialog))).toEqual([]);

      await pickType(dialog, 'System design');
      await userEvent.click(addButtonIn(dialog));

      await addDialogClosed();
      expect(added()).toEqual([{ interviewType: 'system_design', skillIds: [DESIGN] }]);
    });

    it('picks nothing when the Persona has two Skills for the type', async () => {
      givePersona(API, DESIGN);
      await renderPage();

      const dialog = await openAddDialog();

      await pickType(dialog, 'System design');

      expect(ticked(await picker(dialog))).toEqual([]);
    });

    it('leaves the Skills alone once the user changes them', async () => {
      givePersona(ALGORITHMS, DESIGN);
      await renderPage();

      const dialog = await openAddDialog();

      await pickType(dialog, 'System design');
      await userEvent.click(box(await picker(dialog), 'SQL'));
      await pickType(dialog, 'Coding');

      expect(ticked(await picker(dialog))).toEqual(['System design', 'SQL']);

      await userEvent.click(addButtonIn(dialog));

      await addDialogClosed();
      expect(added()).toEqual([{ interviewType: 'coding', skillIds: [DESIGN, SQL] }]);
    });

    it('disables the rest at 10, with a note that says 10 is the most', async () => {
      const many = Array.from({ length: 11 }, (_, i) =>
        treeNode({ id: skillId(20 + i), name: `Skill ${String(i + 1).padStart(2, '0')}` }),
      );

      fake.seedSkillTree(many);
      await renderPage();

      const dialog = await openAddDialog();
      const skills = await picker(dialog);

      for (const each of many.slice(0, 10)) await userEvent.click(box(skills, each.name));

      expect(within(skills).getByText('A round can test at most 10 skills.')).toBeDefined();
      expect(box(skills, 'Skill 11').hasAttribute('data-disabled')).toBe(true);
      expect(box(skills, 'Skill 10').hasAttribute('data-disabled')).toBe(false);
    });

    it('says the Skills are loading, and still adds the Round without any', async () => {
      givePersona(DESIGN);
      fake.hold('skills.tree');
      await renderPage();

      const dialog = await openAddDialog();

      await pickType(dialog, 'System design');

      expect(within(dialog).getByText('Loading skills…')).toBeDefined();
      expect(within(dialog).queryByRole('group', { name: 'Skills it tests' })).toBeNull();

      await userEvent.click(addButtonIn(dialog));

      await addDialogClosed();
      expect(added()).toEqual([{ interviewType: 'system_design' }]);
    });

    it.each(['skills.tree', 'personas.list'] as const)(
      'says why the Skills couldn’t be loaded when %s fails, and still adds the Round',
      async (endpoint) => {
        givePersona(DESIGN);
        fake.on(endpoint, serverError);
        await renderPage();

        const dialog = await openAddDialog();

        expect((await within(dialog).findByRole('alert')).textContent).toBe(
          'Couldn’t load the skills to pick from. Something went wrong. Please try again.',
        );
        await pickType(dialog, 'System design');
        await userEvent.click(addButtonIn(dialog));

        await addDialogClosed();
        expect(added()).toEqual([{ interviewType: 'system_design' }]);
      },
    );
  });

  describe('in Edit round', () => {
    it('opens on the Round’s type, Skills and schedule, and saves all three together', async () => {
      givePersona(ALGORITHMS, DESIGN);
      seed(round(1, 'coding', { skillIds: [ALGORITHMS], dueOn: '2026-12-01' }));
      await renderPage();

      const dialog = await openEditDialog('Coding 1');

      expect(within(dialog).getByRole('combobox', { name: 'Interview type' }).textContent).toBe(
        'Coding',
      );
      expect(ticked(await picker(dialog))).toEqual(['Algorithms']);
      expect(within(dialog).getByLabelText<HTMLInputElement>('Due date').value).toBe('2026-12-01');

      // Changing the type leaves the Skills alone: System design isn't picked for it.
      await pickType(dialog, 'System design');
      expect(ticked(await picker(dialog))).toEqual(['Algorithms']);

      await userEvent.click(box(await picker(dialog), 'SQL'));
      fill(dialog, 'Due date', '2026-12-05');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      await editDialogClosed();
      expect(updated()).toEqual([
        { interviewType: 'system_design', skillIds: [ALGORITHMS, SQL], dueOn: '2026-12-05' },
      ]);
      expect(fake.received('applications.scheduleRound')).toEqual([]);
      await waitFor(async () => expect(await listed()).toEqual(['System design 1']));
    });

    it('lists what the Round names that’s no longer available, ticked and marked, and keeps it', async () => {
      seed(round(1, 'coding', { skillIds: [PERL, SQL] }));
      await renderPage();

      const dialog = await openEditDialog('Coding 1');
      const skills = await picker(dialog);
      const unavailable = within(skills).getByRole('group', { name: 'No longer available' });

      expect(boxes(unavailable)).toEqual(['Perl (archived)']);
      expect(ticked(skills)).toEqual(['SQL', 'Perl (archived)']);

      await pickWhen(dialog, 'Due by a date');
      fill(dialog, 'Due date', '2026-12-05');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      await editDialogClosed();
      expect(updated()).toEqual([
        { interviewType: 'coding', skillIds: [PERL, SQL], dueOn: '2026-12-05' },
      ]);
    });

    it('unticks a Skill that’s no longer available', async () => {
      seed(round(1, 'coding', { skillIds: [PERL] }));
      await renderPage();

      const dialog = await openEditDialog('Coding 1');

      await userEvent.click(box(await picker(dialog), 'Perl (archived)'));
      // Still listed, so it can be ticked again.
      expect(boxes(await picker(dialog))).toContain('Perl (archived)');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      await editDialogClosed();
      expect(updated()).toEqual([{ interviewType: 'coding', skillIds: [] }]);
    });

    it.each(['skills.tree', 'personas.list'] as const)(
      'sends the Round’s Skills back as they are when %s fails',
      async (endpoint) => {
        fake.on(endpoint, serverError);
        seed(round(1, 'coding', { skillIds: [PERL, GONE] }));
        await renderPage();

        const dialog = await openEditDialog('Coding 1');

        expect((await within(dialog).findByRole('alert')).textContent).toBe(
          'Couldn’t load the skills to pick from. Something went wrong. Please try again.',
        );
        await pickType(dialog, 'Behavioral');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        await editDialogClosed();
        expect(updated()).toEqual([{ interviewType: 'behavioral', skillIds: [PERL, GONE] }]);
      },
    );

    it('sends the Round’s Skills back as they are while the tree hasn’t loaded', async () => {
      fake.hold('skills.tree');
      seed(round(1, 'coding', { skillIds: [SQL, GONE] }));
      await renderPage();

      const dialog = await openEditDialog('Coding 1');

      expect(within(dialog).getByText('Loading skills…')).toBeDefined();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

      await editDialogClosed();
      expect(updated()).toEqual([{ interviewType: 'coding', skillIds: [SQL, GONE] }]);
    });
  });

  describe('on an open Round', () => {
    it('lists its Skills in the order saved, each once and linked to its page', async () => {
      seed(round(1, 'coding', { skillIds: [SQL, MY_DESIGN, GONE, DESIGN, CACHING, PERL] }));
      await renderPage();
      await openAll();

      await waitFor(() =>
        expect(skillsShown('Coding 1')).toEqual([
          ['SQL', `/skills/${SQL}`],
          ['System design', `/skills/${DESIGN}`],
          ['System design: Caching', `/skills/${CACHING}`],
          ['Perl (archived)', `/skills/${PERL}`],
        ]),
      );
    });

    it('shows none for a Round without Skills', async () => {
      seed(round(1, 'coding'));
      await renderPage();
      await openAll();

      expect(skillsShown('Coding 1')).toEqual([]);
    });

    it('shows none while the tree has failed', async () => {
      fake.on('skills.tree', serverError);
      seed(round(1, 'coding', { skillIds: [SQL] }));
      await renderPage();
      await openAll();

      expect(skillsShown('Coding 1')).toEqual([]);
    });

    it('shows none on a closed Round', async () => {
      seed(round(1, 'coding', { skillIds: [SQL] }));
      await renderPage();
      await openAll();
      await waitFor(() => expect(skillsShown('Coding 1')).toHaveLength(1));

      await userEvent.click(screen.getByRole('button', { name: 'Coding 1' }));

      expect(screen.queryByRole('list', { name: 'Skills it tests' })).toBeNull();
    });
  });
});
