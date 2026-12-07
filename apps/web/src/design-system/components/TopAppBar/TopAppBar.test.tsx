import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import topAppBarCss from './TopAppBar.module.css?raw';
import { TopAppBar } from './TopAppBar';

// The body of the rule whose selector is exactly `selector`.
const rule = (selector: string): string => {
  const start = `\n${topAppBarCss}`.indexOf(`\n${selector} {`);

  if (start === -1) throw new Error(`no rule for ${selector}`);
  const open = topAppBarCss.indexOf('{', start);

  return topAppBarCss.slice(open + 1, topAppBarCss.indexOf('\n}', open));
};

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

  it('takes its fill and bottom edge from the Theme, and sets its title in the wordmark', () => {
    const bar = rule('.bar');

    expect(bar).toContain('background: var(--ds-top-app-bar-fill);');
    expect(bar).toContain('border-bottom: var(--ds-top-app-bar-edge);');
    expect(rule('.title')).toContain('font: var(--ds-type-wordmark);');
  });
});
