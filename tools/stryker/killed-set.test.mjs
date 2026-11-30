// Pins the killed-set check on Mutation pull requests (ADR-0083, ADR-0090). Run by
// scripts/test-stryker-killed-set.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { compare, fromNightly, merge, targets, versions } from './killed-set.mjs';

const app = mkdtempSync(join(tmpdir(), 'killed-set-'));

after(() => rmSync(app, { recursive: true, force: true }));

function write(file, text = '') {
  mkdirSync(join(app, dirname(file)), { recursive: true });
  writeFileSync(join(app, file), text);
}

write('src/modules/a/A.tsx');

write('src/modules/a/format.ts');

write('src/modules/a/index.ts');

write('src/modules/a/helpers.test.ts');

write('src/shared/api.ts');

write('src/shared/ui/index.ts');

// The base's A.test.tsx, committed: it also tests format.ts, a test (and its import) the head drops.
const imports = [
  "import { render } from '@testing-library/react';",
  "import { A } from './A';",
  "import { Button } from '../../shared/ui';",
  "import { client } from '../../shared/api';",
  "import { seed } from './helpers.test';",
  "import { missing } from './missing';",
  "import type { Thing } from '../../../outside';",
  "import { table } from './schema';",
  "import { fake } from '../../shared/testing/fake-api';",
];

write('src/modules/a/schema.ts');

write('src/shared/testing/fake-api.ts');

write('src/modules/a/A.test.tsx', [...imports, "import { format } from './format.js';"].join('\n'));

const git = (...args) => execFileSync('git', args, { cwd: app, stdio: 'ignore' });

git('init', '-q');

git('add', '.');

git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');

write('src/modules/a/A.test.tsx', imports.join('\n'));

write('src/modules/a/New.test.tsx', "import { client } from '../../shared/api';");

const test_ = 'src/modules/a/A.test.tsx';

test('targets: the ticket file and the source files the tests import relatively', () => {
  assert.deepEqual(targets(app, 'src/modules/a/A.tsx', { [test_]: versions(app, test_) }), [
    'src/modules/a/A.tsx',
    'src/shared/api.ts',
  ]);
});

test("targets: a file only the base's version of a test imports still counts", () => {
  assert.deepEqual(targets(app, 'src/modules/a/A.tsx', { [test_]: versions(app, test_, 'HEAD') }), [
    'src/modules/a/A.tsx',
    'src/modules/a/format.ts',
    'src/shared/api.ts',
  ]);
});

test('versions: a file the base lacks has only its head, a deleted one only its base', () => {
  assert.equal(versions(app, 'src/modules/a/New.test.tsx', 'HEAD').length, 1);
  rmSync(join(app, 'src/modules/a/format.ts'));
  assert.equal(versions(app, 'src/modules/a/format.ts', 'HEAD').length, 1);
  assert.deepEqual(versions(app, 'src/modules/a/Gone.test.tsx', 'HEAD'), []);
  write('src/modules/a/format.ts');
});

// CI's base run swaps the pull request's test files for the base's with these two commands, the
// first removing the files the pull request added (ci.yml, "Mutate with the base's tests").
test("git restore: the base's test files, then the head's again, as CI's steps run it", () => {
  const repo = mkdtempSync(join(tmpdir(), 'killed-set-git-'));

  const run = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo,
      encoding: 'utf8',
    });

  const read = (file) =>
    existsSync(join(repo, file)) ? readFileSync(join(repo, file), 'utf8') : null;

  try {
    run('init', '-q');
    writeFileSync(join(repo, 'A.test.ts'), 'base');
    run('add', '.');
    run('commit', '-qm', 'base');
    const base = run('rev-parse', 'HEAD').trim();

    writeFileSync(join(repo, 'A.test.ts'), 'head');
    writeFileSync(join(repo, 'New.test.ts'), 'added');
    run('add', '.');
    run('commit', '-qm', 'head');

    run('restore', `--source=${base}`, '--', 'A.test.ts', 'New.test.ts');
    assert.equal(read('A.test.ts'), 'base');
    assert.equal(read('New.test.ts'), null, 'a test file the pull request added is gone');

    run('restore', '--source=HEAD', '--', 'A.test.ts', 'New.test.ts');
    assert.equal(read('A.test.ts'), 'head');
    assert.equal(read('New.test.ts'), 'added');
    run('diff', '--exit-code', 'HEAD');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

/** A Stryker report: file → [line, mutator, replacement, status]. */
function report(files) {
  return {
    files: Object.fromEntries(
      Object.entries(files).map(([file, mutants]) => [
        file,
        {
          mutants: mutants.map(([line, mutatorName, replacement, status]) => ({
            mutatorName,
            replacement,
            status,
            location: { start: { line, column: 1 }, end: { line, column: 9 } },
          })),
        },
      ]),
    ),
  };
}

const base = report({
  'src/a.ts': [
    [1, 'ConditionalExpression', 'true', 'Killed'],
    [1, 'ConditionalExpression', 'false', 'Killed'],
    [2, 'StringLiteral', '""', 'Timeout'],
    [3, 'BlockStatement', '{}', 'Survived'],
  ],
  'src/b.ts': [[5, 'EqualityOperator', 'a !== b', 'Killed']],
});

test('compare: nothing lost when the head detects all the base does', () => {
  const head = report({
    'src/a.ts': [
      [1, 'ConditionalExpression', 'true', 'Killed'],
      [1, 'ConditionalExpression', 'false', 'Timeout'],
      [2, 'StringLiteral', '""', 'Killed'],
      [3, 'BlockStatement', '{}', 'Killed'],
    ],
    'src/b.ts': [[5, 'EqualityOperator', 'a !== b', 'Killed']],
  });

  assert.deepEqual(compare(base, head), { killed: 4, lost: [] });
});

test('compare: a mutant the base kills and the head lets survive is lost', () => {
  const head = report({
    'src/a.ts': [
      [1, 'ConditionalExpression', 'true', 'Killed'],
      [1, 'ConditionalExpression', 'false', 'Survived'],
      [2, 'StringLiteral', '""', 'NoCoverage'],
      [3, 'BlockStatement', '{}', 'Survived'],
    ],
    'src/b.ts': [[5, 'EqualityOperator', 'a !== b', 'Killed']],
  });

  assert.deepEqual(compare(base, head).lost, [
    'src/a.ts:1:1-1:9 ConditionalExpression → false',
    'src/a.ts:2:1-2:9 StringLiteral → ""',
  ]);
});

test('compare: a file or mutant missing from the head is lost, not passed', () => {
  const head = report({ 'src/a.ts': [[1, 'ConditionalExpression', 'true', 'Killed']] });

  assert.equal(compare(base, head).lost.length, 3);
  assert.equal(compare(base, { files: {} }).lost.length, 4);
});

test('compare: the same place with another replacement is another mutant', () => {
  const head = report({
    'src/a.ts': [
      [1, 'ConditionalExpression', 'true', 'Killed'],
      [1, 'ConditionalExpression', 'false', 'Killed'],
      [2, 'StringLiteral', '"Stryker was here!"', 'Killed'],
    ],
    'src/b.ts': [[5, 'EqualityOperator', 'a !== b', 'Killed']],
  });

  assert.deepEqual(compare(base, head).lost, ['src/a.ts:2:1-2:9 StringLiteral → ""']);
});

// The nightly run's report on a file: its source, as Stryker read it, and one mutant.
const nightly = (source, status = 'Killed') => ({
  source,
  mutants: [
    {
      mutatorName: 'StringLiteral',
      replacement: '""',
      status,
      location: { start: { line: 1, column: 1 }, end: { line: 1, column: 9 } },
    },
  ],
});

test("fromNightly: a file stands in for the base's only when its source is the merge base's", () => {
  const atBase = { 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c', 'src/d.ts': 'd' };

  const shards = [
    { files: { 'src/a.ts': nightly('a'), 'src/b.ts': nightly('b, since changed') } },
    { files: { 'src/d.ts': { mutants: nightly('d').mutants } } },
  ];

  const { report, remaining } = fromNightly(
    shards,
    ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts'],
    (file) => atBase[file],
  );

  assert.deepEqual(Object.keys(report.files), ['src/a.ts']);
  assert.equal(report.files['src/a.ts'], shards[0].files['src/a.ts']);
  // Changed since the nightly; in no shard's report (one that failed); no source in the report;
  // not in the merge base at all.
  assert.deepEqual(remaining, ['src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']);
});

test('fromNightly: no reports leave every file to the run', () => {
  assert.deepEqual(
    fromNightly([], ['src/a.ts'], () => 'a'),
    {
      report: { files: {} },
      remaining: ['src/a.ts'],
    },
  );
});

test("merge: one report of the nightly's files and the run's", () => {
  const a = { files: { 'src/a.ts': nightly('a') } };
  const b = { files: { 'src/b.ts': nightly('b') } };

  assert.deepEqual(Object.keys(merge([a, b]).files), ['src/a.ts', 'src/b.ts']);
  assert.deepEqual(merge([a, {}]), { files: a.files });
  assert.throws(() => merge([a, a]), /src\/a\.ts is in two reports/);
});

test('merged nightly and run reports compare like one run', () => {
  const head = { files: { 'src/a.ts': nightly('a'), 'src/b.ts': nightly('b', 'Survived') } };

  const base = merge([
    { files: { 'src/a.ts': nightly('a') } },
    { files: { 'src/b.ts': nightly('b') } },
  ]);

  assert.deepEqual(compare(base, head), {
    killed: 2,
    lost: ['src/b.ts:1:1-1:9 StringLiteral → ""'],
  });
});

test('the command line: nightly writes the covered files and prints the rest; merge joins them', () => {
  // At the fixture's base commit, src/shared/api.ts and src/modules/a/format.ts are empty.
  write('shard-1.json', JSON.stringify({ files: { 'src/shared/api.ts': nightly('') } }));
  write('shard-2.json', JSON.stringify({ files: { 'src/modules/a/format.ts': nightly('old') } }));
  const script = join(import.meta.dirname, 'killed-set.mjs');
  const out = join(app, 'nightly.json');

  const printed = execFileSync(
    'node',
    [
      script,
      'nightly',
      app,
      'HEAD',
      'src/modules/a/A.tsx,src/modules/a/format.ts,src/shared/api.ts',
      out,
      join(app, 'shard-1.json'),
      join(app, 'shard-2.json'),
    ],
    { encoding: 'utf8' },
  );

  assert.equal(printed.trim(), 'src/modules/a/A.tsx,src/modules/a/format.ts');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(out, 'utf8')).files), ['src/shared/api.ts']);

  write('run.json', JSON.stringify({ files: { 'src/modules/a/A.tsx': nightly('') } }));
  execFileSync('node', [script, 'merge', join(app, 'base.json'), out, join(app, 'run.json')]);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(app, 'base.json'), 'utf8')).files), [
    'src/shared/api.ts',
    'src/modules/a/A.tsx',
  ]);
});

test('the command line: compare exits 1 with the lost mutants, 0 without', () => {
  write('base.json', JSON.stringify(base));
  write('same.json', JSON.stringify(base));
  write(
    'worse.json',
    JSON.stringify(report({ 'src/b.ts': [[5, 'EqualityOperator', 'a !== b', 'Killed']] })),
  );
  const script = join(import.meta.dirname, 'killed-set.mjs');

  const run = (head) =>
    execFileSync('node', [script, 'compare', join(app, 'base.json'), join(app, head)], {
      encoding: 'utf8',
    });

  assert.match(run('same.json'), /still detect all 4 mutants/);
  assert.throws(
    () => run('worse.json'),
    (error) => error.status === 1 && /no longer detect 3 of the 4/.test(error.stdout),
  );
  assert.equal(
    execFileSync(
      'node',
      [script, 'targets', app, 'src/modules/a/A.tsx', 'HEAD', 'src/modules/a/A.test.tsx'],
      { encoding: 'utf8' },
    ).trim(),
    'src/modules/a/A.tsx,src/modules/a/format.ts,src/shared/api.ts',
  );
});

test('the command line runs through a symlink and a path with a space in it', () => {
  const dir = join(app, 'a dir');

  mkdirSync(dir);
  symlinkSync(join(import.meta.dirname, 'killed-set.mjs'), join(dir, 'killed-set.mjs'));
  assert.throws(
    () => execFileSync('node', [join(dir, 'killed-set.mjs')], { encoding: 'utf8', stdio: 'pipe' }),
    (error) => error.status === 2 && /usage/.test(error.stderr),
  );
});
