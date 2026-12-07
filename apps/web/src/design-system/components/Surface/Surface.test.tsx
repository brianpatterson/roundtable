import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import surfaceCss from './Surface.module.css?raw';
import { Surface } from './Surface';

// The body of the first rule whose selector is exactly `selector`.
const rule = (selector: string): string => {
  const start = surfaceCss.indexOf(`\n${selector} {`);

  if (start === -1) throw new Error(`no rule for ${selector}`);
  const open = surfaceCss.indexOf('{', start);

  return surfaceCss.slice(open + 1, surfaceCss.indexOf('\n}', open));
};

const PROPERTIES = ['padding', 'edge', 'radius', 'shadow'] as const;

describe('Surface', () => {
  it('renders a div holding its children by default', () => {
    const { container } = render(<Surface>Notes</Surface>);

    const surface = container.firstElementChild;

    expect(surface?.tagName).toBe('DIV');
    expect(surface?.textContent).toBe('Notes');
  });

  it.each(['section', 'li', 'article'] as const)('renders a named %s', (as) => {
    const { container } = render(
      <Surface as={as} id="s1" aria-label="Upcoming">
        Rounds
      </Surface>,
    );

    const surface = container.querySelector(as);

    expect(surface?.id).toBe('s1');
    expect(surface?.getAttribute('aria-label')).toBe('Upcoming');
    expect(surface?.textContent).toBe('Rounds');
  });

  it('is a region labelled by its heading when it is a section', () => {
    render(
      <Surface as="section" level="page" aria-labelledby="h1">
        <h2 id="h1">Agenda</h2>
      </Surface>,
    );

    expect(screen.getByRole('region', { name: 'Agenda' })).toBeDefined();
  });

  it('accepts a fill only on a page Surface, a name only on a named element, and no styling', () => {
    // These are type errors, which `tsc` checks; rendering them shows nothing leaks through.
    const { container } = render(
      <>
        {/* @ts-expect-error -- fill is a page Surface's */}
        <Surface fill="surface-container" />
        {/* @ts-expect-error -- ARIA forbids naming a generic div */}
        <Surface aria-label="Name" />
        {/* @ts-expect-error -- a Surface looks like what the Theme says */}
        <Surface className="mine" />
        {/* @ts-expect-error -- a Surface looks like what the Theme says */}
        <Surface style={{ color: 'red' }} />
      </>,
    );

    expect(container.querySelector('.mine')).toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
  });

  it('draws a group from the group tokens, fill at its opacity, with no entrance', () => {
    const group = rule('.group');

    for (const property of PROPERTIES) {
      expect(group).toContain(`var(--ds-surface-group-${property})`);
    }

    expect(group).toContain('backdrop-filter: var(--ds-surface-group-blur)');
    expect(group).toContain('border: var(--ds-surface-group-edge)');
    expect(group.replaceAll(/\s+/g, ' ')).toContain(
      'color-mix( in srgb, var(--ds-surface-group-fill) calc(var(--ds-surface-group-opacity) * 100%), transparent )',
    );
    expect(group).not.toContain('animation');
  });

  it('draws a page from the page tokens, its fill at the page opacity, with an entrance', () => {
    const page = rule('.page');

    for (const property of PROPERTIES) {
      expect(page).toContain(`var(--ds-surface-page-${property})`);
    }

    expect(page).toContain('--surface-fill: var(--ds-surface-page-fill)');
    expect(page).toContain('backdrop-filter: var(--ds-surface-page-blur)');
    expect(page.replaceAll(/\s+/g, ' ')).toContain('calc(var(--ds-surface-page-opacity) * 100%)');
    // A Frame staggers its panels through the delay; `backwards` keeps a waiting one hidden.
    expect(page.replaceAll(/\s+/g, ' ')).toContain(
      'animation: entrance var(--ds-motion-entrance) cubic-bezier(0.2, 0, 0, 1) var(--ds-surface-entrance-delay) backwards;',
    );
    expect(rule('@keyframes entrance')).toMatch(
      /from \{\s*opacity: 0;\s*transform: translateY\(8px\);\s*\}\s*to \{\s*opacity: 1;\s*transform: none;/,
    );
  });

  it('replaces the page fill with the color role a page Surface asks for', () => {
    expect(rule('.page.surfaceContainer')).toContain(
      '--surface-fill: var(--ds-color-surface-container);',
    );
    expect(rule('.page.surfaceContainerLow')).toContain(
      '--surface-fill: var(--ds-color-surface-container-low);',
    );
  });

  it('plays no animation or transition when the user asks for reduced motion', () => {
    expect(rule('@media (prefers-reduced-motion: reduce)')).toMatch(
      /\.surface \{\s*animation: none;\s*transition: none;\s*\}/,
    );
  });
});
