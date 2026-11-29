// Pins the killed-set check on Mutation pull requests (ADR-0083). Run by
// scripts/test-stryker-killed-set.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { compare, targets } from './killed-set.mjs';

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

write(
  'src/modules/a/A.test.tsx',
  [
    "import { render } from '@testing-library/react';",
    "import { A } from './A';",
    "import { format } from './format.js';",
    "import { Button } from '../../shared/ui';",
    "import { client } from '../../shared/api';",
    "import { seed } from './helpers.test';",
    "import { missing } from './missing';",
    "import type { Thing } from '../../../outside';",
  ].join('\n'),
);

test('targets: the ticket file and the source files the tests import relatively', () => {
  assert.deepEqual(targets(app, 'src/modules/a/A.tsx', ['src/modules/a/A.test.tsx']), [
    'src/modules/a/A.tsx',
    'src/modules/a/format.ts',
    'src/shared/api.ts',
  ]);
});

test('targets: a test file that no longer exists adds nothing', () => {
  assert.deepEqual(targets(app, 'src/modules/a/format.ts', ['src/modules/a/Gone.test.tsx']), [
    'src/modules/a/format.ts',
  ]);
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
      [script, 'targets', app, 'src/modules/a/A.tsx', 'src/modules/a/A.test.tsx'],
      { encoding: 'utf8' },
    ).trim(),
    'src/modules/a/A.tsx,src/modules/a/format.ts,src/shared/api.ts',
  );
});
