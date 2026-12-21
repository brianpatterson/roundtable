import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FileButton } from './FileButton';

const resume = () => new File(['# Ada'], 'resume.md', { type: 'text/markdown' });

const button = () => screen.getByRole('button', { name: 'Import' });

// The file input the button opens: hidden from everyone but the picker, so found beside it.
const input = () => {
  const found = button().parentElement?.querySelector('input[type="file"]');

  if (!(found instanceof HTMLInputElement)) throw new Error('No file input beside the button');

  return found;
};

describe('FileButton', () => {
  it('is one button named by its label, holding a hidden file input with `accept`', async () => {
    render(<FileButton label="Import" accept=".docx,.md,.txt" onFile={() => {}} />);

    expect(button().textContent).toBe('Import');
    expect(input().accept).toBe('.docx,.md,.txt');
    expect(input().tabIndex).toBe(-1);
    expect(input().getAttribute('aria-hidden')).toBe('true');

    await userEvent.tab();
    expect(document.activeElement).toBe(button());
    await userEvent.tab();
    expect(document.activeElement).toBe(document.body);
  });

  it.each(['{Enter}', ' '])('opens the file picker on %j, as on a click', async (key) => {
    render(<FileButton label="Import" accept=".md" onFile={() => {}} />);

    const click = vi.spyOn(input(), 'click');

    button().focus();
    await userEvent.keyboard(key);
    expect(click).toHaveBeenCalledOnce();

    await userEvent.click(button());
    expect(click).toHaveBeenCalledTimes(2);
  });

  it('calls onFile once with the file chosen', async () => {
    const onFile = vi.fn();
    const file = resume();

    render(<FileButton label="Import" accept=".md" onFile={onFile} />);
    await userEvent.upload(input(), file);

    expect(onFile).toHaveBeenCalledOnce();
    expect(onFile).toHaveBeenCalledWith(file);
  });

  it('calls onFile again when the same file is chosen twice in a row', async () => {
    const onFile = vi.fn();
    const file = resume();

    render(<FileButton label="Import" accept=".md" onFile={onFile} />);
    await userEvent.upload(input(), file);
    await userEvent.upload(input(), file);

    expect(onFile).toHaveBeenCalledTimes(2);
    expect(input().value).toBe('');
  });

  it('calls nothing when the picker is cancelled', async () => {
    const onFile = vi.fn();

    render(<FileButton label="Import" accept=".md" onFile={onFile} />);
    await userEvent.upload(input(), []);

    expect(onFile).not.toHaveBeenCalled();
  });

  it('can’t be activated, and is announced disabled, while disabled', async () => {
    const onFile = vi.fn();

    render(<FileButton label="Import" accept=".md" onFile={onFile} disabled />);

    const click = vi.spyOn(input(), 'click');

    expect(button()).toHaveProperty('disabled', true);
    await userEvent.click(button());
    await userEvent.upload(input(), resume());

    expect(click).not.toHaveBeenCalled();
    expect(onFile).not.toHaveBeenCalled();
  });
});
