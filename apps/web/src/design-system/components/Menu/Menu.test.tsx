import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { IconButton } from '../IconButton/IconButton';
import { Menu, MenuHeader, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from './Menu';

type Mode = 'light' | 'dark';

function AccountMenu({
  onSignOut,
  onModeChange = () => {},
  disabled,
}: {
  onSignOut: () => void;
  onModeChange?: (mode: Mode) => void;
  disabled?: boolean;
}) {
  const [mode, setModeState] = useState<Mode>('light');

  const setMode = (next: Mode) => {
    setModeState(next);
    onModeChange(next);
  };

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
      <MenuRadioGroup label="Appearance" value={mode} onValueChange={setMode} disabled={disabled}>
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

  it('closes on a choice of a radio item that closes on click, returning focus to the trigger', async () => {
    const onValueChange = vi.fn();

    render(
      <Menu
        trigger={
          <IconButton label="Account">
            <svg />
          </IconButton>
        }
      >
        <MenuRadioGroup label="Status" value="saved" onValueChange={onValueChange}>
          <MenuRadioItem value="saved" closeOnClick>
            Saved
          </MenuRadioItem>
          <MenuRadioItem value="applied" closeOnClick>
            Applied
          </MenuRadioItem>
        </MenuRadioGroup>
      </Menu>,
    );
    await openMenu();
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Applied' }));

    expect(onValueChange).toHaveBeenCalledWith('applied');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account' }));
  });

  it('ignores choices in a disabled radio group, and says so', async () => {
    const onModeChange = vi.fn();

    render(<AccountMenu onSignOut={() => {}} onModeChange={onModeChange} disabled />);
    await openMenu();

    const dark = screen.getByRole('menuitemradio', { name: 'Dark' });

    expect(dark.getAttribute('aria-disabled')).toBe('true');

    await userEvent.click(dark);

    expect(onModeChange).not.toHaveBeenCalled();
    expect(dark.getAttribute('aria-checked')).toBe('false');
  });

  it('checks no item while its value is null, and choosing one still reports it', async () => {
    const onValueChange = vi.fn();

    render(
      <Menu
        trigger={
          <IconButton label="Account">
            <svg />
          </IconButton>
        }
      >
        <MenuRadioGroup<Mode> label="Appearance" value={null} onValueChange={onValueChange}>
          <MenuRadioItem value="light">Light</MenuRadioItem>
          <MenuRadioItem value="dark">Dark</MenuRadioItem>
        </MenuRadioGroup>
      </Menu>,
    );
    await openMenu();

    const items = screen.getAllByRole('menuitemradio');

    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'false']);

    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }));

    expect(onValueChange).toHaveBeenCalledWith('dark');
  });

  it('runs no disabled item, and says it is disabled', async () => {
    const onClick = vi.fn();

    render(
      <Menu
        trigger={
          <IconButton label="Account">
            <svg />
          </IconButton>
        }
      >
        <MenuItem onClick={onClick} disabled>
          Export
        </MenuItem>
      </Menu>,
    );
    await openMenu();

    const item = screen.getByRole('menuitem', { name: 'Export' });

    expect(item.getAttribute('aria-disabled')).toBe('true');

    await userEvent.click(item);

    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeDefined();
  });

  it('closes on Escape', async () => {
    render(<AccountMenu onSignOut={() => {}} />);
    await openMenu();
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});
