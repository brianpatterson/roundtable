import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TopAppBar } from './TopAppBar';

describe('TopAppBar', () => {
  it('is the banner, with the title as the top heading and the actions after it', () => {
    render(
      <TopAppBar
        navigation={<button type="button">Open navigation</button>}
        title="Roundtable"
        actions={<button type="button">Account</button>}
      />,
    );

    const banner = screen.getByRole('banner');

    expect(within(banner).getByRole('heading', { level: 1, name: 'Roundtable' })).toBeDefined();
    expect(
      within(banner)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Open navigation', 'Account']);
  });

  it('shows only the title when it has nothing else', () => {
    render(<TopAppBar title="Roundtable" />);

    expect(within(screen.getByRole('banner')).queryAllByRole('button')).toEqual([]);
  });
});
