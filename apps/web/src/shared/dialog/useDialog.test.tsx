import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Alert, Button, Dialog, FormDialog, TextField } from '../../design-system';
import { useDialog, useDialogMutation, type DialogState } from './index';

// The lifecycle through its interface, as a caller uses it: a body holding a field and a request,
// in a FormDialog (New company) or a Dialog (Rename, about a subject). Each request answers only
// when the test says so, through `answer`.

let answer: (outcome: 'ok' | 'fail') => void;

/** Sends a request the test answers with `answer`, and records what was sent. */
const sent: string[] = [];

const send = (value: string) =>
  new Promise<string>((resolve, reject) => {
    sent.push(value);
    answer = (outcome) => (outcome === 'ok' ? resolve(value) : reject(new Error('Refused')));
  });

/** Finishes what the caller's success does; set once the request has succeeded. */
let finishSuccess: (() => void) | undefined;

/** Waits for the request to succeed, and answers with what finishes the caller's success. */
const succeeded = async () => {
  await waitFor(() => expect(finishSuccess).toBeDefined());

  return finishSuccess ?? (() => undefined);
};

function NewCompany({ dialog }: { readonly dialog: DialogState<void> }) {
  const [name, setName] = useState('');

  const create = useDialogMutation(dialog, {
    mutationFn: send,
    onSuccess: () =>
      new Promise<void>((resolve) => {
        finishSuccess = resolve;
      }),
  });

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title="New company"
      onSubmit={() => create.mutate(name)}
      pending={create.isPending}
      actions={
        <>
          <Button variant="text" disabled={create.isPending} onClick={dialog.close}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            Add
          </Button>
        </>
      }
    >
      <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      {create.error && <Alert tone="error">{create.error.message}</Alert>}
    </FormDialog>
  );
}

function Rename({ dialog }: { readonly dialog: DialogState<string> }) {
  const [name, setName] = useState(dialog.subject);
  const rename = useDialogMutation(dialog, { mutationFn: send });

  return (
    <>
      {/* Outside the popup, so it can be read once the dialog has gone. */}
      <p>{`Last renamed: ${dialog.subject}`}</p>
      <Dialog
        open={dialog.open}
        onOpenChange={dialog.onOpenChange}
        title={`Rename ${dialog.subject}`}
        description="Give it a new name."
        pending={rename.isPending}
        actions={
          <>
            <Button variant="text" disabled={rename.isPending} onClick={dialog.close}>
              Cancel
            </Button>
            <Button disabled={rename.isPending} onClick={() => rename.mutate(name)}>
              Save
            </Button>
          </>
        }
      >
        <TextField label="New name" value={name} onChange={(e) => setName(e.target.value)} />
        {rename.error && <Alert tone="error">{rename.error.message}</Alert>}
      </Dialog>
    </>
  );
}

function Caller() {
  const newCompany = useDialog((dialog) => <NewCompany dialog={dialog} />);
  const rename = useDialog<string>((dialog) => <Rename dialog={dialog} />);

  return (
    <>
      <Button onClick={newCompany.open}>New company</Button>
      <Button onClick={() => rename.open('Acme')}>Rename Acme</Button>
      <Button onClick={() => rename.open('Globex')}>Rename Globex</Button>
      {newCompany.dialog}
      {rename.dialog}
    </>
  );
}

function renderCaller() {
  sent.length = 0;
  finishSuccess = undefined;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Caller />
    </QueryClientProvider>,
  );
}

const openNewCompany = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'New company' }));

  return screen.findByRole('dialog', { name: 'New company' });
};

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);

describe('useDialog', () => {
  it('opens empty, with no error, after a try that was typed into and failed', async () => {
    renderCaller();
    await openNewCompany();
    await userEvent.type(field('Name'), 'Acme{Enter}');
    answer('fail');
    expect((await screen.findByRole('alert')).textContent).toBe('Refused');

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await openNewCompany();
    expect(field('Name').value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens empty again after a try that succeeded', async () => {
    renderCaller();
    await openNewCompany();
    await userEvent.type(field('Name'), 'Acme{Enter}');
    answer('ok');
    (await succeeded())();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await openNewCompany();
    expect(field('Name').value).toBe('');
  });

  it('closes once the request succeeds and the caller’s success has finished, not before', async () => {
    renderCaller();
    await openNewCompany();
    await userEvent.type(field('Name'), 'Acme{Enter}');
    answer('ok');

    // The request has answered, but what success does (a list asked again) is still running.
    const finish = await succeeded();

    expect(screen.getByRole('dialog', { name: 'New company' })).toBeDefined();

    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New company' }));
  });

  it('stays open on Escape while a FormDialog’s request is pending, then shows its failure', async () => {
    renderCaller();
    await openNewCompany();
    await userEvent.type(field('Name'), 'Acme{Enter}');
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add' }).disabled).toBe(true),
    );

    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'New company' })).toBeDefined();

    answer('fail');
    expect((await screen.findByRole('alert')).textContent).toBe('Refused');
    expect(field('Name').value).toBe('Acme');
  });

  it('stays open on Escape while a Dialog’s request is pending, then closes when it succeeds', async () => {
    renderCaller();
    await userEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    await screen.findByRole('alertdialog', { name: 'Rename Acme' });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true),
    );

    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog', { name: 'Rename Acme' })).toBeDefined();

    answer('ok');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('closes on Escape when nothing is pending, sending nothing', async () => {
    renderCaller();
    await openNewCompany();
    await userEvent.type(field('Name'), 'Acme');
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('opens about its subject, and keeps it once closed, until the next opening', async () => {
    renderCaller();
    await userEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    await screen.findByRole('alertdialog', { name: 'Rename Acme' });
    expect(field('New name').value).toBe('Acme');

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // What the closing dialog's title is read from is still the subject it was opened about.
    expect(screen.getByText('Last renamed: Acme')).toBeDefined();

    await userEvent.click(screen.getByRole('button', { name: 'Rename Globex' }));
    await screen.findByRole('alertdialog', { name: 'Rename Globex' });
    expect(field('New name').value).toBe('Globex');
  });

  it('keeps two dialogs rendered side by side apart, leaving nothing behind when the page goes', async () => {
    const queryClient = new QueryClient();

    const page = (shown: boolean) => (
      <QueryClientProvider client={queryClient}>{shown && <Caller />}</QueryClientProvider>
    );

    const { rerender } = render(page(true));

    await userEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    await screen.findByRole('alertdialog', { name: 'Rename Acme' });
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await openNewCompany();

    // The page goes (another one opens) while New company is open, as after adding.
    rerender(page(false));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('opens about a new subject with no error from the last one', async () => {
    renderCaller();
    await userEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    await screen.findByRole('alertdialog', { name: 'Rename Acme' });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    answer('fail');
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await userEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    await screen.findByRole('alertdialog', { name: 'Rename Acme' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
