import { describe, expect, it } from 'vitest';
import { composite, contrastRatio } from './contrast';
import tokensCss from './tokens.css?raw';

describe('contrastRatio', () => {
  it.each([
    ['#000000', '#ffffff', 21],
    ['#ffffff', '#000000', 21],
    ['#777', '#777777', 1],
    ['#767676', '#ffffff', 4.54],
    // A channel of 10 or less is in sRGB's linear segment, divided by 12.92.
    ['#0a0a0a', '#000000', 1.06],
  ])('of %s on %s is %d', (foreground, background, ratio) => {
    expect(contrastRatio(foreground, background)).toBeCloseTo(ratio, 2);
  });

  it('refuses a color that is not opaque hex', () => {
    expect(() => contrastRatio('rgb(0 0 0)', '#fff')).toThrow('Not an opaque hex color');
    expect(() => contrastRatio('#00000080', '#fff')).toThrow('Not an opaque hex color');
  });

  it('refuses a hex color with anything before it', () => {
    expect(() => contrastRatio('color: #000000', '#fff')).toThrow('Not an opaque hex color');
  });
});

describe('composite', () => {
  it.each([
    ['#ffffff', 1, '#000000', '#ffffff'],
    ['#ffffff', 0, '#000000', '#000000'],
    ['#ffffff', 0.5, '#000000', '#808080'],
    ['#ff0000', 0.25, '#0000ff', '#4000bf'],
  ])('of %s at %d over %s is %s', (color, opacity, backdrop, seen) => {
    expect(composite(color, opacity, backdrop)).toBe(seen);
  });
});

/*
 * The parser: reads tokens.css the way the browser cascades it, for the custom properties only.
 * Bare `:root` blocks merge into the base (Corporate, ADR-0110); `:root[data-theme='…']` is the
 * base plus its overrides. A Mode's own block, `[data-mode='dark']` or the system Mode's
 * `@media (prefers-color-scheme: dark) { …:not([data-mode]) }`, applies on top in that Mode.
 */

type Mode = 'light' | 'dark';

type Declarations = Readonly<Record<string, string>>;

interface Rule {
  readonly selector: string;
  readonly media: string | undefined;
  readonly declarations: Declarations;
}

const MODES: readonly Mode[] = ['light', 'dark'];

// The index of the bracket that closes the one at `open`.
const closing = (text: string, open: number, [left, right]: readonly [string, string]): number => {
  let depth = 0;

  for (let index = open; index < text.length; index += 1) {
    if (text[index] === left) depth += 1;

    if (text[index] === right) depth -= 1;

    if (depth === 0) return index;
  }

  throw new Error(`Unbalanced ${left} in ${text.slice(open, open + 40)}`);
};

const parseDeclarations = (body: string): Declarations =>
  Object.fromEntries(
    body
      .split(';')
      .map((declaration) => /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(declaration))
      .flatMap((match) => (match?.[1] && match[2] ? [[match[1], match[2]] as const] : [])),
  );

const parseRules = (css: string, media?: string): Rule[] => {
  const rules: Rule[] = [];
  let index = 0;

  while (index < css.length) {
    const open = css.indexOf('{', index);

    if (open === -1) break;
    const close = closing(css, open, ['{', '}']);
    const prelude = css.slice(index, open).trim();
    const body = css.slice(open + 1, close);

    if (prelude.startsWith('@media')) rules.push(...parseRules(body, prelude));
    else if (!prelude.startsWith('@'))
      rules.push({ selector: prelude, media, declarations: parseDeclarations(body) });
    index = close + 1;
  }

  return rules;
};

// Replaces every `var(--name)` (or `var(--name, fallback)`) with its value, recursively.
const substitute = (value: string, tokens: Declarations, seen: readonly string[] = []): string => {
  const start = value.indexOf('var(');

  if (start === -1) return value;
  const end = closing(value, start + 3, ['(', ')']);
  const [name = '', ...fallback] = value.slice(start + 4, end).split(',');
  const key = name.trim();

  if (seen.includes(key)) throw new Error(`var() cycle through ${key}`);
  const raw = tokens[key] ?? (fallback.length > 0 ? fallback.join(',').trim() : undefined);

  if (raw === undefined) throw new Error(`Undefined token ${key}`);

  return substitute(
    value.slice(0, start) + substitute(raw, tokens, [...seen, key]) + value.slice(end + 1),
    tokens,
    seen,
  );
};

// Picks one side of every `light-dark(light, dark)`.
const pickSide = (value: string, mode: Mode): string => {
  const start = value.indexOf('light-dark(');

  if (start === -1) return value;
  const open = start + 'light-dark'.length;
  const end = closing(value, open, ['(', ')']);
  const inner = value.slice(open + 1, end);
  let depth = 0;
  let comma = -1;

  for (let index = 0; index < inner.length && comma === -1; index += 1) {
    if (inner[index] === '(') depth += 1;

    if (inner[index] === ')') depth -= 1;

    if (inner[index] === ',' && depth === 0) comma = index;
  }

  const side = mode === 'light' ? inner.slice(0, comma) : inner.slice(comma + 1);

  return pickSide(value.slice(0, start) + side.trim() + value.slice(end + 1), mode);
};

const resolve = (tokens: Declarations, name: string, mode: Mode): string =>
  pickSide(substitute(`var(${name})`, tokens), mode);

const MINIMUM = '--ds-surface-opacity-min';

const opacity = (tokens: Declarations, name: string): number => {
  const value = substitute(`var(${name})`, tokens);

  if (!/^\d*\.?\d+$/.test(value)) throw new Error(`${name} is not a plain number: ${value}`);

  return Number(value);
};

const PAIRS = [
  ['--ds-color-on-surface', 4.5],
  ['--ds-color-on-surface-variant', 4.5],
  ['--ds-color-primary', 4.5],
  ['--ds-color-error', 4.5],
  ['--ds-color-outline', 3],
] as const;

const PAGE_FILLS = [
  '--ds-surface-page-fill',
  '--ds-color-surface-container',
  '--ds-color-surface-container-low',
];

const BACKDROPS = ['#000000', '#ffffff'];

// What the cascade gives a Theme ('' is the base) in a Mode, by its explicit or its system rule.
interface Cascade {
  readonly themes: readonly string[];
  readonly tokens: (theme: string, mode: Mode, system: boolean) => Declarations;
  readonly modeOverrides: (theme: string, mode: Mode) => readonly string[];
}

const THEME = /^:root(?:\[data-theme=['"]([\w-]+)['"]\])?$/;

const EXPLICIT_MODE =
  /^:root(?:\[data-theme=['"]([\w-]+)['"]\])?\[data-mode=['"](light|dark)['"]\]$/;

const SYSTEM_MODE = /^:root(?:\[data-theme=['"]([\w-]+)['"]\])?:not\(\[data-mode\]\)$/;

const cascade = (css: string): Cascade => {
  const rules = parseRules(css.replaceAll(/\/\*[\s\S]*?\*\//g, ''));
  const theme: Record<string, Declarations> = {};
  const explicit: Record<string, Declarations> = {};
  const system: Record<string, Declarations> = {};

  const add = (into: Record<string, Declarations>, key: string, declarations: Declarations) => {
    into[key] = { ...into[key], ...declarations };
  };

  for (const { selector, media, declarations } of rules) {
    const systemMode = /prefers-color-scheme:\s*(light|dark)/.exec(media ?? '')?.[1];
    const themeMatch = THEME.exec(selector);
    const explicitMatch = EXPLICIT_MODE.exec(selector);
    const systemMatch = SYSTEM_MODE.exec(selector);

    if (media === undefined && themeMatch) add(theme, themeMatch[1] ?? '', declarations);

    if (media === undefined && explicitMatch)
      add(explicit, `${explicitMatch[1] ?? ''}/${explicitMatch[2]}`, declarations);

    if (systemMode && systemMatch)
      add(system, `${systemMatch[1] ?? ''}/${systemMode}`, declarations);
  }

  const forMode = (blocks: Record<string, Declarations>, name: string, mode: Mode) =>
    blocks[`${name}/${mode}`] ?? {};

  return {
    themes: Object.keys(theme),
    tokens: (name, mode, isSystem) => {
      const blocks = isSystem ? system : explicit;

      // For the base itself ('' twice), the second pair repeats the first.
      return {
        ...theme[''],
        ...forMode(blocks, '', mode),
        ...theme[name],
        ...forMode(blocks, name, mode),
      };
    },
    modeOverrides: (name, mode) => [
      ...new Set([
        ...Object.keys(forMode(explicit, name, mode)),
        ...Object.keys(forMode(system, name, mode)),
      ]),
    ],
  };
};

// Every way the tokens in `css` break ADR-0112's and ADR-0113's contrast rules, in words.
const contrastFailures = (css: string): string[] => {
  const { themes, tokens, modeOverrides } = cascade(css);
  const failures: string[] = [];

  for (const theme of themes) {
    const label = theme === '' ? ':root' : `:root[data-theme='${theme}']`;

    for (const mode of MODES) {
      const values = tokens(theme, mode, false);
      const where = `${label} (${mode})`;

      for (const name of modeOverrides(theme, mode)) {
        const byAttribute = resolve(values, name, mode);
        const bySystem = resolve(tokens(theme, mode, true), name, mode);

        if (byAttribute !== bySystem)
          failures.push(
            `${where}: ${name} is ${byAttribute} with data-mode but ${bySystem} in the system Mode`,
          );
      }

      // Each opacity is a plain number, never in light-dark(): a Mode sets its own in its own rule.
      // The group's opacity isn't compared (a group's fill is checked at the minimum), only parsed.
      opacity(values, '--ds-surface-group-opacity');
      const pageOpacity = opacity(values, '--ds-surface-page-opacity');
      const minimum = opacity(values, MINIMUM);

      if (pageOpacity < minimum)
        failures.push(`${where}: --ds-surface-page-opacity ${pageOpacity} is below ${minimum}`);

      const groupFill = resolve(values, '--ds-surface-group-fill', mode);

      const fills = [
        ...PAGE_FILLS.map((name) => [name, resolve(values, name, mode)] as const),
        ...(groupFill === 'transparent' ? [] : [['--ds-surface-group-fill', groupFill] as const]),
      ];

      const backgrounds = [
        ...fills.flatMap(([name, fill]) =>
          BACKDROPS.map(
            (backdrop) =>
              [
                `${name} at ${minimum} over ${backdrop}`,
                composite(fill, minimum, backdrop),
              ] as const,
          ),
        ),
        ['--ds-canvas', resolve(values, '--ds-canvas', mode)] as const,
      ];

      // A dock's seal is a fill of its own under an icon, which no Surface check covers.
      const seal = contrastRatio(
        resolve(values, '--ds-color-on-seal', mode),
        resolve(values, '--ds-color-seal', mode),
      );

      if (seal < 3)
        failures.push(
          `${where}: --ds-color-on-seal on --ds-color-seal is ${seal.toFixed(2)}:1, under 3:1`,
        );

      for (const [background, color] of backgrounds) {
        for (const [foreground, minimumRatio] of PAIRS) {
          const ratio = contrastRatio(resolve(values, foreground, mode), color);

          if (ratio < minimumRatio)
            failures.push(
              `${where}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1, under ${minimumRatio}:1`,
            );
        }
      }
    }
  }

  return failures;
};

describe('the Surface tokens in tokens.css', () => {
  it('give every page fill, group fill and the canvas enough contrast in every Theme and Mode', () => {
    expect(contrastFailures(tokensCss)).toEqual([]);
  });

  it('include Fantasy, whose page Surfaces are see-through, at its lower minimum in dark', () => {
    const { themes, tokens } = cascade(tokensCss);

    expect(themes).toContain('fantasy');
    expect(opacity(tokens('fantasy', 'light', false), MINIMUM)).toBe(0.92);
    expect(opacity(tokens('fantasy', 'dark', false), MINIMUM)).toBe(0.84);
    expect(opacity(tokens('fantasy', 'dark', true), MINIMUM)).toBe(0.84);
  });

  it('are checked against the lowest pair today, outline on surface-container in light', () => {
    const tokens = cascade(tokensCss).tokens('', 'light', false);

    const ratio = contrastRatio(
      resolve(tokens, '--ds-color-outline', 'light'),
      resolve(tokens, '--ds-color-surface-container', 'light'),
    );

    expect(ratio).toBeCloseTo(4.02, 2);
  });
});

describe('the motion tokens in tokens.css', () => {
  const rules = parseRules(tokensCss.replaceAll(/\/\*[\s\S]*?\*\//g, ''));
  const durations = ['--ds-motion-crossfade', '--ds-motion-entrance', '--ds-motion-stagger'];

  it('start a page Surface’s entrance with no delay unless a Frame sets one', () => {
    expect(cascade(tokensCss).tokens('', 'light', false)['--ds-surface-entrance-delay']).toBe(
      '0ms',
    );
  });

  it('turn every Theme’s crossfade, entrance and stagger off under reduced motion', () => {
    const reduced = rules.findLastIndex(({ media }) =>
      /prefers-reduced-motion:\s*reduce/.test(media ?? ''),
    );

    const block = rules[reduced];

    expect(block?.selector.split(',').map((part) => part.trim())).toEqual([
      ':root',
      ':root[data-theme]',
    ]);

    for (const name of durations) expect(block?.declarations[name]).toBe('0ms');

    // `:root[data-theme]` only matches a Theme's own block in specificity, so it must come last.
    const lastTheme = rules.findLastIndex(
      ({ selector, media, declarations }) =>
        media === undefined &&
        THEME.test(selector) &&
        durations.some((name) => name in declarations),
    );

    expect(reduced).toBeGreaterThan(lastTheme);
  });
});

// A base of plain black and white, so a fixture changes only what it is about.
const BASE = `
  :root { color-scheme: light dark; }
  :root[data-mode='dark'] { color-scheme: dark; }
  :root {
    --ink: light-dark(#000000, #ffffff);
    --ds-color-surface: light-dark(#ffffff, #000000);
    --ds-color-surface-container: var(--ds-color-surface);
    --ds-color-surface-container-low: var(--ds-color-surface);
    --ds-color-on-surface: var(--ink);
    --ds-color-on-surface-variant: var(--ink);
    --ds-color-primary: var(--ink);
    --ds-color-error: var(--ink);
    --ds-color-outline: var(--ink);
    --ds-color-seal: var(--ink);
    --ds-color-on-seal: var(--ds-color-surface);
  }
  /* A second bare block merges into the base */
  :root {
    --ds-surface-page-fill: var(--ds-color-surface);
    --ds-surface-page-opacity: 1;
    --ds-surface-group-fill: transparent;
    --ds-surface-group-opacity: 1;
    --ds-surface-opacity-min: 0.8;
    --ds-canvas: var(--ds-color-surface);
  }
`;

const glass = (dark: string, systemDark: string) => `${BASE}
  :root[data-theme='glass'] { --ds-surface-page-opacity: 0.9; }
  :root[data-theme='glass'][data-mode='dark'] { --ds-surface-page-opacity: ${dark}; }
  @media (prefers-color-scheme: dark) {
    :root[data-theme='glass']:not([data-mode]) { --ds-surface-page-opacity: ${systemDark}; }
  }
`;

describe('the contrast check', () => {
  it('passes a Theme whose opacity differs per Mode, the same by attribute and by system', () => {
    expect(contrastFailures(glass('0.85', '0.85'))).toEqual([]);
  });

  it('fails when the dark Mode and the system dark Mode give a different opacity', () => {
    expect(contrastFailures(glass('0.85', '0.9'))).toEqual([
      ":root[data-theme='glass'] (dark): --ds-surface-page-opacity is 0.85 with data-mode but 0.9 in the system Mode",
    ]);
  });

  it('reads the dark opacity from the Mode’s own rule and checks it against the minimum', () => {
    expect(contrastFailures(glass('0.7', '0.7'))).toEqual([
      ":root[data-theme='glass'] (dark): --ds-surface-page-opacity 0.7 is below 0.8",
    ]);
  });

  it('fails an opacity written in light-dark()', () => {
    expect(() =>
      contrastFailures(`${BASE} :root { --ds-surface-page-opacity: light-dark(1, 0.9); }`),
    ).toThrow('--ds-surface-page-opacity is not a plain number');
  });

  it('composites each page fill at the minimum opacity over black and white', () => {
    // Mid-grey at 0.8 is darker over black, so black text loses contrast only there.
    const failures = contrastFailures(
      `${BASE} :root[data-theme='grey'] { --ds-surface-page-fill: light-dark(#8b8b8b, #000000); }`,
    );

    expect(failures).toContain(
      ":root[data-theme='grey'] (light): --ds-color-on-surface on --ds-surface-page-fill at 0.8 over #000000 is 4.18:1, under 4.5:1",
    );
    expect(failures.some((failure) => failure.includes('over #ffffff'))).toBe(false);
    expect(failures.some((failure) => failure.startsWith(':root ('))).toBe(false);
  });

  it('checks a group fill once a Theme gives it one, and the outline at 3:1', () => {
    const failures = contrastFailures(
      `${BASE} :root[data-theme='cards'] {
        --ds-surface-group-fill: light-dark(#ffffff, #000000);
        --ds-color-outline: light-dark(#aaaaaa, #ffffff);
      }`,
    );

    expect(failures).toContain(
      ":root[data-theme='cards'] (light): --ds-color-outline on --ds-surface-group-fill at 0.8 over #ffffff is 2.32:1, under 3:1",
    );
  });

  it('checks the icon on a dock’s seal at 3:1', () => {
    expect(
      contrastFailures(
        `${BASE} :root[data-theme='wax'] { --ds-color-seal: light-dark(#e0565c, #000000); --ds-color-on-seal: #ffffff; }`,
      ),
    ).toEqual([]);
    expect(
      contrastFailures(
        `${BASE} :root[data-theme='wax'] { --ds-color-seal: light-dark(#f08080, #000000); --ds-color-on-seal: #ffffff; }`,
      ),
    ).toEqual([
      ":root[data-theme='wax'] (light): --ds-color-on-seal on --ds-color-seal is 2.59:1, under 3:1",
    ]);
  });

  it('checks the canvas as an opaque fill', () => {
    const failures = contrastFailures(
      `${BASE} :root[data-theme='dim'] { --ds-canvas: light-dark(#ffffff, #333333); }`,
    );

    expect(failures).toEqual([]);
    expect(
      contrastFailures(
        `${BASE} :root[data-theme='dim'] { --ds-canvas: light-dark(#666666, #000000); }`,
      ),
    ).toContain(
      ":root[data-theme='dim'] (light): --ds-color-on-surface on --ds-canvas is 3.66:1, under 4.5:1",
    );
  });
});
