// Pins how CI's `mutation` job finds a Mutation ticket's mutants in the pull request's version of
// its file (ADR-0120). Run by scripts/test-stryker-ticket-mutants.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { listed, select, shift } from './ticket-mutants.mjs';

const script = join(import.meta.dirname, 'ticket-mutants.mjs');
const api = join(import.meta.dirname, '../../apps/api');

/** A mutant as the instrumenter lists it: 0-based lines. */
const at = (line, mutatorName, replacement, endLine = line) => ({
  mutatorName,
  replacement,
  location: { start: { line: line - 1, column: 2 }, end: { line: endLine - 1, column: 9 } },
});

test('listed: each mutant line of the description, and nothing else', () => {
  const description = [
    '### Mutants',
    '',
    '- `apps/api/src/a.ts:14` Survived, Regex: `` /\\d+$/ ``',
    '- `apps/api/src/a.ts:52` NoCoverage, StringLiteral: `` "" ``',
    '- `apps/api/src/a.ts:60` Survived, StringLiteral: `` `x ${y}` `` ',
    "- a list item that isn't a mutant",
  ].join('\n');

  assert.deepEqual(listed(description), [
    { path: 'apps/api/src/a.ts', line: 14, mutator: 'Regex', replacement: '/\\d+$/' },
    { path: 'apps/api/src/a.ts', line: 52, mutator: 'StringLiteral', replacement: '""' },
    { path: 'apps/api/src/a.ts', line: 60, mutator: 'StringLiteral', replacement: '`x ${y}`' },
  ]);
});

test('select: the mutant with the same mutator and replacement nearest the listed line', () => {
  const mutants = [
    at(3, 'StringLiteral', '""'),
    at(41, 'StringLiteral', '""'),
    at(41, 'ConditionalExpression', 'true'),
    at(90, 'StringLiteral', '""'),
  ];

  // Listed on line 40; a disable comment above has moved it to 41.
  const entries = [
    { path: 'apps/api/src/a.ts', line: 40, mutator: 'StringLiteral', replacement: '""' },
  ];

  const { matched, missing } = select('apps/api/src/a.ts', mutants, entries);

  assert.deepEqual(
    matched.map((m) => [m.location.start.line, m.mutatorName]),
    [[41, 'StringLiteral']],
  );
  assert.deepEqual(missing, []);
});

test('select: two listed mutants of one kind, both moved down a line, stay two', () => {
  const mutants = [at(41, 'StringLiteral', '""'), at(42, 'StringLiteral', '""')];

  // Listed on 40 and 41, out of order; a disable comment above has moved them to 41 and 42. The
  // one listed on 41 is nearest 41 too, but the one listed on 40 has taken it.
  const entries = [
    { path: 'p', line: 41, mutator: 'StringLiteral', replacement: '""' },
    { path: 'p', line: 40, mutator: 'StringLiteral', replacement: '""' },
  ];

  const { matched, missing } = select('p', mutants, entries);

  assert.deepEqual(
    matched.map((m) => m.location.start.line),
    [41, 42],
  );
  assert.deepEqual(missing, []);
});

test('select: of two as near, the lower, since added lines only move a mutant down', () => {
  // Listed on 50, moved to 51 by a comment above; the one on 49 was killed, so isn't listed.
  const mutants = [at(49, 'StringLiteral', '""'), at(51, 'StringLiteral', '""')];
  const entries = [{ path: 'p', line: 50, mutator: 'StringLiteral', replacement: '""' }];

  assert.deepEqual(
    select('p', mutants, entries).matched.map((m) => m.location.start.line),
    [51],
  );
});

test('select: a listed line moved by the diff matches where it is now, past a nearer one', () => {
  // Listed on 50; a `disable` … `restore` pair above moved it to 52. The one on 49 is nearer 50.
  const mutants = [at(49, 'StringLiteral', '""'), at(52, 'StringLiteral', '""')];
  const entries = [{ path: 'p', line: 50, mutator: 'StringLiteral', replacement: '""' }];

  const diff = [
    '@@ -10,0 +11 @@',
    '+  // Stryker disable X: r',
    '@@ -20,0 +22 @@',
    '+  // Stryker restore X',
  ].join('\n');

  assert.deepEqual(
    select('p', mutants, entries, shift(diff)).matched.map((m) => m.location.start.line),
    [52],
  );
});

test('shift: lines below an insertion move down; a changed line goes to its hunk', () => {
  const diff = ['@@ -3,0 +4 @@', '+a', '@@ -9,2 +10,3 @@', '-b', '-c', '+d', '+e', '+f'].join('\n');
  const to = shift(diff);

  assert.deepEqual([1, 3, 4, 8, 9, 10, 11, 20].map(to), [1, 3, 5, 9, 10, 10, 13, 22]);
  assert.equal(shift('')(7), 7);
});

test('select: a listed mutant with every one of its kind taken is missing', () => {
  const entries = [
    { path: 'p', line: 5, mutator: 'StringLiteral', replacement: '""' },
    { path: 'p', line: 6, mutator: 'StringLiteral', replacement: '""' },
  ];

  const { matched, missing } = select('p', [at(5, 'StringLiteral', '""')], entries);

  assert.equal(matched.length, 1);
  assert.deepEqual(missing, [entries[1]]);
});

test('select: a replacement compared as the ticket shows it, whitespace collapsed and cut to 80', () => {
  const long = `{\n  ${'a'.repeat(100)}\n}`;
  const shown = `{ ${'a'.repeat(78)}`;
  const entries = [{ path: 'p', line: 5, mutator: 'BlockStatement', replacement: shown }];

  const { matched } = select('p', [at(5, 'BlockStatement', long, 9)], entries);

  assert.equal(matched.length, 1);
  assert.deepEqual(matched[0].location.end, { line: 9, column: 10 });
});

test('select: a listed mutant the file no longer has is missing, and another file is ignored', () => {
  const entries = [
    { path: 'p', line: 5, mutator: 'Regex', replacement: '/x/' },
    { path: 'other', line: 5, mutator: 'StringLiteral', replacement: '""' },
  ];

  const { matched, missing } = select('p', [at(5, 'StringLiteral', '""')], entries);

  assert.deepEqual(matched, []);
  assert.deepEqual(missing, [entries[0]]);
});

const repo = mkdtempSync(join(tmpdir(), 'ticket-mutants-'));

after(() => rmSync(repo, { recursive: true, force: true }));

test('the command line: the ranges of the listed mutants, or the whole file', () => {
  mkdirSync(join(repo, 'src'));
  // The app's Stryker install, which the command loads the instrumenter from.
  mkdirSync(join(repo, 'node_modules/@stryker-mutator'), { recursive: true });
  symlinkSync(
    join(api, 'node_modules/@stryker-mutator/core'),
    join(repo, 'node_modules/@stryker-mutator/core'),
  );
  writeFileSync(
    join(repo, 'src/a.ts'),
    [
      'export function a(x: number) {',
      '  // Stryker disable next-line StringLiteral: f ignores its argument',
      '  f("x");',
      '  if (x > 1) {',
      '    return "big";',
      '  }',
      '  return "small";',
      '}',
    ].join('\n'),
  );

  const run = (description) => {
    writeFileSync(join(repo, 'description.md'), description);

    return execFileSync(
      'node',
      [script, 'ranges', repo, 'src/a.ts', join(repo, 'description.md')],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
  };

  // Listed before the disable comment was added, so each line is one lower than it is now.
  const listedNow = [
    `- \`${repo}/src/a.ts:2\` Survived, StringLiteral: \`\` "" \`\``,
    `- \`${repo}/src/a.ts:3\` Survived, ConditionalExpression: \`\` true \`\``,
    `- \`${repo}/src/a.ts:3\` Survived, BlockStatement: \`\` {} \`\``,
  ].join('\n');

  assert.equal(run(listedNow), 'src/a.ts:3-3,src/a.ts:4-4,src/a.ts:4-6');
  assert.equal(run('No list here.'), 'src/a.ts');
  assert.equal(run(`- \`${repo}/src/a.ts:3\` Survived, Regex: \`\` /x/ \`\``), 'src/a.ts');
});

test("the command line: a listed mutant it can't find again is written down and warned about", () => {
  const missingPath = join(repo, 'missing.json');
  const gone = `- \`${repo}/src/a.ts:9\` Survived, Regex: \`\` /x/ \`\``;
  const found = `- \`${repo}/src/a.ts:2\` Survived, StringLiteral: \`\` "" \`\``;

  const run = (description) => {
    writeFileSync(join(repo, 'description.md'), description);

    return spawnSync(
      'node',
      [script, 'ranges', repo, 'src/a.ts', join(repo, 'description.md'), missingPath],
      { encoding: 'utf8' },
    );
  };

  const narrowed = run(`${found}\n${gone}`);

  assert.equal(narrowed.stdout.trim(), 'src/a.ts:3-3');
  assert.match(
    narrowed.stderr,
    /^::warning::Listed mutant not in src\/a\.ts any more.*line 9, Regex/m,
  );
  assert.deepEqual(JSON.parse(readFileSync(missingPath, 'utf8')), [
    { line: 9, mutator: 'Regex', replacement: '/x/' },
  ]);

  // The whole file ran: nothing went unmutated.
  run(gone);
  assert.deepEqual(JSON.parse(readFileSync(missingPath, 'utf8')), []);
});

test('the command line: --base moves the listed lines by the diff from it', () => {
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo,
      encoding: 'utf8',
    });

  const lines = ['export function a() {', '  f("x");', '  g("y");', '  return "z";', '}'];

  writeFileSync(join(repo, 'src/b.ts'), lines.join('\n'));
  git('init', '-q');
  git('add', 'src/b.ts');
  git('commit', '-qm', 'base');
  // Two comments above `g("y")` move it from line 3 to 5: `f("x")`, on 2, is nearer 3.
  lines.splice(2, 0, '  // one', '  // two');
  writeFileSync(join(repo, 'src/b.ts'), lines.join('\n'));
  git('commit', '-qam', 'head');
  writeFileSync(
    join(repo, 'description.md'),
    `- \`${repo}/src/b.ts:3\` Survived, StringLiteral: \`\` "" \`\``,
  );

  const ranges = (...extra) =>
    execFileSync(
      'node',
      [script, 'ranges', repo, 'src/b.ts', join(repo, 'description.md'), ...extra],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();

  assert.equal(ranges('--base', 'HEAD~1'), 'src/b.ts:5-5');
  assert.equal(ranges(), 'src/b.ts:2-2');
});
