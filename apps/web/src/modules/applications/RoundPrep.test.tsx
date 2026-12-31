import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  MAX_PREP_NOTES,
  MAX_PREP_TASK_TITLE,
  MAX_PREP_TASKS,
  type PrepTask,
} from '@roundtable/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { openMore } from './testing';
import { signedInPages } from './testing-pages';

// A Round's Prep on the application's page, through the real typed client and the in-memory API,
// signed in as Ada inside AuthGate, as in the app.
const fake = setUpFakeApi();

const { modules, ApplicationPage, AgendaPage, PersonaPage } = signedInPages();

const ACME_ID = '00000000-0000-4000-8000-000000000001';
const ROUND_ID = '00000000-0000-4000-8000-000000000002';

const SYSTEM_DESIGN = '00000000-0000-4000-8000-0000000000a1';
const ALGORITHMS = '00000000-0000-4000-8000-0000000000a2';
const GRAPHS = '00000000-0000-4000-8000-0000000000a3';

const taskId = (n: number) => `00000000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`;

/** Task `n`, not done and naming no Skill unless `fields` says. */
const task = (n: number, fields: Partial<PrepTask> = {}): PrepTask => ({
  id: taskId(n),
  title: `Task ${n}`,
  skillId: null,
  completedAt: null,
  ...fields,
});

beforeEach(() => {
  fake.seedApplication({ id: ACME_ID, status: 'interviewing' });
  fake.seedSkill({ id: SYSTEM_DESIGN, name: 'System design' });
  fake.seedSkill({ id: ALGORITHMS, name: 'Algorithms' });
  fake.seedSkill({ id: GRAPHS, name: 'Graphs', archivedAt: new Date('2026-11-01T00:00:00Z') });
});

/** Gives Acme one coding Round with these prep tasks and notes. */
const seedRound = (prepTasks: PrepTask[] = [], prepNotes: string | null = null) =>
  fake.seedRound(ACME_ID, { id: ROUND_ID, interviewType: 'coding', prepTasks, prepNotes });

/**
 * The application's page, with `others` beside it sharing one cache, as in the app, and the page
 * of the Persona `personaPage` if one is given.
 */
const renderPage = async (
  others: 'agenda' | 'none' = 'none',
  personaPage: string | null = null,
) => {
  const { AuthGate, SnackbarProvider, createSnackbars } = modules();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const router = createTestRouter(
    <>
      <ApplicationPage applicationId={ACME_ID} />
      {others === 'agenda' && <AgendaPage />}
      {personaPage !== null && <PersonaPage personaId={personaPage} />}
    </>,
    '/elsewhere',
  );

  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  await screen.findByRole('region', { name: /^Coding 1 prep/ });
};

const prep = () => screen.getByRole('region', { name: /^Coding 1 prep/ });

/** The tasks the Prep section lists, as their Checkboxes name them, in order. */
const tasksShown = () =>
  within(prep())
    .queryAllByRole('checkbox')
    .map((box) => box.closest('label')?.textContent);

const checkbox = (title: string) => within(prep()).getByRole('checkbox', { name: title });

/** Whether the task's Checkbox is ticked, as a screen reader hears it. */
const ticked = (title: string) => checkbox(title).getAttribute('aria-checked') === 'true';

/** Whether the task's Checkbox can't be ticked, as a screen reader hears it. */
const disabled = (title: string) => checkbox(title).getAttribute('aria-disabled') === 'true';

/** What a text field holds. */
const valueOf = (field: HTMLElement) =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ? field.value
    : undefined;

const taskItem = (title: string) => {
  const item = checkbox(title).closest('li');

  if (!item) throw new Error(`no list item for ${title}`);

  return item;
};

const pickSkill = async (scope: HTMLElement, skill: string) => {
  await userEvent.click(within(scope).getByRole('combobox', { name: 'Skill' }));
  await userEvent.click(await screen.findByRole('option', { name: skill }));
};

/** The options the Skill picker in `scope` lists, in order. */
const skillOptionsShown = async (scope: HTMLElement) => {
  await userEvent.click(within(scope).getByRole('combobox', { name: 'Skill' }));

  const options = (await screen.findAllByRole('option')).map((option) => option.textContent);

  await userEvent.keyboard('{Escape}');

  return options;
};

/** Opens the dialog that edits the task titled `title`. */
const openEdit = async (title: string) => {
  await userEvent.click(
    within(taskItem(title)).getByRole('button', { name: `Edit task ${title}` }),
  );

  return screen.findByRole('alertdialog', { name: 'Edit prep task' });
};

const addForm = () => screen.getByRole('form', { name: 'Add a prep task to Coding 1' });

/** Opens the skill library from beside the add form's Skill picker, once it has loaded. */
const openLibrary = async () => {
  await userEvent.click(within(addForm()).getByRole('button', { name: 'Skill library' }));

  const library = await screen.findByRole('dialog', { name: 'Skill library' });

  await within(library).findByRole('textbox', { name: 'Skill name' });

  return library;
};

const addTask = async (title: string, skill?: string) => {
  await userEvent.type(within(addForm()).getByRole('textbox', { name: 'Task' }), title);

  if (skill) await pickSkill(addForm(), skill);

  await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));
};

const openNotes = async (action: 'Add' | 'Edit') => {
  await userEvent.click(
    within(prep()).getByRole('button', { name: `${action} notes for Coding 1` }),
  );

  return screen.findByRole('alertdialog', { name: 'Prep notes for Coding 1' });
};

describe('a Round’s Prep section', () => {
  it('has a Prep section with no progress while the Round has no tasks', async () => {
    seedRound();
    await renderPage();

    expect(prep().getAttribute('aria-label')).toBe('Coding 1 prep');
    expect(within(prep()).getByRole('heading', { name: 'Prep' })).toBeDefined();
    expect(within(prep()).queryByRole('list', { name: 'Prep tasks' })).toBeNull();
  });

  it('is labeled with how many of its tasks are done', async () => {
    const done = new Date('2026-11-20T00:00:00Z');

    seedRound([
      task(1, { completedAt: done }),
      task(2),
      task(3, { completedAt: done }),
      task(4),
      task(5),
    ]);
    await renderPage();

    expect(prep().getAttribute('aria-label')).toBe('Coding 1 prep, 2 of 5 done');
    expect(within(prep()).getByRole('heading', { name: 'Prep' })).toBeDefined();
    expect(within(prep()).getByText('2 of 5 done')).toBeDefined();
  });

  it('says why the Skill tree couldn’t be loaded, and still adds a task', async () => {
    seedRound();
    fake.on('skills.tree', serverError);
    await renderPage();

    expect((await within(prep()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(await skillOptionsShown(addForm())).toEqual(['No skill']);

    await addTask('Rest');

    await waitFor(() => expect(tasksShown()).toEqual(['Rest']));
  });

  it('still adds a task when the Personas couldn’t be loaded', async () => {
    seedRound();
    fake.on('personas.list', serverError);
    await renderPage();

    await addTask('Rest', 'Algorithms');

    await waitFor(() => expect(tasksShown()).toEqual(['Rest']));
    expect(fake.received('applications.addPrepTask')).toEqual([
      { title: 'Rest', skillId: ALGORITHMS },
    ]);
  });
});

describe('Prep notes', () => {
  it('saves notes and shows them with their line breaks', async () => {
    seedRound();
    await renderPage();
    expect(within(prep()).getByText('No notes yet')).toBeDefined();

    const dialog = await openNotes('Add');

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Prep notes' }),
      'Read the blog{Enter}Ask about on-call',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.setPrepNotes')).toEqual([
      { notes: 'Read the blog\nAsk about on-call' },
    ]);

    const shown = await within(prep()).findByText(/Read the blog/);

    expect(shown.textContent).toBe('Read the blog\nAsk about on-call');
    expect(within(prep()).queryByText('No notes yet')).toBeNull();
  });

  it('removes the notes when they are cleared and saved', async () => {
    seedRound([], 'Old notes');
    await renderPage();
    expect(within(prep()).getByText('Old notes')).toBeDefined();

    const dialog = await openNotes('Edit');
    const field = within(dialog).getByRole('textbox', { name: 'Prep notes' });

    expect(valueOf(field)).toBe('Old notes');
    await userEvent.clear(field);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(prep()).findByText('No notes yet')).toBeDefined();
    expect(fake.received('applications.setPrepNotes')).toEqual([{ notes: null }]);
    expect(within(prep()).queryByText('Old notes')).toBeNull();
  });

  it('refuses notes over the limit without sending them', async () => {
    seedRound();
    await renderPage();

    const dialog = await openNotes('Add');

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Prep notes' }), {
      target: { value: 'x'.repeat(MAX_PREP_NOTES + 1) },
    });

    expect(
      within(dialog).getByText(
        `The notes are ${MAX_PREP_NOTES + 1} characters; they can be at most ${MAX_PREP_NOTES}.`,
      ),
    ).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(
      true,
    );

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Prep notes' }), {
      target: { value: 'x'.repeat(MAX_PREP_NOTES) },
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.received('applications.setPrepNotes')).toEqual([
        { notes: 'x'.repeat(MAX_PREP_NOTES) },
      ]),
    );
  });

  it('shows why notes couldn’t be saved and keeps what was written', async () => {
    seedRound();
    fake.on('applications.setPrepNotes', serverError);
    await renderPage();

    const dialog = await openNotes('Add');
    const field = within(dialog).getByRole('textbox', { name: 'Prep notes' });

    await userEvent.type(field, 'Practise trees');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await within(dialog).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
    expect(valueOf(field)).toBe('Practise trees');
  });

  it('reads "Add notes" on a Round without notes, and "Edit notes" on one with them', async () => {
    seedRound();
    await renderPage();

    expect(within(prep()).getByRole('button', { name: 'Add notes for Coding 1' }).textContent).toBe(
      'Add notes',
    );

    const dialog = await openNotes('Add');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Prep notes' }), 'Notes');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      (await within(prep()).findByRole('button', { name: 'Edit notes for Coding 1' })).textContent,
    ).toBe('Edit notes');
  });

  it('says how long the notes can be', async () => {
    seedRound();
    await renderPage();

    const dialog = await openNotes('Add');

    expect(within(dialog).getByText(`Up to ${MAX_PREP_NOTES} characters.`)).toBeDefined();
  });

  it('sends notes of only spaces as no notes', async () => {
    seedRound([], 'Old notes');
    await renderPage();

    const dialog = await openNotes('Edit');
    const field = within(dialog).getByRole('textbox', { name: 'Prep notes' });

    await userEvent.clear(field);
    await userEvent.type(field, '   ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(prep()).findByText('No notes yet')).toBeDefined();
    expect(fake.received('applications.setPrepNotes')).toEqual([{ notes: null }]);
  });

  it('keeps the notes when the user cancels', async () => {
    seedRound([], 'Old notes');
    await renderPage();

    const dialog = await openNotes('Edit');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Prep notes' }), ' and more');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.setPrepNotes')).toEqual([]);
    expect(within(prep()).getByText('Old notes')).toBeDefined();
  });

  it('closes with Escape, sending nothing', async () => {
    seedRound();
    await renderPage();

    const dialog = await openNotes('Add');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Prep notes' }), 'Notes');
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.setPrepNotes')).toEqual([]);
    expect(within(prep()).getByText('No notes yet')).toBeDefined();
  });
});

describe('adding a prep task', () => {
  it('adds a task last and not done, naming the Skill picked', async () => {
    seedRound([task(1)]);
    await renderPage();

    await addTask('Practise consistent hashing', 'System design');

    await waitFor(() => expect(tasksShown()).toEqual(['Task 1', 'Practise consistent hashing']));
    expect(fake.received('applications.addPrepTask')).toEqual([
      { title: 'Practise consistent hashing', skillId: SYSTEM_DESIGN },
    ]);
    expect(ticked('Practise consistent hashing')).toBe(false);
    expect(
      within(taskItem('Practise consistent hashing')).getByText('System design'),
    ).toBeDefined();
    expect(prep().getAttribute('aria-label')).toBe('Coding 1 prep, 0 of 2 done');

    // The form is emptied for the next one.
    expect(valueOf(within(addForm()).getByRole('textbox', { name: 'Task' }))).toBe('');
    expect(within(addForm()).getByRole('combobox', { name: 'Skill' }).textContent).toBe('No skill');
  });

  it('adds a task with no Skill', async () => {
    seedRound();
    await renderPage();

    await addTask('Rest');

    await waitFor(() => expect(tasksShown()).toEqual(['Rest']));
    expect(fake.received('applications.addPrepTask')).toEqual([{ title: 'Rest', skillId: null }]);
  });

  it('offers only active Skills in name order, after "No skill", with Skill library after the picker', async () => {
    seedRound();
    await renderPage();
    await waitFor(() =>
      expect(within(addForm()).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
        'No skill',
      ),
    );

    expect(await skillOptionsShown(addForm())).toEqual(['No skill', 'Algorithms', 'System design']);
    expect(within(addForm()).queryByRole('link')).toBeNull();

    const library = within(addForm()).getByRole('button', { name: 'Skill library' });

    expect(library.getAttribute('type')).toBe('button');
    // In the form's row: right after the Skill picker, before Add task.
    expect(
      within(addForm())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Skill library', 'Add task']);
    expect(
      within(addForm()).getByRole('combobox', { name: 'Skill' }).compareDocumentPosition(library),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('offers each available Skill followed by its available subskills, and adds a task naming one', async () => {
    const caching = fake.seedSkill({ name: 'Caching', parentId: SYSTEM_DESIGN });

    fake.seedSkill({ name: 'Trees', parentId: ALGORITHMS, archivedAt: new Date() });
    seedRound();
    await renderPage();
    await waitFor(() =>
      expect(within(addForm()).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
        'No skill',
      ),
    );

    expect(await skillOptionsShown(addForm())).toEqual([
      'No skill',
      'Algorithms',
      'System design',
      'System design: Caching',
    ]);

    await addTask('Cache a feed', 'System design: Caching');

    await waitFor(() => expect(tasksShown()).toEqual(['Cache a feed']));
    expect(fake.received('applications.addPrepTask')).toEqual([
      { title: 'Cache a feed', skillId: caching.id },
    ]);
    expect(within(taskItem('Cache a feed')).getByText('System design: Caching')).toBeDefined();
  });

  it('offers a Skill added in the skill library, without submitting the prep task form', async () => {
    seedRound();
    await renderPage();
    await userEvent.type(
      within(addForm()).getByRole('textbox', { name: 'Task' }),
      'Mock interview',
    );

    const library = await openLibrary();

    const field = within(library).getByRole('textbox', { name: 'Skill name' });

    await userEvent.type(field, 'Behavioral{Enter}');
    await within(library).findByText('Behavioral');
    await userEvent.type(field, 'Graph theory');
    await userEvent.click(within(library).getByRole('button', { name: 'Add skill' }));
    await within(library).findByText('Graph theory');
    await userEvent.click(within(library).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Skill library' })).toBeNull());

    // Neither Enter nor Add skill sent the prep task, and its title is still there.
    expect(fake.received('skills.create')).toEqual([
      { name: 'Behavioral' },
      { name: 'Graph theory' },
    ]);
    expect(fake.received('applications.addPrepTask')).toEqual([]);
    expect(valueOf(within(addForm()).getByRole('textbox', { name: 'Task' }))).toBe(
      'Mock interview',
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(addForm()).getByRole('button', { name: 'Skill library' }),
      ),
    );

    expect(await skillOptionsShown(addForm())).toEqual([
      'No skill',
      'Algorithms',
      'Behavioral',
      'Graph theory',
      'System design',
    ]);

    await pickSkill(addForm(), 'Behavioral');
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));

    await waitFor(() => expect(tasksShown()).toEqual(['Mock interview']));
    expect(within(taskItem('Mock interview')).getByText('Behavioral')).toBeDefined();
    expect(fake.received('applications.addPrepTask')).toHaveLength(1);
  });

  it('refuses a blank title without sending it', async () => {
    seedRound();
    await renderPage();

    await userEvent.type(within(addForm()).getByRole('textbox', { name: 'Task' }), '   ');
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));

    expect(within(addForm()).getByText('Enter a task.')).toBeDefined();
    expect(fake.received('applications.addPrepTask')).toEqual([]);
  });

  it('refuses a title over the limit without sending it', async () => {
    seedRound();
    await renderPage();

    const field = within(addForm()).getByRole('textbox', { name: 'Task' });

    fireEvent.change(field, { target: { value: 'x'.repeat(MAX_PREP_TASK_TITLE + 1) } });
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));

    expect(
      within(addForm()).getByText(`A task can be at most ${MAX_PREP_TASK_TITLE} characters.`),
    ).toBeDefined();
    expect(fake.received('applications.addPrepTask')).toEqual([]);

    fireEvent.change(field, { target: { value: 'x'.repeat(MAX_PREP_TASK_TITLE) } });
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));

    await waitFor(() =>
      expect(fake.received('applications.addPrepTask')).toEqual([
        { title: 'x'.repeat(MAX_PREP_TASK_TITLE), skillId: null },
      ]),
    );
  });

  it('disables the form with a note once the Round has the most tasks it can', async () => {
    seedRound(Array.from({ length: MAX_PREP_TASKS }, (_, i) => task(i + 1)));
    await renderPage();

    const form = addForm();

    expect(within(form).getByRole('textbox', { name: 'Task' }).hasAttribute('disabled')).toBe(true);
    expect(within(form).getByRole('button', { name: 'Add task' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(
      within(form).getByText(
        `This round has ${MAX_PREP_TASKS} prep tasks, the most it can have. Delete one to add another.`,
      ),
    ).toBeDefined();
    // The library still opens: it changes Skills, not this Round.
    expect(
      within(form).getByRole('button', { name: 'Skill library' }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('shows why a task couldn’t be added and keeps what was entered', async () => {
    seedRound();
    fake.on('applications.addPrepTask', serverError);
    await renderPage();

    await addTask('Mock interview', 'Algorithms');

    expect(
      await within(addForm()).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
    expect(valueOf(within(addForm()).getByRole('textbox', { name: 'Task' }))).toBe(
      'Mock interview',
    );
    expect(within(addForm()).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
      'Algorithms',
    );
  });

  it('adds a task without the browser submitting the form and leaving the page', async () => {
    seedRound();
    await renderPage();

    fireEvent.change(within(addForm()).getByRole('textbox', { name: 'Task' }), {
      target: { value: 'Rest' },
    });

    // `fireEvent` returns false when the page cancelled the browser's own handling of the event.
    expect(fireEvent.submit(addForm())).toBe(false);
    await waitFor(() => expect(tasksShown()).toEqual(['Rest']));
  });

  it('sends only the task entered after a refused one', async () => {
    seedRound();
    await renderPage();

    const field = within(addForm()).getByRole('textbox', { name: 'Task' });

    await userEvent.type(field, '   ');
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));
    expect(within(addForm()).getByText('Enter a task.')).toBeDefined();

    await userEvent.clear(field);
    await addTask('Rest');

    await waitFor(() => expect(tasksShown()).toEqual(['Rest']));
    expect(fake.received('applications.addPrepTask')).toEqual([{ title: 'Rest', skillId: null }]);
  });

  it('clears why a title was refused once the user types again', async () => {
    seedRound();
    await renderPage();

    const field = within(addForm()).getByRole('textbox', { name: 'Task' });

    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add task' }));
    expect(within(addForm()).getByText('Enter a task.')).toBeDefined();

    await userEvent.type(field, 'R');

    expect(within(addForm()).queryByText('Enter a task.')).toBeNull();
  });

  it('clears why a task couldn’t be added once the user types again', async () => {
    seedRound();
    fake.on('applications.addPrepTask', serverError);
    await renderPage();

    await addTask('Mock interview');
    expect(
      await within(addForm()).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();

    await userEvent.type(within(addForm()).getByRole('textbox', { name: 'Task' }), 's');

    expect(within(addForm()).queryByText('Something went wrong. Please try again.')).toBeNull();
  });
});

describe('a prep task', () => {
  it('is marked done when ticked, and not done when unticked, updating the progress', async () => {
    seedRound([task(1), task(2)]);
    await renderPage();

    await userEvent.click(checkbox('Task 1'));

    await waitFor(() =>
      expect(prep().getAttribute('aria-label')).toBe('Coding 1 prep, 1 of 2 done'),
    );
    expect(ticked('Task 1')).toBe(true);
    expect(fake.rounds(ACME_ID)[0]?.prepTasks[0]?.completedAt).not.toBeNull();

    await userEvent.click(checkbox('Task 1'));

    await waitFor(() =>
      expect(prep().getAttribute('aria-label')).toBe('Coding 1 prep, 0 of 2 done'),
    );
    expect(ticked('Task 1')).toBe(false);
    expect(fake.received('applications.updatePrepTask')).toEqual([{ done: true }, { done: false }]);
  });

  it('shows why a tick couldn’t be saved, and leaves the task as it was', async () => {
    seedRound([task(1)]);
    fake.on('applications.updatePrepTask', serverError);
    await renderPage();

    await userEvent.click(checkbox('Task 1'));

    expect(
      await within(taskItem('Task 1')).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
    expect(ticked('Task 1')).toBe(false);
  });

  it('shows the name of the Skill it names, marking an archived one', async () => {
    seedRound([task(1, { skillId: ALGORITHMS }), task(2, { skillId: GRAPHS })]);
    await renderPage();

    expect(await within(taskItem('Task 1')).findByText('Algorithms')).toBeDefined();
    expect(within(taskItem('Task 2')).getByText('Graphs (archived)')).toBeDefined();
  });

  it('shows a Skill’s new name once it’s renamed in the skill library', async () => {
    seedRound([task(1, { skillId: ALGORITHMS })]);
    await renderPage();
    expect(await within(taskItem('Task 1')).findByText('Algorithms')).toBeDefined();

    const library = await openLibrary();

    await userEvent.click(within(library).getByRole('button', { name: 'Rename Algorithms' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Rename Algorithms' });
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, 'Data structures');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await userEvent.click(within(library).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Skill library' })).toBeNull());

    expect(await within(taskItem('Task 1')).findByText('Data structures')).toBeDefined();
  });

  it('is edited in a dialog, which returns focus to its Edit button', async () => {
    seedRound([task(1, { skillId: GRAPHS })]);
    await renderPage();

    const edit = within(taskItem('Task 1')).getByRole('button', { name: 'Edit task Task 1' });

    await userEvent.click(edit);

    const dialog = await screen.findByRole('alertdialog', { name: 'Edit prep task' });

    // The archived Skill already on the task stays selectable, last; other archived ones don't show.
    expect(within(dialog).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
      'Graphs (archived)',
    );
    expect(await skillOptionsShown(dialog)).toEqual([
      'No skill',
      'Algorithms',
      'System design',
      'Graphs (archived)',
    ]);

    const title = within(dialog).getByRole('textbox', { name: 'Title' });

    await userEvent.clear(title);
    await userEvent.type(title, 'Review graph search');
    await pickSkill(dialog, 'Algorithms');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.updatePrepTask')).toEqual([
      { title: 'Review graph search', skillId: ALGORITHMS },
    ]);
    expect(
      await within(prep()).findByRole('checkbox', { name: 'Review graph search' }),
    ).toBeDefined();
    expect(within(taskItem('Review graph search')).getByText('Algorithms')).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Edit task Review graph search',
      ),
    );
  });

  it('reads "Edit" and "Delete" on its buttons', async () => {
    seedRound([task(1)]);
    await renderPage();

    expect(
      within(taskItem('Task 1')).getByRole('button', { name: 'Edit task Task 1' }).textContent,
    ).toBe('Edit');
    expect(
      within(taskItem('Task 1')).getByRole('button', { name: 'Delete task Task 1' }).textContent,
    ).toBe('Delete');
  });

  it('is edited in a dialog that says what it changes', async () => {
    seedRound([task(1)]);
    await renderPage();

    const dialog = await openEdit('Task 1');
    const describedBy = dialog.getAttribute('aria-describedby');

    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? '')?.textContent).toBe(
      'What to do, and the Skill it practices.',
    );
  });

  it('keeps the dialog open with what was entered when an edit fails', async () => {
    seedRound([task(1)]);
    fake.on('applications.updatePrepTask', serverError);
    await renderPage();

    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Edit task Task 1' }),
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Edit prep task' });
    const title = within(dialog).getByRole('textbox', { name: 'Title' });

    await userEvent.type(title, ' again');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await within(dialog).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
    expect(valueOf(title)).toBe('Task 1 again');
  });

  it('refuses a blank title in the dialog without sending it', async () => {
    seedRound([task(1)]);
    await renderPage();

    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Edit task Task 1' }),
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Edit prep task' });

    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Title' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByText('Enter a task.')).toBeDefined();
    expect(fake.received('applications.updatePrepTask')).toEqual([]);
  });

  it('refuses a title over the limit in the dialog without sending it', async () => {
    seedRound([task(1)]);
    await renderPage();

    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Edit task Task 1' }),
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Edit prep task' });

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'x'.repeat(MAX_PREP_TASK_TITLE + 1) },
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      within(dialog).getByText(`A task can be at most ${MAX_PREP_TASK_TITLE} characters.`),
    ).toBeDefined();
    expect(fake.received('applications.updatePrepTask')).toEqual([]);
  });

  it('clears why a title was refused in the dialog once the user types again', async () => {
    seedRound([task(1)]);
    await renderPage();

    const dialog = await openEdit('Task 1');
    const title = within(dialog).getByRole('textbox', { name: 'Title' });

    await userEvent.clear(title);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Enter a task.')).toBeDefined();

    await userEvent.type(title, 'R');

    expect(within(dialog).queryByText('Enter a task.')).toBeNull();
    // The refused title was never tried, so nothing failed.
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('closes the dialog on Cancel, sending nothing and keeping the task', async () => {
    seedRound([task(1)]);
    await renderPage();

    const dialog = await openEdit('Task 1');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), ' again');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.updatePrepTask')).toEqual([]);
    expect(tasksShown()).toEqual(['Task 1']);
  });

  it('closes the dialog with Escape, sending nothing', async () => {
    seedRound([task(1)]);
    await renderPage();

    const dialog = await openEdit('Task 1');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), ' again');
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('applications.updatePrepTask')).toEqual([]);
    expect(tasksShown()).toEqual(['Task 1']);
  });

  it('can’t be ticked again while a tick is being saved', async () => {
    seedRound([task(1)]);
    await renderPage();

    const release = fake.hold('applications.updatePrepTask');
    await userEvent.click(checkbox('Task 1'));

    expect(disabled('Task 1')).toBe(true);
    release();
    await waitFor(() => expect(disabled('Task 1')).toBe(false));
  });

  it('can’t be ticked while it’s being deleted', async () => {
    seedRound([task(1)]);
    await renderPage();

    const release = fake.hold('applications.deletePrepTask', serverError);
    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Delete task Task 1' }),
    );

    expect(disabled('Task 1')).toBe(true);
    release();
    await waitFor(() => expect(disabled('Task 1')).toBe(false));
  });

  it('stops showing why it couldn’t be deleted once it’s ticked', async () => {
    seedRound([task(1)]);
    fake.on('applications.deletePrepTask', serverError);
    await renderPage();

    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Delete task Task 1' }),
    );
    await within(taskItem('Task 1')).findByText('Something went wrong. Please try again.');

    await userEvent.click(checkbox('Task 1'));

    await waitFor(() => expect(ticked('Task 1')).toBe(true));
    expect(within(taskItem('Task 1')).queryByRole('alert')).toBeNull();
  });

  it('stops showing why a tick couldn’t be saved once it’s being deleted', async () => {
    seedRound([task(1)]);
    fake.on('applications.updatePrepTask', serverError);
    await renderPage();

    await userEvent.click(checkbox('Task 1'));
    await within(taskItem('Task 1')).findByText('Something went wrong. Please try again.');

    const release = fake.hold('applications.deletePrepTask', serverError);
    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Delete task Task 1' }),
    );

    expect(within(taskItem('Task 1')).queryByRole('alert')).toBeNull();
    release();
    expect(
      await within(taskItem('Task 1')).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
  });

  it('is removed when deleted', async () => {
    seedRound([task(1), task(2)]);
    await renderPage();

    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Delete task Task 1' }),
    );

    await waitFor(() => expect(tasksShown()).toEqual(['Task 2']));
    expect(fake.rounds(ACME_ID)[0]?.prepTasks.map((t) => t.id)).toEqual([taskId(2)]);
  });

  it('shows why it couldn’t be deleted, and stays', async () => {
    seedRound([task(1)]);
    fake.on('applications.deletePrepTask', serverError);
    await renderPage();

    await userEvent.click(
      within(taskItem('Task 1')).getByRole('button', { name: 'Delete task Task 1' }),
    );

    expect(
      await within(taskItem('Task 1')).findByText('Something went wrong. Please try again.'),
    ).toBeDefined();
    expect(tasksShown()).toEqual(['Task 1']);
  });
});

describe('the Skill picker, with the application’s Persona', () => {
  const SQL = '00000000-0000-4000-8000-0000000000a4';
  const BEHAVIORAL = '00000000-0000-4000-8000-0000000000a5';

  beforeEach(() => {
    fake.seedSkill({ id: SQL, name: 'SQL' });
    fake.seedSkill({ id: BEHAVIORAL, name: 'Behavioral' });
  });

  /** Makes Acme's Persona one with these Skills of the user's own, in this order (by name). */
  const givePersona = (skillIds: string[], archivedAt: Date | null = null) => {
    const persona = fake.seedPersona({
      name: 'Backend engineer',
      skillIds,
      allSkills: skillIds.map((id) => ({ id, inherited: false, subskillIds: [] })),
      archivedAt,
    });

    fake.changeApplication(ACME_ID, { personaId: persona.id });

    return persona;
  };

  /** Waits until the page has the Persona, which the picker reads from the same list. */
  const personaShown = async () => {
    await openMore();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Persona' }).textContent).toContain(
        'Backend engineer',
      ),
    );
  };

  /** Opens the Skill picker in `scope` once the skill library is in, and returns its list. */
  const openPicker = async (scope: HTMLElement) => {
    await userEvent.click(within(scope).getByRole('combobox', { name: 'Skill' }));

    const listbox = await screen.findByRole('listbox');

    await within(listbox).findByRole('option', { name: 'Algorithms' });

    return listbox;
  };

  const closePicker = () => userEvent.keyboard('{Escape}');

  /** The options listed in `element`, in order. */
  const optionsIn = (element: HTMLElement) =>
    within(element)
      .getAllByRole('option')
      .map((option) => option.textContent);

  const editDialog = async (title: string) => {
    await userEvent.click(
      within(taskItem(title)).getByRole('button', { name: `Edit task ${title}` }),
    );

    return screen.findByRole('alertdialog', { name: 'Edit prep task' });
  };

  it('lists "No skill", then the Persona’s active Skills in its order, then the others by name', async () => {
    givePersona([GRAPHS, SQL, SYSTEM_DESIGN]);
    seedRound();
    await renderPage();
    await personaShown();

    const listbox = await openPicker(addForm());
    const persona = within(listbox).getByRole('group', { name: 'Backend engineer' });
    const others = within(listbox).getByRole('group', { name: 'Other skills' });

    expect(within(listbox).getAllByRole('group')).toEqual([persona, others]);
    expect(optionsIn(persona)).toEqual(['SQL', 'System design']);
    expect(optionsIn(others)).toEqual(['Algorithms', 'Behavioral']);
    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'SQL',
      'System design',
      'Algorithms',
      'Behavioral',
    ]);
    await closePicker();

    await addTask('Write joins', 'SQL');
    await waitFor(() =>
      expect(fake.received('applications.addPrepTask')).toEqual([
        { title: 'Write joins', skillId: SQL },
      ]),
    );
  });

  it('groups the edit form’s picker too, keeping a task’s archived Skill last, marked, with no heading', async () => {
    givePersona([GRAPHS, SQL, SYSTEM_DESIGN]);
    seedRound([task(1, { skillId: GRAPHS })]);
    await renderPage();
    await personaShown();

    const dialog = await editDialog('Task 1');

    expect(within(dialog).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
      'Graphs (archived)',
    );

    const listbox = await openPicker(dialog);
    const persona = within(listbox).getByRole('group', { name: 'Backend engineer' });
    const others = within(listbox).getByRole('group', { name: 'Other skills' });

    expect(within(listbox).getAllByRole('group')).toEqual([persona, others]);
    expect(optionsIn(persona)).toEqual(['SQL', 'System design']);
    expect(optionsIn(others)).toEqual(['Algorithms', 'Behavioral']);
    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'SQL',
      'System design',
      'Algorithms',
      'Behavioral',
      'Graphs (archived)',
    ]);
  });

  it('lists the Persona’s subskills after each of its Skills, and the rest under Other skills', async () => {
    const caching = fake.seedSkill({ name: 'Caching', parentId: SYSTEM_DESIGN });
    const sharding = fake.seedSkill({ name: 'Sharding', parentId: SYSTEM_DESIGN });

    const persona = fake.seedPersona({
      name: 'Backend engineer',
      skillIds: [SYSTEM_DESIGN],
      allSkills: [{ id: SYSTEM_DESIGN, inherited: false, subskillIds: [caching.id] }],
    });

    fake.changeApplication(ACME_ID, { personaId: persona.id });
    seedRound();
    await renderPage();
    await personaShown();

    const listbox = await openPicker(addForm());

    expect(optionsIn(within(listbox).getByRole('group', { name: 'Backend engineer' }))).toEqual([
      'System design',
      'System design: Caching',
    ]);
    expect(optionsIn(within(listbox).getByRole('group', { name: 'Other skills' }))).toEqual([
      'Algorithms',
      'Behavioral',
      'SQL',
      'System design: Sharding',
    ]);
    await closePicker();

    await addTask('Shard a table', 'System design: Sharding');
    await waitFor(() =>
      expect(fake.received('applications.addPrepTask')).toEqual([
        { title: 'Shard a table', skillId: sharding.id },
      ]),
    );
  });

  it('offers "Unknown skill" for an id the tree doesn’t have, and sends it back on save', async () => {
    const gone = '00000000-0000-4000-8000-0000000000ff';

    seedRound([task(1, { skillId: gone })]);
    await renderPage();

    const dialog = await editDialog('Task 1');

    expect(within(dialog).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
      'Unknown skill',
    );

    const listbox = await openPicker(dialog);

    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'Algorithms',
      'Behavioral',
      'SQL',
      'System design',
      'Unknown skill',
    ]);
    expect(within(listbox).queryByText(gone)).toBeNull();
    await closePicker();

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), ' again');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.received('applications.updatePrepTask')).toEqual([
        { title: 'Task 1 again', skillId: gone },
      ]),
    );
    expect(within(taskItem('Task 1 again')).queryByText(gone)).toBeNull();
  });

  it('offers only "Unknown skill" for a task’s Skill while the tree has failed, and sends it back', async () => {
    fake.on('skills.tree', serverError);
    seedRound([task(1, { skillId: ALGORITHMS })]);
    await renderPage();
    await within(prep()).findByRole('alert');

    // Nothing names it on the task while the tree is missing.
    expect(within(taskItem('Task 1')).queryByText('Algorithms')).toBeNull();

    const dialog = await editDialog('Task 1');

    expect(within(dialog).getByRole('combobox', { name: 'Skill' }).textContent).toBe(
      'Unknown skill',
    );
    expect(await skillOptionsShown(dialog)).toEqual(['No skill', 'Unknown skill']);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.received('applications.updatePrepTask')).toEqual([
        { title: 'Task 1', skillId: ALGORITHMS },
      ]),
    );
  });

  it('is one flat list when the application has no Persona', async () => {
    seedRound();
    await renderPage();

    const listbox = await openPicker(addForm());

    expect(within(listbox).queryAllByRole('group')).toEqual([]);
    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'Algorithms',
      'Behavioral',
      'SQL',
      'System design',
    ]);
  });

  it('is one flat list when the user has a Persona but the application doesn’t', async () => {
    fake.seedPersona({ name: 'Backend engineer', skillIds: [SQL], archivedAt: null });
    seedRound();
    await renderPage();
    await openMore();
    // The page offers the Persona picker once the Personas are in, which the Skill picker reads.
    expect((await screen.findByRole('combobox', { name: 'Persona' })).textContent).toContain(
      'None',
    );

    const listbox = await openPicker(addForm());

    expect(within(listbox).queryAllByRole('group')).toEqual([]);
    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'Algorithms',
      'Behavioral',
      'SQL',
      'System design',
    ]);
  });

  it('is one flat list when the Persona has no active Skills', async () => {
    givePersona([GRAPHS]);
    seedRound();
    await renderPage();
    await personaShown();

    const listbox = await openPicker(addForm());

    expect(within(listbox).queryAllByRole('group')).toEqual([]);
    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'Algorithms',
      'Behavioral',
      'SQL',
      'System design',
    ]);
  });

  it('leaves out "Other skills" when every active Skill is the Persona’s', async () => {
    givePersona([ALGORITHMS, BEHAVIORAL, GRAPHS, SQL, SYSTEM_DESIGN]);
    seedRound();
    await renderPage();
    await personaShown();

    const listbox = await openPicker(addForm());
    const persona = within(listbox).getByRole('group', { name: 'Backend engineer' });

    expect(within(listbox).getAllByRole('group')).toEqual([persona]);
    expect(within(listbox).queryByText('Other skills')).toBeNull();
    expect(optionsIn(persona)).toEqual(['Algorithms', 'Behavioral', 'SQL', 'System design']);
  });

  it('is one flat list in the edit form when the Persona’s only Skill there is the task’s archived one', async () => {
    givePersona([GRAPHS]);
    seedRound([task(1, { skillId: GRAPHS })]);
    await renderPage();
    await personaShown();

    const listbox = await openPicker(await editDialog('Task 1'));

    expect(within(listbox).queryAllByRole('group')).toEqual([]);
    expect(optionsIn(listbox)).toEqual([
      'No skill',
      'Algorithms',
      'Behavioral',
      'SQL',
      'System design',
      'Graphs (archived)',
    ]);
  });

  it('still groups the Skills of an archived Persona first', async () => {
    givePersona([SQL], new Date('2026-11-01T00:00:00Z'));
    seedRound();
    await renderPage();
    await personaShown();

    const listbox = await openPicker(addForm());

    expect(optionsIn(within(listbox).getByRole('group', { name: 'Backend engineer' }))).toEqual([
      'SQL',
    ]);
    expect(optionsIn(within(listbox).getByRole('group', { name: 'Other skills' }))).toEqual([
      'Algorithms',
      'Behavioral',
      'System design',
    ]);
  });

  it('lists a Skill ticked on the Persona’s page on its next open, without reloading', async () => {
    const backend = givePersona([SQL]);

    seedRound();
    await renderPage('none', backend.id);
    await personaShown();

    let listbox = await openPicker(addForm());

    expect(optionsIn(within(listbox).getByRole('group', { name: 'Backend engineer' }))).toEqual([
      'SQL',
    ]);
    await closePicker();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Behavioral' }));
    await waitFor(() => expect(fake.received('personas.addSkill')).toHaveLength(1));

    listbox = await openPicker(addForm());

    await waitFor(() =>
      expect(optionsIn(within(listbox).getByRole('group', { name: 'Backend engineer' }))).toEqual([
        'Behavioral',
        'SQL',
      ]),
    );
    expect(fake.calls().filter((call) => call.endpoint === 'applications.get')).toHaveLength(1);
  });
});

describe('the Agenda, when Prep changes', () => {
  const agendaRequests = () => fake.calls().filter((c) => c.endpoint === 'agenda.list').length;

  it('is asked again after each change to prep', async () => {
    seedRound([task(1)]);
    await renderPage('agenda');
    await waitFor(() => expect(agendaRequests()).toBe(1));

    await userEvent.click(checkbox('Task 1'));
    await waitFor(() => expect(agendaRequests()).toBe(2));

    await addTask('Another');
    await waitFor(() => expect(agendaRequests()).toBe(3));

    await userEvent.click(
      within(taskItem('Another')).getByRole('button', { name: 'Delete task Another' }),
    );
    await waitFor(() => expect(agendaRequests()).toBe(4));

    const dialog = await openNotes('Add');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Prep notes' }), 'Notes');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(agendaRequests()).toBe(5));
  });

  it('asks again for only the Rounds and the Agenda after a task is ticked', async () => {
    seedRound([task(1)]);
    await renderPage('agenda');
    await waitFor(() => expect(agendaRequests()).toBe(1));

    const before = fake.calls().length;

    await userEvent.click(checkbox('Task 1'));
    await waitFor(() => expect(agendaRequests()).toBe(2));
    await waitFor(() => expect(ticked('Task 1')).toBe(true));

    expect(
      fake
        .calls()
        .slice(before)
        .map((call) => call.endpoint)
        .toSorted(),
    ).toEqual(['agenda.list', 'applications.listRounds', 'applications.updatePrepTask']);
  });

  it('shows the new Prep progress after a task is ticked', async () => {
    seedRound([task(1), task(2)]);
    await renderPage('agenda');

    const agenda = screen.getByRole('region', { name: 'Agenda' });

    expect(await within(agenda).findByText('Prep 0 of 2 done')).toBeDefined();

    await userEvent.click(checkbox('Task 1'));
    expect(await within(agenda).findByText('Prep 1 of 2 done')).toBeDefined();

    await userEvent.click(checkbox('Task 2'));
    expect(await within(agenda).findByText('Prep done')).toBeDefined();
  });
});
