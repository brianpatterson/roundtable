// Pins the disable check on Mutation pull requests (ADR-0084). Run by
// scripts/test-stryker-disables.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { check, neutralize, parse } from './disables.mjs';

const script = join(import.meta.dirname, 'disables.mjs');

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

test('parse: any other change, or another form of disable, is listed as other', () => {
  const diff = [
    '@@ -5 +5 @@',
    '-  return a;',
    '+  return b;',
    '@@ -8,0 +9,4 @@',
    '+  // Stryker disable all: everything',
    '+  // Stryker disable StringLiteral: a block',
    '+  // Stryker disable next-line StringLiteral:',
    '+  x(); // Stryker disable next-line StringLiteral: after code',
    '@@ -20,2 +21,1 @@',
    '---i;',
    '+++count;',
    '+  // Stryker disable next-line UpdateOperator: count is never read',
  ].join('\n');

  assert.deepEqual(parse(diff), {
    disables: [{ line: 22, mutators: ['UpdateOperator'], reason: 'count is never read' }],
    other: [5, 5, 9, 10, 11, 12, 21, 21],
  });
});

test('neutralize: switches the comments off, keeping every line in place', () => {
  const text = 'a\n  // Stryker disable next-line StringLiteral: why\n  f("x");\n';
  const out = neutralize(text, [2]);

  assert.equal(out.split('\n').length, text.split('\n').length);
  assert.equal(out.split('\n')[1], '  // Stryker check-disabled next-line StringLiteral: why');
  assert.throws(() => neutralize(text, [3]), /line 3 isn't a disable comment/);
});

/** A report for src/a.ts: [start line, mutator, replacement, status]. */
function report(mutants) {
  return {
    files: {
      'src/a.ts': {
        mutants: mutants.map(([line, mutatorName, replacement, status]) => ({
          mutatorName,
          replacement,
          status,
          location: { start: { line, column: 3 }, end: { line, column: 9 } },
        })),
      },
    },
  };
}

const disables = [
  { line: 4, mutators: ['StringLiteral'], reason: 'r' },
  { line: 9, mutators: ['ArrayDeclaration', 'ConditionalExpression'], reason: 'r' },
];

test('check: passes when every comment covers a mutant and all of them survive', () => {
  const result = check(
    report([
      [5, 'StringLiteral', '""', 'Survived'],
      [10, 'ArrayDeclaration', '["Stryker was here"]', 'Survived'],
      [10, 'ConditionalExpression', 'true', 'NoCoverage'],
      [10, 'BooleanLiteral', 'false', 'Killed'],
      [4, 'StringLiteral', '""', 'Killed'],
    ]),
    'src/a.ts',
    disables,
  );

  assert.equal(result.passed, true);
  assert.deepEqual(result.lines, [
    '- line 4: all 1 StringLiteral mutant(s) survive',
    '- line 9: all 2 ArrayDeclaration/ConditionalExpression mutant(s) survive',
  ]);
});

test('check: a killed or timed-out mutant the comment hides fails it', () => {
  const result = check(
    report([
      [5, 'StringLiteral', '""', 'Survived'],
      [10, 'ArrayDeclaration', '[]', 'Survived'],
      [10, 'ConditionalExpression', 'false', 'Killed'],
    ]),
    'src/a.ts',
    disables,
  );

  assert.equal(result.passed, false);
  assert.match(result.lines.join('\n'), /line 9: ConditionalExpression `false` is Killed/);
  assert.equal(
    check(
      report([
        [5, 'StringLiteral', '""', 'Timeout'],
        [10, 'ArrayDeclaration', '[]', 'Survived'],
      ]),
      'src/a.ts',
      disables,
    ).passed,
    false,
  );
});

test('check: a comment that hides nothing, a still-ignored mutant, or no comments at all fails', () => {
  assert.equal(
    check(report([[10, 'ArrayDeclaration', '[]', 'Survived']]), 'src/a.ts', disables).passed,
    false,
  );
  assert.equal(
    check(
      report([
        [5, 'StringLiteral', '""', 'Ignored'],
        [10, 'ArrayDeclaration', '[]', 'Survived'],
      ]),
      'src/a.ts',
      disables,
    ).passed,
    false,
  );
  assert.equal(check(report([]), 'src/a.ts', []).passed, false);
  assert.equal(check({ files: {} }, 'src/a.ts', disables).passed, false);
});

const repo = mkdtempSync(join(tmpdir(), 'disables-'));

after(() => rmSync(repo, { recursive: true, force: true }));

test('the command line: find, neutralize and check on a real diff', () => {
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo,
      encoding: 'utf8',
    });

  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src/a.ts'), 'export function a() {\n  return f("x");\n}\n');
  git('init', '-q');
  git('add', '.');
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

  execFileSync('node', [script, 'neutralize', repo, 'src/a.ts', '2']);
  assert.match(readFileSync(join(repo, 'src/a.ts'), 'utf8'), /Stryker check-disabled next-line/);

  writeFileSync(
    join(repo, 'r.json'),
    JSON.stringify(report([[3, 'StringLiteral', '""', 'Survived']])),
  );

  const ok = () =>
    execFileSync(
      'node',
      [script, 'check', join(repo, 'r.json'), 'src/a.ts', JSON.stringify(found.disables)],
      {
        encoding: 'utf8',
      },
    );

  assert.match(ok(), /Every disabled mutant survives/);
  writeFileSync(
    join(repo, 'r.json'),
    JSON.stringify(report([[3, 'StringLiteral', '""', 'Killed']])),
  );
  assert.throws(
    ok,
    (error) => error.status === 1 && /is Killed, not equivalent/.test(error.stdout),
  );
});
