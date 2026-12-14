import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PasswordField } from './PasswordField';

const field = () => screen.getByLabelText<HTMLInputElement>('Password');
const toggle = () => screen.getByRole('button', { name: 'Show password' });

describe('PasswordField', () => {
  it('hides what was typed until the eye button is pressed, and hides it again after', async () => {
    render(<PasswordField label="Password" showLabel="Show password" />);
    await userEvent.type(field(), 'correct horse');

    expect(field().type).toBe('password');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    await userEvent.click(toggle());

    expect(field().type).toBe('text');
    expect(field().value).toBe('correct horse');
    expect(toggle().getAttribute('aria-pressed')).toBe('true');

    await userEvent.click(toggle());

    expect(field().type).toBe('password');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('is never spellchecked, autocapitalized or autocorrected, shown or not', async () => {
    render(<PasswordField label="Password" showLabel="Show password" />);

    for (const pressed of [false, true]) {
      if (pressed) await userEvent.click(toggle());

      expect(field().getAttribute('spellcheck')).toBe('false');
      expect(field().getAttribute('autocapitalize')).toBe('none');
      expect(field().getAttribute('autocorrect')).toBe('off');
    }
  });

  it("doesn't submit the form it's in", async () => {
    let submitted = false;
    render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitted = true;
        }}
      >
        <PasswordField label="Password" showLabel="Show password" />
      </form>,
    );
    await userEvent.click(toggle());

    expect(submitted).toBe(false);
  });
});
