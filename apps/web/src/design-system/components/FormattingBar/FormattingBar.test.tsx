import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FormattingBar } from './FormattingBar';

const ITEMS = [
  { id: 'bold', label: 'Bold', tooltip: 'Bold (Ctrl+B)', shortcut: 'Control+B', icon: <svg /> },
  { id: 'italic', label: 'Italic', tooltip: 'Italic (Ctrl+I)', icon: <svg /> },
  { id: 'divider', label: 'Divider', tooltip: 'Divider', icon: <svg /> },
] as const;

const renderBar = (disabled = false) => {
  const onAction = vi.fn<(id: (typeof ITEMS)[number]['id']) => void>();

  render(
    <>
      <button type="button">Before</button>
      <FormattingBar label="Formatting" items={ITEMS} onAction={onAction} disabled={disabled} />
      <button type="button">After</button>
    </>,
  );

  return onAction;
};

const button = (name: string) => screen.getByRole('button', { name });

describe('FormattingBar', () => {
  it('is a toolbar named by its label, its buttons named, titled and with their shortcuts', () => {
    renderBar();

    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });

    expect(toolbar).toBeDefined();
    expect(button('Bold').getAttribute('title')).toBe('Bold (Ctrl+B)');
    expect(button('Bold').getAttribute('aria-keyshortcuts')).toBe('Control+B');
    expect(button('Italic').hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  it('calls onAction with the pressed button’s id', async () => {
    const onAction = renderBar();

    await userEvent.click(button('Italic'));

    expect(onAction).toHaveBeenCalledExactlyOnceWith('italic');
  });

  it('is one Tab stop, with the arrow keys, Home and End moving between its buttons', async () => {
    renderBar();

    await userEvent.click(button('Before'));
    await userEvent.tab();
    expect(document.activeElement).toBe(button('Bold'));

    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(button('Italic'));

    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(button('Divider'));

    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(button('Italic'));

    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(button('Bold'));

    await userEvent.tab();
    expect(document.activeElement).toBe(button('After'));
  });

  it('disables every button while disabled, each still focusable and the bar one Tab stop', async () => {
    const onAction = renderBar(true);

    for (const { label } of ITEMS) {
      expect(button(label).getAttribute('aria-disabled')).toBe('true');
    }

    await userEvent.click(button('Bold'));
    expect(onAction).not.toHaveBeenCalled();

    await userEvent.click(button('Before'));
    await userEvent.tab();
    expect(document.activeElement).toBe(button('Bold'));

    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(button('Italic'));

    await userEvent.tab();
    expect(document.activeElement).toBe(button('After'));
  });
});
