// Pins the disable check on Mutation pull requests (ADR-0084, ADR-0087). Run by
// scripts/test-stryker-disables.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
  check,
  claims,
  classify,
  hidden,
  loadInstrumenter,
  maxSpan,
  neutralize,
  parse,
  ranges,
} from './disables.mjs';

const script = join(import.meta.dirname, 'disables.mjs');
const api = join(import.meta.dirname, '../../apps/api');

test('parse: added disable comments, with the line each sits on', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -3,0 +4 @@ export function a() {',
    '+  // Stryker disable next-line StringLiteral: the title is set before the dialog shows',
    '@@ -9,0 +11,2 @@',
    '+    // Stryker disable next-line ArrayDeclaration,ConditionalExpression: no entry lacks an id',
    '+    // Stryker disable next-line EqualityOperator: equal ids never meet here',
  ].join('\n');

  assert.deepEqual(parse(diff), {
    disables: [
      { line: 4, mutators: ['StringLiteral'], reason: 'the title is set before the dialog shows' },
      {
        line: 11,
        mutators: ['ArrayDeclaration', 'ConditionalExpression'],
        reason: 'no entry lacks an id',
      },
      { line: 12, mutators: ['EqualityOperator'], reason: 'equal ids never meet here' },
    ],
    other: [],
  });
});

test('parse: a block disable and the restore that ends it are one entry', () => {
  const diff = [
    '@@ -331,0 +332 @@',
    '+    // Stryker disable ConditionalExpression,StringLiteral: no kind falls through',
    '@@ -334,0 +336,2 @@',
    '+',
    '+// Stryker restore StringLiteral,ConditionalExpression',
    '+',
  ].join('\n');

  assert.deepEqual(parse(diff), {
    disables: [
      {
        line: 332,
        mutators: ['ConditionalExpression', 'StringLiteral'],
        reason: 'no kind falls through',
        end: 337,
      },
    ],
    // Added blank lines change nothing, inside the span or out.
    other: [],
  });

  const pair = (between, restore = '// Stryker restore StringLiteral') =>
    parse(
      [
        '@@ -1,0 +2 @@',
        '+// Stryker disable StringLiteral: why',
        `@@ -1,0 +${3 + between} @@`,
        `+${restore}`,
      ].join('\n'),
    );

  assert.deepEqual(pair(maxSpan).disables, [
    { line: 2, mutators: ['StringLiteral'], reason: 'why', end: 3 + maxSpan },
  ]);
  assert.deepEqual(pair(maxSpan + 1), { disables: [], other: [2, 4 + maxSpan] });
  assert.deepEqual(pair(0), { disables: [], other: [2, 3] });
  assert.deepEqual(pair(2, '// Stryker restore ConditionalExpression'), {
    disables: [],
    other: [2, 5],
  });
});

// PR 600's comments on `apps/web/src/shell/router.tsx`: a pair around a layout effect, with a
// `next-line` disable on each of two lines inside it (ADR-0118).
const pr600 = [
  'diff --git a/apps/web/src/shell/router.tsx b/apps/web/src/shell/router.tsx',
  '--- a/apps/web/src/shell/router.tsx',
  '+++ b/apps/web/src/shell/router.tsx',
  '@@ -56,0 +57 @@ export interface RoutesProps {',
  '+// Stryker disable next-line ArrowFunction: `Routes` always provides a shell, so no Layout ever reads the default',
  '@@ -68,0 +70 @@ function PageAnchor({ host }: { readonly host: HTMLElement }) {',
  '+  // Stryker disable ArrayDeclaration: `host` comes from `useState` and never changes, so `[]` runs the effect just as often',
  '@@ -69,0 +72 @@ function PageAnchor({ host }: { readonly host: HTMLElement }) {',
  "+    // Stryker disable next-line OptionalChaining: React attaches the ref before layout effects run, so it's never null here",
  '@@ -71,0 +75 @@ function PageAnchor({ host }: { readonly host: HTMLElement }) {',
  "+    // Stryker disable next-line ArrowFunction: React removes the anchor's div, the host inside it, and the next anchor's append moves it anyway",
  '@@ -74,0 +79,2 @@ function PageAnchor({ host }: { readonly host: HTMLElement }) {',
  '+  // Stryker restore ArrayDeclaration',
  '+',
].join('\n');

test('parse: next-line disables inside a pair are entries of their own, and the pair still counts', () => {
  assert.deepEqual(parse(pr600), {
    disables: [
      {
        line: 57,
        mutators: ['ArrowFunction'],
        reason: '`Routes` always provides a shell, so no Layout ever reads the default',
      },
      {
        line: 70,
        mutators: ['ArrayDeclaration'],
        reason:
          '`host` comes from `useState` and never changes, so `[]` runs the effect just as often',
        end: 79,
      },
      {
        line: 72,
        mutators: ['OptionalChaining'],
        reason: "React attaches the ref before layout effects run, so it's never null here",
      },
      {
        line: 75,
        mutators: ['ArrowFunction'],
        reason:
          "React removes the anchor's div, the host inside it, and the next anchor's append moves it anyway",
      },
    ],
    other: [],
  });

  // Anything else between the two is still a change the check can't vouch for: the pair is
  // `other`, and the `next-line` disables beside it count on their own.
  const changed = parse(
    [
      '@@ -1,0 +2,4 @@',
      '+// Stryker disable StringLiteral: why',
      '+// Stryker disable next-line BooleanLiteral: why',
      '+f(true);',
      '+// Stryker restore StringLiteral',
    ].join('\n'),
  );

  assert.deepEqual(changed, {
    disables: [{ line: 3, mutators: ['BooleanLiteral'], reason: 'why' }],
    other: [2, 4, 5],
  });

  // The span still counts every line between the pair's comments, nested ones too.
  const long = parse(
    [
      '@@ -1,0 +2,2 @@',
      '+// Stryker disable StringLiteral: why',
      '+// Stryker disable next-line BooleanLiteral: why',
      `@@ -1,0 +${4 + maxSpan} @@`,
      '+// Stryker restore StringLiteral',
    ].join('\n'),
  );

  assert.deepEqual(long, {
    disables: [{ line: 3, mutators: ['BooleanLiteral'], reason: 'why' }],
    other: [2, 4 + maxSpan],
  });
});

test('parse: any other change, or another form of disable, is listed as other', () => {
  const diff = [
    '@@ -5 +5 @@',
    '-  return a;',
    '+  return b;',
    '@@ -8,0 +9,4 @@',
    '+  // Stryker disable all: everything',
    '+  // Stryker disable StringLiteral: a block with no restore',
    '+  // Stryker disable next-line StringLiteral:',
    '+  x(); // Stryker disable next-line StringLiteral: after code',
    '@@ -20,2 +21,1 @@',
    '---i;',
    '+++count;',
    '+  // Stryker disable next-line UpdateOperator: count is never read',
    '@@ -30,0 +31,4 @@',
    '+  // Stryker disable StringLiteral: a change inside the span',
    '+  f("x");',
    '+  // Stryker restore StringLiteral',
    '+  // Stryker restore StringLiteral',
    '@@ -40,0 +45,3 @@',
    '+  // Stryker disable All: a pair, but of everything',
    '+  f("x");',
    '+  // Stryker restore All',
  ].join('\n');

  assert.deepEqual(parse(diff), {
    disables: [{ line: 22, mutators: ['UpdateOperator'], reason: 'count is never read' }],
    other: [5, 5, 9, 10, 11, 12, 21, 21, 31, 32, 33, 34, 45, 46, 47],
  });
});

test('classify: the forms the check accepts, and never all', () => {
  assert.equal(classify('  // Stryker disable next-line StringLiteral: why')?.form, 'next-line');
  assert.equal(classify('  // Stryker disable StringLiteral,BooleanLiteral: why')?.form, 'disable');
  assert.equal(classify('  // Stryker restore StringLiteral')?.form, 'restore');
  assert.equal(classify('  // Stryker restore StringLiteral: why'), undefined);
  assert.equal(classify('  // Stryker disable next-line StringLiteral,aLL: why'), undefined);
  assert.equal(classify('  // Stryker restore all'), undefined);
});

test('neutralize: switches the comments off, keeping every line in place', () => {
  const text =
    'a\n  // Stryker disable next-line StringLiteral: why\n  f("x");\n  // Stryker disable BooleanLiteral: why\n  g(true);\n  // Stryker restore BooleanLiteral\n';

  const out = neutralize(text, [2, 4]);

  assert.equal(out.split('\n').length, text.split('\n').length);
  assert.equal(out.split('\n')[1], '  // Stryker check-disabled next-line StringLiteral: why');
  assert.equal(out.split('\n')[3], '  // Stryker check-disabled BooleanLiteral: why');
  assert.equal(out.split('\n')[5], '  // Stryker restore BooleanLiteral');
  assert.throws(() => neutralize(text, [3]), /line 3 isn't a disable comment/);
  assert.throws(() => neutralize(text, [6]), /line 6 isn't a disable comment/);
});

// #338, cut down: a restore at the end of a block is no node's leading comment, so Stryker never
// applies it, and the disable runs on to the end of the file.
const kinds = (restoreInside) =>
  [
    "export function judge(kind: 'a' | 'b' | 'c'): string | undefined {",
    '  switch (kind) {',
    "    case 'a':",
    "      return 'A';",
    '    // Stryker disable ConditionalExpression: an unmatched kind returns undefined too',
    "    case 'b':",
    "    case 'c':",
    '      return undefined;',
    ...(restoreInside
      ? ['    // Stryker restore ConditionalExpression', '  }', '}']
      : ['  }', '}']),
    ...(restoreInside ? [] : ['', '// Stryker restore ConditionalExpression']),
    'export function later(n: number) {',
    '  // Stryker disable next-line StringLiteral: already in the file before the pull request',
    "  return n > 1 ? 'many' : 'one';",
    '}',
  ].join('\n');

test('hidden: what Stryker itself ignores because of the comments, and nothing else', async () => {
  const instrumenter = await loadInstrumenter(api);
  const lines = (mutants) => mutants.map((m) => `${m.location.start.line}:${m.mutatorName}`).sort();

  // The restore after the function applies: only the case labels inside the span are hidden. The
  // file's own next-line comment hides its StringLiterals either way, so they don't count.
  const fixed = await hidden(instrumenter, 'a.ts', kinds(false), [5]);

  assert.ok(fixed.length > 0);
  assert.ok(fixed.every((m) => m.mutatorName === 'ConditionalExpression'));
  assert.ok(fixed.every((m) => m.location.start.line > 5 && m.location.start.line < 12));

  // Inside the switch it doesn't: the disable reaches `later`'s condition too.
  const leaky = await hidden(instrumenter, 'a.ts', kinds(true), [5]);

  assert.ok(lines(leaky).includes('14:ConditionalExpression'), lines(leaky).join());

  const disable = { line: 5, mutators: ['ConditionalExpression'], reason: 'r', end: 9 };

  const result = check(
    {
      files: {
        'a.ts': { mutants: leaky.map((m) => ({ ...m, status: 'Survived' })) },
      },
    },
    'a.ts',
    [disable],
    leaky,
  );

  assert.equal(result.passed, false);
  assert.match(
    result.lines.join('\n'),
    /line 14: ConditionalExpression .* outside every comment's lines/,
  );
});

/**
 * The report of the check's Stryker run, as its instrumenter sees the file with the comments
 * switched off: every mutant it would test, each with `status`. In the report's 1-based lines.
 */
async function reportOf(instrumenter, name, text, lines, status) {
  const { mutants } = await instrumenter.instrument(
    [{ name, content: neutralize(text, lines), mutate: true }],
    { plugins: null, excludedMutations: [], ignorers: [] },
  );

  return {
    files: {
      [name]: {
        mutants: mutants
          .filter((m) => m.status !== 'Ignored')
          .map((m) => ({
            mutatorName: m.mutatorName,
            replacement: m.replacement,
            status,
            location: {
              start: { line: m.location.start.line + 1, column: m.location.start.column + 1 },
              end: { line: m.location.end.line + 1, column: m.location.end.column + 1 },
            },
          })),
      },
    },
  };
}

// #628: a `next-line` disable inside a `Math.max(...)` call that another one hides, so the call's
// MethodExpression mutant holds the inner comment in its replacement, and the check's run holds it
// switched off.
const scene = [
  'export function base(loaded: { state: string }[]) {',
  '  // Stryker disable next-line MethodExpression: the base is always 0',
  '  return Math.max(',
  '    0,',
  '    // Stryker disable next-line ArrowFunction,StringLiteral: finding none gives the same base of 0',
  "    loaded.findLastIndex((layer) => layer.state === 'settled'),",
  '  );',
  '}',
].join('\n');

test('check: a mutant whose span holds the disable comment is found in the report (#628)', async () => {
  const instrumenter = await loadInstrumenter(api);
  const hides = await hidden(instrumenter, 'a.ts', scene, [2, 5]);
  const call = hides.find((m) => m.mutatorName === 'MethodExpression');

  assert.ok(call, hides.map((m) => m.mutatorName).join());
  assert.match(call.replacement, /Stryker disable next-line ArrowFunction/);

  const disables = [
    { line: 2, mutators: ['MethodExpression'], reason: 'r' },
    { line: 5, mutators: ['ArrowFunction', 'StringLiteral'], reason: 'r' },
  ];

  const survives = await reportOf(instrumenter, 'a.ts', scene, [2, 5], 'Survived');
  const held = check(survives, 'a.ts', disables, hides);

  assert.equal(held.passed, true, held.lines.join('\n'));
  assert.deepEqual(held.lines, [
    '- line 2: all 1 MethodExpression mutant(s) survive',
    '- line 5: all 2 ArrowFunction/StringLiteral mutant(s) survive',
  ]);

  // Its status counts like any other's: killed, it fails.
  const killed = await reportOf(instrumenter, 'a.ts', scene, [2, 5], 'Killed');
  const failed = check(killed, 'a.ts', disables, hides);

  assert.equal(failed.passed, false);
  assert.match(
    failed.lines.join('\n'),
    /MethodExpression `Math\.min\(0,[^`]*` on line 3 is Killed/,
  );

  // A mutant that really is absent from the report still fails.
  const absent = {
    files: {
      'a.ts': {
        mutants: survives.files['a.ts'].mutants.filter((m) => m.mutatorName !== 'MethodExpression'),
      },
    },
  };

  const missing = check(absent, 'a.ts', disables, hides);

  assert.equal(missing.passed, false);
  assert.match(
    missing.lines.join('\n'),
    /MethodExpression `[^`]*` on line 3 is missing from the report/,
  );
});

// #629: a `next-line` disable over a `resolve('other')` call inside an `if` block. Stryker makes the
// call's CallExpression mutant (`;`) only when nothing else in the statement is mutated, and never
// drops an ignored one: with the comment it's there, Ignored; with it off, the string's mutant
// is, and the call's never exists. The check can't test it, and a test might kill it, so it fails
// closed and the comment is the Owner's.
const settle = [
  'export function settle(session: unknown, resolve: (answer: string) => void) {',
  '  if (!session) {',
  '    // Stryker disable next-line StringLiteral,CallExpression: there is always a session',
  "    resolve('other');",
  '',
  '    return;',
  '  }',
  '',
  "  resolve('holds');",
  '}',
].join('\n');

test('check: a mutant Stryker makes only with the comment on fails, with its own reason (#629)', async () => {
  const instrumenter = await loadInstrumenter(api);
  const hides = await hidden(instrumenter, 'a.ts', settle, [3]);

  assert.deepEqual(
    hides.map((m) => `${m.location.start.line}:${m.mutatorName}:${m.onlyWithComments}`),
    ['4:CallExpression:true', '4:StringLiteral:false'],
  );

  const disable = { line: 3, mutators: ['StringLiteral', 'CallExpression'], reason: 'r' };

  const result = check(
    await reportOf(instrumenter, 'a.ts', settle, [3], 'Survived'),
    'a.ts',
    [disable],
    hides,
  );

  assert.equal(result.passed, false);
  assert.deepEqual(result.lines, [
    "- line 3: CallExpression `;` on line 4 exists only with the comment on, so the check can't test it",
  ]);

  // Naming only the mutator the check can test, the comment holds.
  const named = settle.replace('StringLiteral,CallExpression', 'StringLiteral');
  const only = await hidden(instrumenter, 'a.ts', named, [3]);

  assert.deepEqual(
    only.map((m) => `${m.location.start.line}:${m.mutatorName}`),
    ['4:StringLiteral'],
  );

  const held = check(
    await reportOf(instrumenter, 'a.ts', named, [3], 'Survived'),
    'a.ts',
    [{ ...disable, mutators: ['StringLiteral'] }],
    only,
  );

  assert.equal(held.passed, true, held.lines.join('\n'));
});

/** A mutant in the report's coordinates: [start line, mutator, replacement, status]. */
function mutant([line, mutatorName, replacement, status]) {
  return {
    mutatorName,
    replacement,
    status,
    location: { start: { line, column: 3 }, end: { line, column: 9 } },
  };
}

const report = (mutants) => ({ files: { 'src/a.ts': { mutants: mutants.map(mutant) } } });

/** What the comments hide, as `hidden` reports it: the mutants without a status. */
const hides = (mutants) =>
  mutants.map(([line, mutator, replacement]) => {
    const { status: _status, ...rest } = mutant([line, mutator, replacement]);

    return rest;
  });

const disables = [
  { line: 4, mutators: ['StringLiteral'], reason: 'r' },
  { line: 9, mutators: ['ArrayDeclaration', 'ConditionalExpression'], reason: 'r' },
  { line: 20, mutators: ['BooleanLiteral'], reason: 'r', end: 24 },
];

const hiddenMutants = hides([
  [5, 'StringLiteral', '""'],
  [10, 'ArrayDeclaration', '["Stryker was here"]'],
  [10, 'ConditionalExpression', 'true'],
  [21, 'BooleanLiteral', 'false'],
  [23, 'BooleanLiteral', 'true'],
]);

test('check: passes when every hidden mutant is in its comment and all of them survive', () => {
  const result = check(
    report([
      [5, 'StringLiteral', '""', 'Survived'],
      [10, 'ArrayDeclaration', '["Stryker was here"]', 'Survived'],
      [10, 'ConditionalExpression', 'true', 'NoCoverage'],
      [10, 'BooleanLiteral', 'false', 'Killed'],
      [4, 'StringLiteral', '""', 'Killed'],
      [21, 'BooleanLiteral', 'false', 'Survived'],
      [23, 'BooleanLiteral', 'true', 'Survived'],
      [25, 'BooleanLiteral', 'true', 'Killed'],
    ]),
    'src/a.ts',
    disables,
    hiddenMutants,
  );

  assert.equal(result.passed, true);
  assert.deepEqual(result.lines, [
    '- line 4: all 1 StringLiteral mutant(s) survive',
    '- line 9: all 2 ArrayDeclaration/ConditionalExpression mutant(s) survive',
    '- lines 20-24: all 2 BooleanLiteral mutant(s) survive',
  ]);
});

test('check: a killed, timed-out or missing mutant a comment hides fails it', () => {
  const result = check(
    report([
      [5, 'StringLiteral', '""', 'Survived'],
      [10, 'ArrayDeclaration', '["Stryker was here"]', 'Survived'],
      [10, 'ConditionalExpression', 'true', 'Survived'],
      [21, 'BooleanLiteral', 'false', 'Survived'],
      [23, 'BooleanLiteral', 'true', 'Killed'],
    ]),
    'src/a.ts',
    disables,
    hiddenMutants,
  );

  assert.equal(result.passed, false);
  assert.match(result.lines.join('\n'), /lines 20-24: BooleanLiteral `true` on line 23 is Killed/);

  const timedOut = check(
    report([
      [5, 'StringLiteral', '""', 'Timeout'],
      [10, 'ArrayDeclaration', '["Stryker was here"]', 'Survived'],
      [10, 'ConditionalExpression', 'true', 'Survived'],
      [21, 'BooleanLiteral', 'false', 'Survived'],
    ]),
    'src/a.ts',
    disables,
    hiddenMutants,
  );

  assert.equal(timedOut.passed, false);
  assert.match(timedOut.lines.join('\n'), /line 23 is missing from the report/);
});

test('check: a hidden mutant outside every comment, a comment that hides nothing, a still-ignored mutant, or no comments fails', () => {
  const all = [
    [5, 'StringLiteral', '""', 'Survived'],
    [10, 'ArrayDeclaration', '["Stryker was here"]', 'Survived'],
    [10, 'ConditionalExpression', 'true', 'Survived'],
    [21, 'BooleanLiteral', 'false', 'Survived'],
    [23, 'BooleanLiteral', 'true', 'Survived'],
    [40, 'BooleanLiteral', 'true', 'Survived'],
  ];

  assert.equal(check(report(all), 'src/a.ts', disables, hiddenMutants).passed, true);

  const leaked = check(report(all), 'src/a.ts', disables, [
    ...hiddenMutants,
    ...hides([[40, 'BooleanLiteral', 'true']]),
  ]);

  assert.equal(leaked.passed, false);
  assert.match(
    leaked.lines.join('\n'),
    /line 40: BooleanLiteral `true` is hidden, outside every comment's lines/,
  );

  const nothing = check(report(all), 'src/a.ts', disables, hiddenMutants.slice(1));

  assert.equal(nothing.passed, false);
  assert.match(nothing.lines.join('\n'), /line 4: no StringLiteral mutant is hidden by it/);

  assert.equal(
    check(
      report([[5, 'StringLiteral', '""', 'Ignored'], ...all.slice(1)]),
      'src/a.ts',
      disables,
      hiddenMutants,
    ).passed,
    false,
  );
  assert.equal(check(report([]), 'src/a.ts', [], []).passed, false);
  assert.equal(check({ files: {} }, 'src/a.ts', disables, hiddenMutants).passed, false);
});

test('claims: each comment with the mutants it hides', () => {
  assert.deepEqual(claims(disables.slice(2), hiddenMutants), [
    {
      line: 20,
      mutators: ['BooleanLiteral'],
      reason: 'r',
      end: 24,
      mutants: [
        { line: 21, mutator: 'BooleanLiteral', replacement: 'false' },
        { line: 23, mutator: 'BooleanLiteral', replacement: 'true' },
      ],
    },
  ]);
});

// A pair over lines 30-40 with `next-line` disables on lines 32 and 35 inside it, the second naming
// the pair's mutator too (ADR-0118).
const nested = [
  { line: 30, mutators: ['ArrayDeclaration'], reason: 'r', end: 40 },
  { line: 32, mutators: ['OptionalChaining'], reason: 'r' },
  { line: 35, mutators: ['ArrowFunction', 'ArrayDeclaration'], reason: 'r' },
];

const nestedHidden = hides([
  [31, 'ArrayDeclaration', '[]'],
  [33, 'OptionalChaining', 'place.current.append'],
  [36, 'ArrowFunction', '() => undefined'],
  [36, 'ArrayDeclaration', '[]'],
  [37, 'ArrayDeclaration', '[]'],
]);

test('claims: a mutant on a nested next-line comment line is that comment, counted once', () => {
  const by = claims(nested, nestedHidden).map((c) => [
    c.line,
    c.mutants.map((m) => `${m.line}:${m.mutator}`),
  ]);

  assert.deepEqual(by, [
    [30, ['31:ArrayDeclaration', '37:ArrayDeclaration']],
    [32, ['33:OptionalChaining']],
    [35, ['36:ArrowFunction', '36:ArrayDeclaration']],
  ]);
});

test('check: a pair with nested next-line comments holds each to its own mutants', () => {
  const statuses = (killed) =>
    report(
      nestedHidden.map((m) => [
        m.location.start.line,
        m.mutatorName,
        m.replacement,
        `${m.location.start.line}:${m.mutatorName}` === killed ? 'Killed' : 'Survived',
      ]),
    );

  const held = check(statuses(), 'src/a.ts', nested, nestedHidden);

  assert.equal(held.passed, true);
  assert.deepEqual(held.lines, [
    '- lines 30-40: all 2 ArrayDeclaration mutant(s) survive',
    '- line 32: all 1 OptionalChaining mutant(s) survive',
    '- line 35: all 2 ArrowFunction/ArrayDeclaration mutant(s) survive',
  ]);

  // A killed mutant on the nested line fails that comment, and only it.
  const killed = check(statuses('33:OptionalChaining'), 'src/a.ts', nested, nestedHidden);

  assert.equal(killed.passed, false);
  assert.deepEqual(
    killed.lines.filter((l) => !l.includes('survive')),
    ['- line 32: OptionalChaining `place.current.append` on line 33 is Killed, not equivalent'],
  );

  // A pair whose every mutant a nested comment claims hides nothing of its own.
  const redundant = check(statuses(), 'src/a.ts', nested, nestedHidden.slice(1, 4));

  assert.equal(redundant.passed, false);
  assert.match(redundant.lines.join('\n'), /lines 30-40: no ArrayDeclaration mutant is hidden/);
});

test('ranges: the lines of each hidden mutant, once each, for Stryker to mutate those alone', () => {
  const spanning = {
    ...hiddenMutants[0],
    location: { start: { line: 30, column: 5 }, end: { line: 34, column: 2 } },
  };

  assert.equal(
    ranges('src/a.ts', [...hiddenMutants, spanning]),
    'src/a.ts:5-5,src/a.ts:10-10,src/a.ts:21-21,src/a.ts:23-23,src/a.ts:30-34',
  );
});

test('ranges: no hidden mutant mutates the whole file', () => {
  assert.equal(ranges('src/a.ts', []), 'src/a.ts');
});

const repo = mkdtempSync(join(tmpdir(), 'disables-'));

after(() => rmSync(repo, { recursive: true, force: true }));

test('the command line: find, hidden, ranges, neutralize, claims and check on a real diff', () => {
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo,
      encoding: 'utf8',
    });

  mkdirSync(join(repo, 'src'));
  // The app's Stryker install, which `hidden` loads the instrumenter from.
  mkdirSync(join(repo, 'node_modules/@stryker-mutator'), { recursive: true });
  execFileSync('ln', [
    '-s',
    join(api, 'node_modules/@stryker-mutator/core'),
    join(repo, 'node_modules/@stryker-mutator/core'),
  ]);
  writeFileSync(join(repo, 'src/a.ts'), 'export function a() {\n  return f("x");\n}\n');
  git('init', '-q');
  git('add', 'src');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').trim();

  writeFileSync(
    join(repo, 'src/a.ts'),
    'export function a() {\n  // Stryker disable next-line StringLiteral: f ignores its argument\n  return f("x");\n}\n',
  );
  git('commit', '-qam', 'head');

  const found = JSON.parse(
    execFileSync('node', [script, 'find', repo, 'src/a.ts', base], { encoding: 'utf8' }),
  );

  assert.deepEqual(found, {
    disables: [{ line: 2, mutators: ['StringLiteral'], reason: 'f ignores its argument' }],
    other: [],
  });

  const hiddenPath = join(repo, 'hidden.json');

  writeFileSync(
    hiddenPath,
    execFileSync('node', [script, 'hidden', repo, 'src/a.ts', '2'], { encoding: 'utf8' }),
  );

  const hiddenFound = JSON.parse(readFileSync(hiddenPath, 'utf8'));

  assert.deepEqual(
    hiddenFound.map((m) => [m.location.start.line, m.mutatorName, m.replacement]),
    [[3, 'StringLiteral', '""']],
  );

  assert.equal(
    execFileSync('node', [script, 'ranges', 'src/a.ts', hiddenPath], { encoding: 'utf8' }),
    'src/a.ts:3-3\n',
  );

  execFileSync('node', [script, 'neutralize', repo, 'src/a.ts', '2']);
  assert.match(readFileSync(join(repo, 'src/a.ts'), 'utf8'), /Stryker check-disabled next-line/);

  assert.deepEqual(
    JSON.parse(
      execFileSync('node', [script, 'claims', JSON.stringify(found.disables), hiddenPath], {
        encoding: 'utf8',
      }),
    )[0].mutants,
    [{ line: 3, mutator: 'StringLiteral', replacement: '""' }],
  );

  const write = (status) =>
    writeFileSync(
      join(repo, 'r.json'),
      JSON.stringify({
        files: { 'src/a.ts': { mutants: hiddenFound.map((m) => ({ ...m, status })) } },
      }),
    );

  const ok = () =>
    execFileSync(
      'node',
      [
        script,
        'check',
        join(repo, 'r.json'),
        'src/a.ts',
        JSON.stringify(found.disables),
        hiddenPath,
      ],
      { encoding: 'utf8' },
    );

  write('Survived');
  assert.match(ok(), /Every disabled mutant survives/);
  write('Killed');
  assert.throws(
    ok,
    (error) => error.status === 1 && /is Killed, not equivalent/.test(error.stdout),
  );
});

test('the command line: PR 600, a pair with next-line disables inside it, end to end', () => {
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: router,
      encoding: 'utf8',
    });

  const router = mkdtempSync(join(tmpdir(), 'disables-router-'));

  try {
    mkdirSync(join(router, 'src'));
    mkdirSync(join(router, 'node_modules/@stryker-mutator'), { recursive: true });
    execFileSync('ln', [
      '-s',
      join(api, 'node_modules/@stryker-mutator/core'),
      join(router, 'node_modules/@stryker-mutator/core'),
    ]);

    const anchor = (comments) =>
      [
        "import { useLayoutEffect, useRef } from 'react';",
        '',
        'export function PageAnchor({ host }: { readonly host: HTMLElement }) {',
        '  const place = useRef<HTMLDivElement>(null);',
        '',
        ...(comments ? ['  // Stryker disable ArrayDeclaration: `host` never changes'] : []),
        '  useLayoutEffect(() => {',
        ...(comments
          ? ['    // Stryker disable next-line OptionalChaining: the ref is set by now']
          : []),
        '    place.current?.append(host);',
        '',
        ...(comments
          ? ['    // Stryker disable next-line ArrowFunction: React removes the host anyway']
          : []),
        '    return () => host.remove();',
        '  }, [host]);',
        '',
        ...(comments ? ['  // Stryker restore ArrayDeclaration'] : []),
        '  return <div ref={place} />;',
        '}',
        '',
      ].join('\n');

    writeFileSync(join(router, 'src/router.tsx'), anchor(false));
    git('init', '-q');
    git('add', 'src');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD').trim();

    writeFileSync(join(router, 'src/router.tsx'), anchor(true));
    git('commit', '-qam', 'head');

    const found = JSON.parse(
      execFileSync('node', [script, 'find', router, 'src/router.tsx', base], { encoding: 'utf8' }),
    );

    assert.deepEqual(
      found.disables.map((d) => [d.line, d.mutators.join(), d.end]),
      [
        [6, 'ArrayDeclaration', 15],
        [8, 'OptionalChaining', undefined],
        [11, 'ArrowFunction', undefined],
      ],
    );
    assert.deepEqual(found.other, []);

    const hiddenPath = join(router, 'hidden.json');

    writeFileSync(
      hiddenPath,
      execFileSync(
        'node',
        [script, 'hidden', router, 'src/router.tsx', ...found.disables.map((d) => String(d.line))],
        { encoding: 'utf8' },
      ),
    );

    const by = JSON.parse(
      execFileSync('node', [script, 'claims', JSON.stringify(found.disables), hiddenPath], {
        encoding: 'utf8',
      }),
    ).map((c) => [c.line, c.mutants.map((m) => `${m.line}:${m.mutator}`)]);

    assert.deepEqual(by, [
      [6, ['13:ArrayDeclaration']],
      [8, ['9:OptionalChaining']],
      [11, ['12:ArrowFunction']],
    ]);

    const hiddenFound = JSON.parse(readFileSync(hiddenPath, 'utf8'));

    writeFileSync(
      join(router, 'r.json'),
      JSON.stringify({
        files: {
          'src/router.tsx': { mutants: hiddenFound.map((m) => ({ ...m, status: 'Survived' })) },
        },
      }),
    );

    assert.match(
      execFileSync(
        'node',
        [
          script,
          'check',
          join(router, 'r.json'),
          'src/router.tsx',
          JSON.stringify(found.disables),
          hiddenPath,
        ],
        { encoding: 'utf8' },
      ),
      /Every disabled mutant survives/,
    );
  } finally {
    rmSync(router, { recursive: true, force: true });
  }
});
