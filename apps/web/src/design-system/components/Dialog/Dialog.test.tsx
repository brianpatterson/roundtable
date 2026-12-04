import { AlertDialog } from '@base-ui/react/alert-dialog';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import tokensCss from '../../tokens/tokens.css?raw';
import { Button } from '../Button/Button';
import dialogCss from './Dialog.module.css?raw';
import { Dialog } from './Dialog';

// A caller like the real ones: a button opens the dialog, and its own Cancel closes it.
function Example({
  pending = false,
  onOpenChange = () => undefined,
  extraAction,
}: {
  readonly pending?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly extraAction?: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>Delete</Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        title="Delete draft?"
        description="You can't undo this."
        pending={pending}
        actions={
          <>
            {extraAction}
            <Button variant="text" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button>Confirm</Button>
          </>
        }
      />
    </>
  );
}

const open = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }));

  return screen.findByRole('alertdialog');
};

describe('Dialog', () => {
  it('is an alert dialog labelled by its title and described by its description', async () => {
    render(<Example />);
    const dialog = await open();

    expect(screen.getByRole('alertdialog', { name: 'Delete draft?' })).toBe(dialog);
    expect(dialog.getAttribute('aria-describedby')).toBe(
      screen.getByText("You can't undo this.").id,
    );
  });

  it('moves focus inside when it opens and keeps it there', async () => {
    render(<Example />);
    const dialog = await open();

    // Base UI moves focus in on the next frame.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const confirm = screen.getByRole('button', { name: 'Confirm' });

    expect(document.activeElement).toBe(cancel);

    await userEvent.tab();

    expect(document.activeElement).toBe(confirm);

    // Past the last button, Base UI's focus guard sends focus back to the first, not the page.
    await userEvent.tab();
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    await userEvent.tab({ shift: true });
    await waitFor(() => expect(document.activeElement).toBe(confirm));
  });

  it('closes on Escape and returns focus to the button that opened it', async () => {
    render(<Example />);
    await open();
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
  });

  it('stays open on Escape while pending', async () => {
    const onOpenChange = vi.fn();
    render(<Example pending onOpenChange={onOpenChange} />);
    await open();
    await userEvent.keyboard('{Escape}');

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).not.toBeNull();
  });

  it('blocks every close Base UI starts while pending, not only Escape', async () => {
    const onOpenChange = vi.fn();
    render(
      <Example
        pending
        onOpenChange={onOpenChange}
        extraAction={<AlertDialog.Close>Dismiss</AlertDialog.Close>}
      />,
    );
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).not.toBeNull();
  });

  it('closes from its own Cancel button', async () => {
    render(<Example />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  // jsdom applies no stylesheets, so the styles are checked as text (ADR-0024: tokens, not values).
  it('dims the page with the scrim token, defined for light and dark themes', () => {
    const backdrop = /\.backdrop \{[^}]*\}/.exec(dialogCss)?.[0] ?? '';

    expect(backdrop).toContain('background: var(--ds-color-scrim);');
    expect(dialogCss).not.toContain('color-mix');
    expect(tokensCss).toMatch(/--ds-color-scrim: light-dark\(.+, .+\);/);
  });
});
