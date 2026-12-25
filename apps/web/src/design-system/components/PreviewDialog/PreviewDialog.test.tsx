import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../Button/Button';
import previewDialogCss from './PreviewDialog.module.css?raw';
import { PreviewDialog } from './PreviewDialog';

// A caller like the real one: a button opens it, its own Close closes it.
function Example({
  description,
  onOpenChange = () => undefined,
  withReturnTarget = false,
}: {
  readonly description?: ReactNode;
  readonly onOpenChange?: (open: boolean) => void;
  readonly withReturnTarget?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const target = useRef<HTMLButtonElement>(null);

  const change = (next: boolean) => {
    onOpenChange(next);
    setOpen(next);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)}>Preview</Button>
      {withReturnTarget ? <Button ref={target}>Elsewhere</Button> : null}
      <PreviewDialog
        open={open}
        onOpenChange={change}
        title="Resume, as it will be sent"
        description={description}
        returnFocusTo={withReturnTarget ? target : undefined}
        actions={
          <>
            <Button variant="outlined">Download</Button>
            <Button variant="text" onClick={() => change(false)}>
              Close
            </Button>
          </>
        }
      >
        <p>The pages</p>
      </PreviewDialog>
    </>
  );
}

const open = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Preview' }));

  return screen.findByRole('dialog');
};

describe('PreviewDialog', () => {
  it('is a dialog, not an alert dialog, labelled by its title', async () => {
    render(<Example />);
    const dialog = await open();

    expect(screen.getByRole('dialog', { name: 'Resume, as it will be sent' })).toBe(dialog);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
  });

  it('is described by its description when it has one', async () => {
    render(<Example description="Pending suggestions aren’t in it." />);
    const dialog = await open();

    expect(dialog.getAttribute('aria-describedby')).toBe(
      screen.getByText('Pending suggestions aren’t in it.').id,
    );
  });

  it('shows what it holds, then its actions', async () => {
    render(<Example />);
    await open();

    expect(
      screen
        .getByText('The pages')
        .compareDocumentPosition(screen.getByRole('button', { name: 'Download' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('lets the keyboard reach what it shows to scroll it, a region named by its title', async () => {
    render(<Example />);
    const dialog = await open();
    const body = screen.getByRole('region', { name: 'Resume, as it will be sent' });

    expect(body.textContent).toBe('The pages');
    expect(dialog.contains(body)).toBe(true);

    body.blur();
    screen.getByRole('button', { name: 'Close' }).focus();
    await userEvent.tab();
    await waitFor(() => expect(document.activeElement).toBe(body));
  });

  it('closes on its Close and returns focus to what opened it', async () => {
    render(<Example />);
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Preview' }));
  });

  it('closes on Escape', async () => {
    const onOpenChange = vi.fn();
    render(<Example onOpenChange={onOpenChange} />);
    await open();
    await userEvent.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Preview' }));
  });

  it('closes on a click outside it', async () => {
    const onOpenChange = vi.fn();
    render(<Example onOpenChange={onOpenChange} />);
    await open();
    // The modal backdrop takes pointer events from the page; the click lands outside the popup.
    await userEvent.setup({ pointerEventsCheck: 0 }).click(document.body);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('returns focus to returnFocusTo when given', async () => {
    render(<Example withReturnTarget />);
    await open();
    await userEvent.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Elsewhere' })),
    );
  });

  it('shows no words of its own', async () => {
    render(<Example description="Pending suggestions aren’t in it." />);
    const dialog = await open();

    expect(dialog.textContent).toBe(
      'Resume, as it will be sent' +
        'Pending suggestions aren’t in it.' +
        'The pages' +
        'Download' +
        'Close',
    );
  });

  // jsdom applies no stylesheets, so the layout is checked as text (ADR-0024: tokens, not values).
  describe('layout', () => {
    const rule = (selector: string) =>
      new RegExp(`\\.${selector} \\{[^}]*\\}`).exec(previewDialogCss)?.[0] ?? '';

    it('is wide and centered, its height capped by the viewport', () => {
      const popup = rule('popup');

      expect(popup).toContain('top: 50%;');
      expect(popup).toContain('left: 50%;');
      expect(popup).toContain('width: 56rem;');
      expect(popup).toContain('max-width: calc(100vw - 2 * var(--ds-space-6));');
      expect(popup).toContain('height: calc(100dvh - 2 * var(--ds-space-6));');
    });

    it('scrolls only its content', () => {
      expect(rule('body')).toContain('overflow-y: auto;');
      expect(rule('title')).toContain('flex-shrink: 0;');
      expect(rule('actions')).toContain('flex-shrink: 0;');
    });

    it('takes the whole width on a phone', () => {
      expect(previewDialogCss).toMatch(
        /@media \(width < 600px\) \{\s*\.popup \{[^}]*width: 100vw;[^}]*max-width: 100vw;/,
      );
    });

    it('dims the page with the scrim token and uses only tokens for color', () => {
      expect(rule('backdrop')).toContain('background: var(--ds-color-scrim);');
      expect(previewDialogCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|color-mix/i);
    });
  });
});
