import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import sectionHeaderCss from './SectionHeader.module.css?raw';
import { SectionHeader } from './SectionHeader';

const compact = sectionHeaderCss.replaceAll(/\s+/g, ' ');

describe('SectionHeader', () => {
  it('is a bare h3 by default, with no class and no wrapper', () => {
    const { container } = render(<SectionHeader id="d1" title="Today" />);

    expect(container.innerHTML).toBe('<h3 id="d1">Today</h3>');
  });

  it.each([2, 4] as const)('renders an h%i when asked', (level) => {
    render(<SectionHeader title="Today" level={level} />);

    expect(screen.getByRole('heading', { level, name: 'Today' })).toBeDefined();
  });

  it('lets the heading take focus when given a ref, and only then', () => {
    const ref = createRef<HTMLHeadingElement>();

    render(<SectionHeader title="Today" headingRef={ref} />);

    const heading = screen.getByRole('heading', { name: 'Today' });

    expect(ref.current).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
    ref.current?.focus();
    expect(document.activeElement).toBe(heading);
  });

  it('puts the meta beside the heading, outside it', () => {
    render(<SectionHeader id="d1" title="Today" meta="3 rounds" />);

    const heading = screen.getByRole('heading', { level: 3, name: 'Today' });
    const meta = screen.getByText('3 rounds');

    expect(heading.contains(meta)).toBe(false);
    expect(heading.parentElement).toBe(meta.parentElement);
  });

  it('lays the heading and meta out in a wrapping row, the meta in the label role', () => {
    expect(compact).toMatch(
      /\.row \{ (?=[^}]*display: flex;)(?=[^}]*flex-wrap: wrap;)(?=[^}]*align-items: baseline;)(?=[^}]*gap: var\(--ds-space-2\);)/,
    );
    expect(compact).toMatch(
      /\.meta \{ (?=[^}]*color: var\(--ds-color-on-surface-variant\);)(?=[^}]*font: var\(--ds-type-label\);)(?=[^}]*text-transform: var\(--ds-type-label-case\);)(?=[^}]*letter-spacing: var\(--ds-type-label-tracking\);)/,
    );
  });
});
