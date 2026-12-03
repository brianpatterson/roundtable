import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { IconButton } from './IconButton';

describe('IconButton', () => {
  it('is a button named by its label, with the icon hidden from screen readers', async () => {
    const onClick = vi.fn();

    render(
      <IconButton label="Open navigation" onClick={onClick}>
        <svg data-testid="icon" />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: 'Open navigation' });

    expect(button.getAttribute('type')).toBe('button');
    expect(screen.getByTestId('icon').parentElement?.getAttribute('aria-hidden')).toBe('true');

    await userEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('ignores clicks while disabled', async () => {
    const onClick = vi.fn();

    render(
      <IconButton label="Open navigation" onClick={onClick} disabled>
        <svg />
      </IconButton>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    expect(onClick).not.toHaveBeenCalled();
  });
});
