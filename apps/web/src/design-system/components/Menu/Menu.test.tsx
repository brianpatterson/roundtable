import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { IconButton } from '../IconButton/IconButton';
import { Menu, MenuHeader, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from './Menu';

type Mode = 'light' | 'dark';

function AccountMenu({ onSignOut }: { onSignOut: () => void }) {
  const [mode, setMode] = useState<Mode>('light');

  return (
    <Menu
      trigger={
        <IconButton label="Account">
          <svg />
        </IconButton>
      }
    >
      <MenuHeader>ada@example.com</MenuHeader>
      <MenuSeparator />
      <MenuRadioGroup label="Appearance" value={mode} onValueChange={setMode}>
        <MenuRadioItem value="light">Light</MenuRadioItem>
        <MenuRadioItem value="dark">Dark</MenuRadioItem>
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem onClick={onSignOut}>Sign out</MenuItem>
    </Menu>
  );
}

const openMenu = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Account' }));

  return screen.findByRole('menu');
};

describe('Menu', () => {
  it('opens from its trigger, with its header, choices and items', async () => {
    render(<AccountMenu onSignOut={() => {}} />);

    expect(screen.queryByRole('menu')).toBeNull();

    const menu = await openMenu();

    expect(screen.getByRole('button', { name: 'Account' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(within(menu).getByText('ada@example.com')).toBeDefined();
    expect(within(menu).getByRole('group', { name: 'Appearance' })).toBeDefined();
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeDefined();
  });

  it('runs an item and closes, returning focus to the trigger', async () => {
    const onSignOut = vi.fn();

    render(<AccountMenu onSignOut={onSignOut} />);
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

    expect(onSignOut).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account' }));
  });

  it('checks the chosen radio item and stays open, so the change shows', async () => {
    render(<AccountMenu onSignOut={() => {}} />);
    await openMenu();

    const light = screen.getByRole('menuitemradio', { name: 'Light' });
    const dark = screen.getByRole('menuitemradio', { name: 'Dark' });

    expect(light.getAttribute('aria-checked')).toBe('true');
    expect(dark.getAttribute('aria-checked')).toBe('false');

    await userEvent.click(dark);

    expect(dark.getAttribute('aria-checked')).toBe('true');
    expect(light.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('menu')).toBeDefined();
  });

  it('closes on Escape', async () => {
    render(<AccountMenu onSignOut={() => {}} />);
    await openMenu();
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});
