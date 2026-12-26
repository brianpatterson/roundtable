import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Disclosure, type DisclosureProps } from './Disclosure';

function Example({
  startsOpen = false,
  ...props
}: Partial<DisclosureProps> & { readonly startsOpen?: boolean }) {
  const [open, setOpen] = useState(startsOpen);

  return (
    <Disclosure title="Notes" open={open} onOpenChange={setOpen} {...props}>
      <input aria-label="Note" />
    </Disclosure>
  );
}

const toggle = () => screen.getByRole('button', { name: 'Notes' });

describe('Disclosure', () => {
  it('opens and closes its content, saying which', async () => {
    render(<Example />);

    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('textbox')).toBeNull();

    await userEvent.click(toggle());

    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Note' })).toBeDefined();

    await userEvent.click(toggle());

    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens from the keyboard, keeping focus', async () => {
    render(<Example />);
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');

    expect(screen.getByRole('textbox')).toBeDefined();
    expect(document.activeElement).toBe(toggle());
  });

  it('keeps what was typed while closed', async () => {
    render(<Example startsOpen />);
    await userEvent.type(screen.getByRole('textbox'), 'Ask about on-call');
    await userEvent.click(toggle());
    await userEvent.click(toggle());

    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Ask about on-call');
  });

  it.each([3, 4, 5] as const)('is an h%i when asked', (level) => {
    render(<Example level={level} />);

    expect(screen.getByRole('heading', { level, name: 'Notes' })).toBeDefined();
  });

  it('is named by its title alone, and described by its summary', () => {
    render(<Example summary="2 of 5 done" />);

    const id = toggle().getAttribute('aria-describedby') ?? '';

    expect(document.getElementById(id)?.textContent).toBe('2 of 5 done');
  });

  it('has no description without a summary', () => {
    render(<Example />);

    expect(toggle().hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows its actions outside the heading, leaving it as it was when one is used', async () => {
    render(<Example actions={<button type="button">Delete</button>} />);

    const action = screen.getByRole('button', { name: 'Delete' });

    expect(screen.getByRole('heading').contains(action)).toBe(false);
    await userEvent.click(action);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });
});
