import { render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import surfaceCss from './Surface.module.css?raw';
import styles from './Surface.module.css';
import { Surface } from './Surface';
import type { SurfaceFill } from './Surface';

// The body of the first rule whose selector is exactly `selector`.
const rule = (selector: string): string => {
  const start = surfaceCss.indexOf(`\n${selector} {`);

  if (start === -1) throw new Error(`no rule for ${selector}`);
  const open = surfaceCss.indexOf('{', start);

  return surfaceCss.slice(open + 1, surfaceCss.indexOf('\n}', open));
};

const PROPERTIES = ['padding', 'edge', 'radius', 'shadow'] as const;

// The stylesheet as the app loads it: comments dropped, class names as the CSS module names them.
// jsdom can't resolve `var()`, so `drawn` cascades the matching rules' declared values itself:
// the last rule that sets a property wins, which holds here, where each later rule is as specific.
const sheet = document.createElement('style');

sheet.textContent = surfaceCss
  .replaceAll(/\/\*[\s\S]*?\*\//g, '')
  .replaceAll(/\.([a-zA-Z][\w-]*)/g, (_, name: string) => `.${styles[name]}`);

const drawn = (element: Element | null, property: string): string => {
  const rules = [...(sheet.sheet?.cssRules ?? [])].flatMap((cssRule) =>
    cssRule instanceof CSSStyleRule && element?.matches(cssRule.selectorText) ? [cssRule] : [],
  );

  return rules.reduce(
    (value, cssRule) => cssRule.style.getPropertyValue(property).trim() || value,
    '',
  );
};

describe('Surface', () => {
  beforeAll(() => {
    document.head.append(sheet);
  });

  afterAll(() => {
    sheet.remove();
  });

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

  it('draws a group Surface with the group tokens and no entrance by default', () => {
    const { container } = render(<Surface>Notes</Surface>);

    const group = container.firstElementChild;

    expect(drawn(group, 'box-sizing')).toBe('border-box');
    expect(drawn(group, 'padding')).toBe('var(--ds-surface-group-padding)');
    expect(drawn(group, 'box-shadow')).toBe('var(--ds-surface-group-shadow)');
    expect(drawn(group, '--surface-fill')).toBe('');
    expect(drawn(group, 'animation')).toBe('');
  });

  it('draws a page Surface with the page tokens, the page fill and an entrance', () => {
    const { container } = render(<Surface level="page">Agenda</Surface>);

    const page = container.firstElementChild;

    expect(drawn(page, 'box-sizing')).toBe('border-box');
    expect(drawn(page, 'padding')).toBe('var(--ds-surface-page-padding)');
    expect(drawn(page, 'box-shadow')).toBe('var(--ds-surface-page-shadow)');
    expect(drawn(page, '--surface-fill')).toBe('var(--ds-surface-page-fill)');
    expect(drawn(page, 'animation')).toMatch(/^entrance /);
  });

  it.each([
    ['surface', 'var(--ds-surface-page-fill)'],
    ['surface-container', 'var(--ds-color-surface-container)'],
    ['surface-container-low', 'var(--ds-color-surface-container-low)'],
  ] satisfies [SurfaceFill, string][])(
    'fills a page Surface asking for %s with %s',
    (fill, value) => {
      const { container } = render(<Surface level="page" fill={fill} />);

      const page = container.firstElementChild;

      expect(drawn(page, '--surface-fill')).toBe(value);
      expect(drawn(page, 'padding')).toBe('var(--ds-surface-page-padding)');
    },
  );
});
