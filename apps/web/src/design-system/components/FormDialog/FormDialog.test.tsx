import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../Button/Button';
import { TextField } from '../TextField/TextField';
import formDialogCss from './FormDialog.module.css?raw';
import { FormDialog } from './FormDialog';

interface ExampleProps {
  readonly pending?: boolean;
  readonly description?: ReactNode;
  readonly onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  readonly onOpenChange?: (open: boolean) => void;
  readonly extraAction?: ReactNode;
  readonly withReturnTarget?: boolean;
}

// A caller like the real ones: a button opens the dialog, its own Cancel closes it, and its submit
// button is disabled while the request is pending.
function Example({
  pending = false,
  description,
  onSubmit = () => undefined,
  onOpenChange = () => undefined,
  extraAction,
  withReturnTarget = false,
}: ExampleProps) {
  const [open, setOpen] = useState(false);
  const target = useRef<HTMLButtonElement>(null);

  const change = (next: boolean) => {
    onOpenChange(next);
    setOpen(next);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>New company</Button>
      {withReturnTarget ? <Button ref={target}>Elsewhere</Button> : null}
      <FormDialog
        open={open}
        onOpenChange={change}
        title="Add a company"
        description={description}
        onSubmit={onSubmit}
        pending={pending}
        returnFocusTo={withReturnTarget ? target : undefined}
        actions={
          <>
            {extraAction}
            <Button variant="text" type="button" onClick={() => change(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Add
            </Button>
          </>
        }
      >
        <TextField label="Name" />
        <TextField label="Website" />
      </FormDialog>
    </>
  );
}

const open = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'New company' }));

  return screen.findByRole('dialog');
};

describe('FormDialog', () => {
  it('is a dialog, not an alert dialog, labelled by its title', async () => {
    render(<Example />);
    const dialog = await open();

    expect(screen.getByRole('dialog', { name: 'Add a company' })).toBe(dialog);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
  });

  it('is described by its description when it has one', async () => {
    render(<Example description="It shows in your list." />);
    const dialog = await open();

    expect(dialog.getAttribute('aria-describedby')).toBe(
      screen.getByText('It shows in your list.').id,
    );
  });

  it('moves focus to the first field when it opens and keeps it inside', async () => {
    render(<Example />);
    const dialog = await open();
    const name = screen.getByLabelText('Name');

    // Base UI moves focus in on the next frame.
    await waitFor(() => expect(document.activeElement).toBe(name));

    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('Website'));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }));

    // Past the last button, Base UI's focus guard sends focus back to the first field.
    await userEvent.tab();
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('puts the fields and the actions in one form, fields first', async () => {
    render(<Example />);
    await open();
    const form = screen.getByLabelText('Name').closest('form');

    expect(form).not.toBeNull();
    expect(form?.contains(screen.getByRole('button', { name: 'Add' }))).toBe(true);
    expect(
      screen
        .getByLabelText('Website')
        .compareDocumentPosition(screen.getByRole('button', { name: 'Cancel' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('submits on Enter in a field, preventing the default', async () => {
    const onSubmit = vi.fn<(event: FormEvent<HTMLFormElement>) => void>();
    render(<Example onSubmit={onSubmit} />);
    await open();
    await userEvent.type(screen.getByLabelText('Name'), 'Acme{Enter}');

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]?.[0].defaultPrevented).toBe(true);
  });

  it('submits from its submit action', async () => {
    const onSubmit = vi.fn();
    render(<Example onSubmit={onSubmit} />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("doesn't let its submit reach a form it's rendered inside", async () => {
    const outer = vi.fn();
    const onSubmit = vi.fn();
    render(
      <form onSubmit={outer}>
        <Example onSubmit={onSubmit} />
      </form>,
    );
    await open();
    await userEvent.type(screen.getByLabelText('Name'), 'Acme{Enter}');

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it('still calls onSubmit while pending', async () => {
    const onSubmit = vi.fn();
    render(<Example pending onSubmit={onSubmit} />);
    await open();
    // The caller's disabled submit button is what stops Enter while pending (implicit
    // submission skips a disabled default button), so submit the form itself.
    screen.getByLabelText('Name').closest('form')?.requestSubmit();

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('closes on Escape and returns focus to the button that opened it', async () => {
    const onOpenChange = vi.fn();
    render(<Example onOpenChange={onOpenChange} />);
    await open();
    await userEvent.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New company' }));
  });

  it('returns focus to returnFocusTo when given', async () => {
    render(<Example withReturnTarget />);
    await open();
    await userEvent.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Elsewhere' })),
    );
  });

  it('stays open on Escape while pending', async () => {
    const onOpenChange = vi.fn();
    render(<Example pending onOpenChange={onOpenChange} />);
    await open();
    await userEvent.keyboard('{Escape}');

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).not.toBeNull();
  });

  it('blocks every close Base UI starts while pending, not only Escape', async () => {
    const onOpenChange = vi.fn();
    render(
      <Example
        pending
        onOpenChange={onOpenChange}
        extraAction={<BaseDialog.Close>Dismiss</BaseDialog.Close>}
      />,
    );
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).not.toBeNull();
  });

  it('stays open when the user clicks outside it', async () => {
    const onOpenChange = vi.fn();
    render(<Example onOpenChange={onOpenChange} />);
    await open();
    // The modal backdrop takes pointer events from the page; the click lands outside the popup.
    await userEvent.setup({ pointerEventsCheck: 0 }).click(document.body);

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).not.toBeNull();
  });

  it('shows no words of its own', async () => {
    render(<Example description="It shows in your list." />);
    const dialog = await open();

    expect(dialog.textContent).toBe(
      'Add a company' + 'It shows in your list.' + 'Name' + 'Website' + 'Cancel' + 'Add',
    );
  });

  // jsdom applies no stylesheets, so the layout is checked as text (ADR-0024: tokens, not values).
  describe('layout', () => {
    const rule = (selector: string) =>
      new RegExp(`\\.${selector} \\{[^}]*\\}`).exec(formDialogCss)?.[0] ?? '';

    it("is one centered dialog with Dialog's width and a capped height", () => {
      const popup = rule('popup');

      expect(popup).toContain('top: 50%;');
      expect(popup).toContain('left: 50%;');
      expect(popup).toContain('width: 28rem;');
      expect(popup).toContain('max-width: calc(100vw - 2 * var(--ds-space-6));');
      expect(popup).toContain('max-height: calc(100dvh - 2 * var(--ds-space-6));');
      expect(formDialogCss).not.toContain('@media');
      expect(formDialogCss).not.toContain('composes:');
    });

    it('stacks the fields in a column that alone scrolls, with room for focus rings', () => {
      const body = rule('body');

      expect(body).toContain('flex-direction: column;');
      expect(body).toContain('gap: var(--ds-space-4);');
      expect(body).toContain('overflow-y: auto;');
      expect(body).toContain('padding: var(--ds-space-1);');
      expect(rule('title')).toContain('flex-shrink: 0;');
    });

    it('pins the actions in an end-aligned row at the bottom', () => {
      const actions = rule('actions');

      expect(actions).toContain('display: flex;');
      expect(actions).toContain('justify-content: flex-end;');
      expect(actions).toContain('flex-shrink: 0;');
    });

    it('dims the page with the scrim token and uses only tokens for color', () => {
      expect(rule('backdrop')).toContain('background: var(--ds-color-scrim);');
      expect(formDialogCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|color-mix/i);
    });
  });
});
