import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Fab } from './Fab';

describe('Fab', () => {
  it('is a button named by its label, with the icon hidden from screen readers', async () => {
    const onClick = vi.fn();
    const ref = createRef<HTMLButtonElement>();

    render(
      <Fab label="New application" onClick={onClick} ref={ref}>
        <svg data-testid="icon" />
      </Fab>,
    );

    const button = screen.getByRole('button', { name: 'New application' });

    expect(button.getAttribute('type')).toBe('button');
    expect(ref.current).toBe(button);
    expect(screen.getByTestId('icon').parentElement?.getAttribute('aria-hidden')).toBe('true');

    await userEvent.click(button);

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('ignores clicks while disabled', async () => {
    const onClick = vi.fn();

    render(
      <Fab label="New application" onClick={onClick} disabled>
        <svg />
      </Fab>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'New application' }));

    expect(onClick).not.toHaveBeenCalled();
  });
});
