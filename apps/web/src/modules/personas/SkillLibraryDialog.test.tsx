import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_SKILL_NAME, MAX_SKILLS } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi, treeNode } from '../../shared/testing/fake-api';
import { usePersonas, useSkillLibraryDialog, useSkills } from './index';

// The dialog calls the real typed client, answered by the in-memory API (ADR-0071). The fake keeps
// Skills in name order but enforces no name rule or limit, so a 409 is an override.
const fake = setUpFakeApi();

const nameTaken = (archived: boolean) => () =>
  Response.json({ _tag: 'SkillNameTaken', archived }, { status: 409 });

/** An inherited Skill's id, as the Archetype files give it, and one of the user's own. */
const SYSTEM_DESIGN = 'a7e2d6c0-0000-4000-8000-000000000001';
const SCALING = 'c3a9e1f0-0000-4000-8000-000000000002';

/** Every Skill `useSkills` returns, by name: what another module (prep tasks) would see. */
function SkillNames() {
  const skills = useSkills();

  return <output aria-label="Every skill">{skills.data?.map((s) => s.name).join(', ')}</output>;
}

/** Every Persona, by name: what a page showing both (a Persona's page) would also have loaded. */
function PersonaNames() {
  const personas = usePersonas();

  return <output aria-label="Every persona">{personas.data?.map((p) => p.name).join(', ')}</output>;
}

/** What a page that offers the library has: a button that opens it, and the dialog. */
function Opener() {
  const library = useSkillLibraryDialog();

  return (
    <>
      <button type="button" onClick={library.open}>
        Open library
      </button>
      {library.dialog}
    </>
  );
}

const renderOpener = () => {
  const appSnackbars = createSnackbars();

  // The shell's cache shows an opted-in mutation's errors in a snackbar; this does the same.
  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.errorSnackbar) appSnackbars.show(error.message);
      },
    }),
    defaultOptions: { queries: { retry: false } },
  });

  render(
    <SnackbarProvider snackbars={appSnackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <Opener />
        <SkillNames />
        <PersonaNames />
      </QueryClientProvider>
    </SnackbarProvider>,
  );
};

const opener = () => screen.getByRole('button', { name: 'Open library' });

/** Opens the dialog without waiting for the Skills, for a test of what shows before they load. */
const openLoading = async () => {
  await userEvent.click(opener());

  return screen.findByRole('dialog', { name: 'Skill library' });
};

/** Renders the opener, opens the library and waits for the Skills to load. */
const openLibrary = async () => {
  renderOpener();

  const dialog = await openLoading();

  await within(dialog).findByRole('textbox', { name: 'Skill name' });

  return dialog;
};

const library = () => screen.getByRole('dialog', { name: 'Skill library' });

const libraryGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog', { name: 'Skill library' })).toBeNull());

/** The active Skills, as the list reads them, in order. */
const activeNames = () =>
  within(screen.getByRole('list', { name: 'Skills' }))
    .getAllByRole('listitem')
    .map((item) => item.firstChild?.textContent);

const nameField = () => screen.getByRole('textbox', { name: 'Skill name' });
const closeButton = () => within(library()).getByRole('button', { name: 'Close' });

const addSkill = async (name: string) => {
  await userEvent.type(nameField(), name);
  await userEvent.click(screen.getByRole('button', { name: 'Add skill' }));
};

const archivedToggle = () => screen.getByRole('button', { name: /^Archived/ });

describe('SkillLibraryDialog: opening', () => {
  it('opens titled "Skill library" with the field, Add skill beside it, and only Close', async () => {
    const dialog = await openLibrary();

    expect(nameField()).toHaveProperty('value', '');
    expect(nameField().getAttribute('maxLength')).toBe(String(MAX_SKILL_NAME));
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => [button.textContent, button.getAttribute('type')]),
    ).toEqual([
      ['Add skill', 'submit'],
      ['Close', 'button'],
    ]);
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
  });

  it('explains what a Skill is for in an empty library, with no list', async () => {
    const dialog = await openLibrary();

    expect(
      within(dialog).getByText(/A skill is something you practice for interviews/),
    ).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Skills' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it.each([
    ['Close', () => userEvent.click(closeButton())],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('closes on %s and returns focus to the button that opened it', async (_, close) => {
    await openLibrary();

    await close();

    await libraryGone();
    await waitFor(() => expect(document.activeElement).toBe(opener()));
  });
});

describe('SkillLibraryDialog: what it lists', () => {
  it('lists the user’s own top-level Skills, without their subskills', async () => {
    const coding = fake.seedSkill({ name: 'Coding' });

    fake.seedSkill({ name: 'Graphs', parentId: coding.id });
    fake.seedSkill({ name: 'Trees', parentId: coding.id, archivedAt: new Date() });
    await openLibrary();

    await waitFor(() => expect(activeNames()).toEqual(['Coding']));
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it('leaves out a Skill of the user’s that the tree shows as an inherited one', async () => {
    const mine = fake.seedSkill({ name: 'Scaling', standsFor: SYSTEM_DESIGN });

    fake.seedSkill({ name: 'Coding' });
    fake.seedSkillTree([
      treeNode({ id: 'b1f8c4de-0000-4000-8000-000000000001', name: 'Coding' }),
      treeNode({ id: SYSTEM_DESIGN, name: 'System design', inherited: true, otherId: mine.id }),
    ]);
    await openLibrary();

    await waitFor(() => expect(activeNames()).toEqual(['Coding']));
    expect(fake.received('skills.tree')).toHaveLength(1);
  });

  it('keeps a Skill of the user’s matched to one no Persona has now, shown as their own', async () => {
    fake.seedSkill({ id: SCALING, name: 'Scaling', standsFor: SYSTEM_DESIGN });
    fake.seedSkillTree([treeNode({ id: SCALING, name: 'Scaling', otherId: SYSTEM_DESIGN })]);
    await openLibrary();

    await waitFor(() => expect(activeNames()).toEqual(['Scaling']));
  });
});

describe('SkillLibraryDialog: loading', () => {
  it('shows loading, with only Close, until the Skills arrive', async () => {
    fake.seedSkill({ name: 'Algorithms', archivedAt: new Date() });
    fake.seedSkill({ name: 'Coding' });

    const release = fake.hold('skills.list');
    renderOpener();

    const dialog = await openLoading();

    expect(within(dialog).getByText('Loading…')).toBeDefined();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Add skill' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Skills' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(closeButton()));

    release();

    expect(await screen.findByRole('list', { name: 'Skills' })).toBeDefined();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why the Skills couldn’t be loaded, and adds nothing', async () => {
    fake.on('skills.list', serverError);
    renderOpener();

    const dialog = await openLoading();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(within(dialog).queryByText('Loading…')).toBeNull();
    expect(within(dialog).queryByRole('textbox', { name: 'Skill name' })).toBeNull();

    // A submit (there's no field, but the form is still one) sends nothing.
    const form = closeButton().closest('form');

    if (form) fireEvent.submit(form);
    expect(fake.received('skills.create')).toEqual([]);
  });
});

describe('SkillLibraryDialog: adding', () => {
  it('adds the Skill in name order, clears the field and stays open', async () => {
    fake.seedSkill({ name: 'Behavioral stories' });
    fake.seedSkill({ name: 'System design' });
    await openLibrary();

    await addSkill('  Coding  ');

    await waitFor(() =>
      expect(activeNames()).toEqual(['Behavioral stories', 'Coding', 'System design']),
    );
    expect(fake.received('skills.create')).toEqual([{ name: 'Coding' }]);
    expect(nameField()).toHaveProperty('value', '');
    expect(library()).toBeDefined();
  });

  it('adds on Enter in the field, replacing the empty-library text with the list', async () => {
    await openLibrary();

    await userEvent.type(nameField(), 'Coding{Enter}');

    await waitFor(() => expect(activeNames()).toEqual(['Coding']));
    expect(screen.queryByText(/A skill is something you practice/)).toBeNull();
  });

  it('disables Add skill and Close, and Escape doesn’t close it, while a Skill is being added', async () => {
    const release = fake.hold('skills.create');
    await openLibrary();

    await addSkill('Coding');

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add skill' })).toHaveProperty('disabled', true),
    );
    expect(closeButton()).toHaveProperty('disabled', true);
    await userEvent.keyboard('{Escape}');
    expect(library()).toBeDefined();

    release();

    await waitFor(() => expect(activeNames()).toEqual(['Coding']));
    expect(closeButton()).toHaveProperty('disabled', false);
  });

  it.each([
    [false, 'You already have a skill with that name.'],
    [true, 'You have an archived skill with that name. Restore it instead.'],
  ])(
    'shows a taken name’s message by the field and keeps the text (archived: %s)',
    async (archived, message) => {
      fake.on('skills.create', nameTaken(archived));
      await openLibrary();

      await addSkill('Coding');

      expect(await screen.findByText(message)).toBeDefined();
      expect(nameField()).toHaveProperty('value', 'Coding');
      expect(nameField().getAttribute('aria-invalid')).toBe('true');
      expect(nameField().getAttribute('aria-describedby')).toContain(screen.getByText(message).id);
    },
  );

  it('says a name of only spaces is blank, and sends nothing', async () => {
    await openLibrary();

    await addSkill('   ');

    expect(await screen.findByText('Enter a skill name.')).toBeDefined();
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(fake.received('skills.create')).toEqual([]);

    await userEvent.type(nameField(), 'Coding');

    expect(screen.queryByText('Enter a skill name.')).toBeNull();
  });

  it(`disables the field and Add skill with a note once the library holds ${MAX_SKILLS} Skills`, async () => {
    // All but one archived: the collapsed Archived section renders no rows, so the test stays fast.
    for (let i = 0; i < MAX_SKILLS; i += 1) {
      fake.seedSkill({ name: `Skill ${i}`, archivedAt: i > 0 ? new Date() : null });
    }

    await openLibrary();

    expect(nameField()).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Add skill' })).toHaveProperty('disabled', true);
    expect(
      screen.getByText(
        `Your library is full: it holds at most ${MAX_SKILLS} skills, archived ones included.`,
      ),
    ).toBeDefined();

    // The list still works.
    await userEvent.click(screen.getByRole('button', { name: 'Archive Skill 0' }));
    await waitFor(() => expect(fake.received('skills.update')).toEqual([{ archived: true }]));
  });

  it('clears a taken name’s message once the name is changed', async () => {
    fake.on('skills.create', nameTaken(false));
    await openLibrary();

    await addSkill('Coding');
    expect(await screen.findByText('You already have a skill with that name.')).toBeDefined();

    await userEvent.type(nameField(), 's');

    expect(screen.queryByText('You already have a skill with that name.')).toBeNull();
    expect(nameField().getAttribute('aria-invalid')).not.toBe('true');
  });

  it('doesn’t send a name left in the field once the library fills up', async () => {
    // Only the two it archives are active: the rest stay in the collapsed Archived section.
    for (let i = 0; i < MAX_SKILLS - 1; i += 1) {
      fake.seedSkill({ name: `Skill ${i}`, archivedAt: i > 1 ? new Date() : null });
    }

    await openLibrary();
    await userEvent.type(nameField(), 'Coding');

    // Another tab adds the last Skill; archiving one here asks for the list again.
    fake.seedSkill({ name: `Skill ${MAX_SKILLS}` });
    await userEvent.click(screen.getByRole('button', { name: 'Archive Skill 0' }));
    await waitFor(() => expect(nameField()).toHaveProperty('disabled', true));
    expect(nameField()).toHaveProperty('value', 'Coding');

    // A submit (the field and Add skill are disabled, but the form is still one) sends nothing.
    const form = closeButton().closest('form');

    if (form) fireEvent.submit(form);

    // A request made after the submit, so one the submit made would have arrived by its end.
    await userEvent.click(screen.getByRole('button', { name: 'Archive Skill 1' }));
    await waitFor(() => expect(fake.received('skills.update')).toHaveLength(2));
    expect(fake.received('skills.create')).toEqual([]);
    expect(nameField()).toHaveProperty('value', 'Coding');
  });

  it('keeps the field enabled, without the note, below the limit', async () => {
    for (let i = 0; i < MAX_SKILLS - 1; i += 1) {
      fake.seedSkill({ name: `Skill ${i}`, archivedAt: new Date() });
    }

    await openLibrary();

    expect(nameField()).toHaveProperty('disabled', false);
    expect(screen.queryByText(/Your library is full/)).toBeNull();
  });
});

describe('SkillLibraryDialog: renaming', () => {
  const openRename = async (name: string) => {
    const button = screen.getByRole('button', { name: `Rename ${name}` });

    await userEvent.click(button);

    const dialog = await screen.findByRole('alertdialog', { name: `Rename ${name}` });

    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    return { button, dialog };
  };

  it('saves the new name, re-sorts the list and returns focus to the Rename button', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    fake.seedSkill({ name: 'Behavioral stories' });
    await openLibrary();

    const { button, dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    expect(field).toHaveProperty('value', 'Algorithms');
    expect(field.getAttribute('maxLength')).toBe(String(MAX_SKILL_NAME));

    await userEvent.clear(field);
    await userEvent.type(field, 'Data structures');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(activeNames()).toEqual(['Behavioral stories', 'Data structures']);
    expect(fake.received('skills.update')).toEqual([{ name: 'Data structures' }]);
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(button.getAttribute('aria-label')).toBe('Rename Data structures');
    expect(library()).toBeDefined();
  });

  it('shows a taken name’s message by the field and keeps the dialog open with the text', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    fake.on('skills.update', nameTaken(false));
    await openLibrary();

    const { dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, 'Coding');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await within(dialog).findByText('You already have a skill with that name.'),
    ).toBeDefined();
    expect(field).toHaveProperty('value', 'Coding');
    expect(field.getAttribute('aria-invalid')).toBe('true');

    await userEvent.type(field, 's');

    expect(within(dialog).queryByText('You already have a skill with that name.')).toBeNull();
    expect(field.getAttribute('aria-invalid')).not.toBe('true');
  });

  it('says what a new name changes, and shows Rename beside each Skill', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();

    expect(screen.getByRole('button', { name: 'Rename Algorithms' }).textContent).toBe('Rename');

    const { dialog } = await openRename('Algorithms');
    const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

    expect(description?.textContent).toBe('The new name shows wherever this skill is named.');
  });

  it('asks the server again for the Skills, the tree and the Personas after a rename', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    fake.seedPersona({ name: 'Backend engineer' });
    await openLibrary();
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Every persona', hidden: true }).textContent).toBe(
        'Backend engineer',
      ),
    );

    const { dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, 'Data structures');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(activeNames()).toEqual(['Data structures']));
    await waitFor(() => expect(fake.received('personas.list')).toHaveLength(2));
    expect(fake.received('skills.list')).toHaveLength(2);
    expect(fake.received('skills.tree')).toHaveLength(2);
  });

  it('says a name of only spaces is blank, keeps the dialog open and sends nothing', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();

    const { dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, '   ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText('Enter a skill name.')).toBeDefined();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(fake.received('skills.update')).toEqual([]);
  });

  it('changes nothing on Cancel, and returns focus to the Rename button', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();

    const { button, dialog } = await openRename('Algorithms');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), ' and more');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('skills.update')).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(library()).toBeDefined();
  });

  it('closes only Rename on Escape, without saving, and returns focus to the Rename button', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();

    const { button, dialog } = await openRename('Algorithms');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), ' and more');
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(library()).toBeDefined();
    expect(fake.received('skills.update')).toEqual([]);
    expect(activeNames()).toEqual(['Algorithms']);
    await waitFor(() => expect(document.activeElement).toBe(button));

    // A second Escape closes the library.
    await userEvent.keyboard('{Escape}');
    await libraryGone();
  });

  it('keeps Rename and the library open on Escape while the new name is being saved, then closes Rename', async () => {
    fake.seedSkill({ name: 'Algorithms' });

    const release = fake.hold('skills.update');
    await openLibrary();

    const { dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, 'Data structures');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fake.received('skills.update')).toHaveLength(1));
    await userEvent.keyboard('{Escape}');

    expect(screen.getByRole('alertdialog', { name: 'Rename Algorithms' })).toBeDefined();
    // Behind Rename the library is inert, hidden from the accessibility tree, but still open.
    expect(screen.getByRole('heading', { name: 'Skill library', hidden: true })).toBeDefined();

    release();

    await waitFor(() => expect(activeNames()).toEqual(['Data structures']));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(library()).toBeDefined();
  });

  it('doesn’t add a Skill on Enter in the rename field', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();
    await userEvent.type(nameField(), 'Coding');

    const { dialog } = await openRename('Algorithms');

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Name' }), '{Enter}');

    expect(fake.received('skills.create')).toEqual([]);
  });

  it('sends only the name saved once a blank one is corrected', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();

    const { dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Enter a skill name.')).toBeDefined();

    await userEvent.type(field, 'Coding');
    expect(within(dialog).queryByText('Enter a skill name.')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('skills.update')).toEqual([{ name: 'Coding' }]);
    expect(activeNames()).toEqual(['Coding']);
  });

  it('renames an archived Skill from the Archived section', async () => {
    fake.seedSkill({ name: 'Algorithms', archivedAt: new Date() });
    fake.seedSkill({ name: 'Coding' });
    await openLibrary();

    await userEvent.click(archivedToggle());

    const { dialog } = await openRename('Algorithms');
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    expect(field).toHaveProperty('value', 'Algorithms');

    await userEvent.clear(field);
    await userEvent.type(field, 'Data structures');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('skills.update')).toEqual([{ name: 'Data structures' }]);
    expect(
      within(screen.getByRole('list', { name: 'Archived' }))
        .getAllByRole('listitem')
        .map((item) => item.firstChild?.textContent),
    ).toEqual(['Data structures']);
    expect(activeNames()).toEqual(['Coding']);
  });
});

describe('SkillLibraryDialog: archiving and restoring', () => {
  it('moves an archived Skill to the collapsed Archived section, with a snackbar', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    fake.seedSkill({ name: 'Coding' });
    await openLibrary();

    await userEvent.click(screen.getByRole('button', { name: 'Archive Algorithms' }));

    await waitFor(() => expect(activeNames()).toEqual(['Coding']));
    expect(fake.received('skills.update')).toEqual([{ archived: true }]);

    const toggle = archivedToggle();

    expect(toggle.textContent).toBe('Archived (1)');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // The pressed button is gone, so focus moves to the section it went to.
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    expect(screen.queryByRole('list', { name: 'Archived' })).toBeNull();

    // A confirmation, not an error: a polite snackbar, no alert.
    expect(await screen.findByText('Archived Algorithms.')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      within(screen.getByRole('list', { name: 'Archived' }))
        .getAllByRole('listitem')
        .map((item) => item.firstChild?.textContent),
    ).toEqual(['Algorithms']);
  });

  it('moves a restored Skill back to the list, in name order, focusing the Archived toggle', async () => {
    fake.seedSkill({ name: 'Algorithms', archivedAt: new Date() });
    fake.seedSkill({ name: 'Behavioral stories', archivedAt: new Date() });
    fake.seedSkill({ name: 'Coding' });
    await openLibrary();

    expect(archivedToggle().textContent).toBe('Archived (2)');
    await userEvent.click(archivedToggle());
    await userEvent.click(screen.getByRole('button', { name: 'Restore Algorithms' }));

    await waitFor(() => expect(activeNames()).toEqual(['Algorithms', 'Coding']));
    expect(fake.received('skills.update')).toEqual([{ archived: false }]);
    expect(archivedToggle().textContent).toBe('Archived (1)');
    await waitFor(() => expect(document.activeElement).toBe(archivedToggle()));
    expect(await screen.findByText('Restored Algorithms.')).toBeDefined();
  });

  it('shows Archive beside an active Skill and Restore beside an archived one', async () => {
    fake.seedSkill({ name: 'Algorithms', archivedAt: new Date() });
    fake.seedSkill({ name: 'Coding' });
    await openLibrary();

    await userEvent.click(archivedToggle());

    expect(screen.getByRole('button', { name: 'Archive Coding' }).textContent).toBe('Archive');
    expect(screen.getByRole('button', { name: 'Restore Algorithms' }).textContent).toBe('Restore');
  });

  it('moves focus only once per archive, not again when a Skill is added later', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    await openLibrary();

    await userEvent.click(screen.getByRole('button', { name: 'Archive Algorithms' }));
    await waitFor(() => expect(document.activeElement).toBe(archivedToggle()));

    await userEvent.type(nameField(), 'Coding{Enter}');

    await waitFor(() => expect(activeNames()).toEqual(['Coding']));
    expect(document.activeElement).toBe(nameField());
  });

  it('archives a Skill whose answer comes after the library is closed, and stays usable', async () => {
    fake.seedSkill({ name: 'Algorithms' });

    const release = fake.hold('skills.update');
    await openLibrary();

    await userEvent.click(screen.getByRole('button', { name: 'Archive Algorithms' }));
    await waitFor(() => expect(fake.received('skills.update')).toHaveLength(1));
    await userEvent.click(closeButton());
    await libraryGone();

    release();

    expect(await screen.findByText('Archived Algorithms.')).toBeDefined();
    expect(document.activeElement).toBe(opener());

    await userEvent.click(opener());

    expect(await screen.findByRole('dialog', { name: 'Skill library' })).toBeDefined();
  });

  it('focuses the name field once nothing is archived any more', async () => {
    fake.seedSkill({ name: 'Algorithms', archivedAt: new Date() });
    await openLibrary();

    await userEvent.click(archivedToggle());
    await userEvent.click(screen.getByRole('button', { name: 'Restore Algorithms' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull());
    expect(activeNames()).toEqual(['Algorithms']);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
  });

  it('focuses Close once nothing is archived any more in a full library', async () => {
    fake.seedSkill({ name: 'Skill 0', archivedAt: new Date() });

    for (let i = 1; i < MAX_SKILLS; i += 1) fake.seedSkill({ name: `Skill ${i}` });

    await openLibrary();
    expect(nameField()).toHaveProperty('disabled', true);

    await userEvent.click(archivedToggle());
    await userEvent.click(screen.getByRole('button', { name: 'Restore Skill 0' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(closeButton()));
  });

  it('asks the server again for the Skills, the tree and the Personas shown beside them', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    fake.seedPersona({ name: 'Backend engineer' });
    await openLibrary();
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Every persona', hidden: true }).textContent).toBe(
        'Backend engineer',
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Archive Algorithms' }));

    await waitFor(() => expect(archivedToggle().textContent).toBe('Archived (1)'));
    expect(fake.received('skills.list')).toHaveLength(2);
    expect(fake.received('skills.tree')).toHaveLength(2);
    expect(fake.received('personas.list')).toHaveLength(2);
  });

  it('shows a failure in an error snackbar and leaves the Skill where it was', async () => {
    fake.seedSkill({ name: 'Algorithms' });
    fake.on('skills.update', serverError);
    await openLibrary();

    await userEvent.click(screen.getByRole('button', { name: 'Archive Algorithms' }));

    expect((await screen.findByRole('alert', { hidden: true })).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(activeNames()).toEqual(['Algorithms']);
  });
});

describe('useSkills', () => {
  it('returns every Skill, archived ones included, and follows a rename in the library', async () => {
    fake.seedSkill({ name: 'Algorithms', archivedAt: new Date() });
    fake.seedSkill({ name: 'Coding' });
    await openLibrary();

    const every = screen.getByRole('status', { name: 'Every skill', hidden: true });

    await waitFor(() => expect(every.textContent).toBe('Algorithms, Coding'));

    await userEvent.click(screen.getByRole('button', { name: 'Rename Coding' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Rename Coding' });
    const field = within(dialog).getByRole('textbox', { name: 'Name' });

    await userEvent.clear(field);
    await userEvent.type(field, 'Live coding');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(every.textContent).toBe('Algorithms, Live coding'));
    // One list for both: the dialog and the hook share the module's query.
    expect(fake.received('skills.list').length).toBeLessThanOrEqual(2);
  });
});
