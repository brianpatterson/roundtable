// Pins which earlier results the nightly mutation run forgets (ADR-0139). Run by
// scripts/test-stryker-prune-incremental.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { prune } from './prune-incremental.mjs';

const script = fileURLToPath(new URL('prune-incremental.mjs', import.meta.url));
const app = mkdtempSync(join(tmpdir(), 'prune-'));

after(() => rmSync(app, { recursive: true, force: true }));

const mutant = (id, status, isStatic) => ({ id, status, static: isStatic });
const ids = (report, file) => report.files[file].mutants.map(({ id }) => id);

test('a file another shard mutates now is dropped, and this shard’s files stay', () => {
  const report = {
    files: {
      'src/moved.ts': { mutants: [mutant('1', 'Survived', false)] },
      'src/mine.ts': { mutants: [mutant('2', 'Survived', false)] },
    },
  };

  assert.deepEqual(prune(report, ['src/mine.ts', 'src/new.ts']), { files: 1, survivors: 0 });
  assert.deepEqual(Object.keys(report.files), ['src/mine.ts']);
});

test('only static survivors are forgotten: Stryker retests the others itself', () => {
  const report = {
    files: {
      'src/mine.ts': {
        mutants: [
          mutant('static survivor', 'Survived', true),
          mutant('static killed', 'Killed', true),
          mutant('static ignored', 'Ignored', true),
          mutant('survivor', 'Survived', false),
          mutant('no coverage', 'NoCoverage', false),
          { id: 'not marked', status: 'Survived' },
        ],
      },
    },
  };

  assert.deepEqual(prune(report, ['src/mine.ts']), { files: 0, survivors: 1 });
  assert.deepEqual(ids(report, 'src/mine.ts'), [
    'static killed',
    'static ignored',
    'survivor',
    'no coverage',
    'not marked',
  ]);
});

const run = (shard) =>
  spawnSync(process.execPath, [script, app], {
    encoding: 'utf8',
    env: { ...process.env, MUTATION_SHARD: shard },
  });

test('run on an app, it rewrites the file its Stryker config names', () => {
  writeFileSync(
    join(app, 'stryker.config.mjs'),
    "export default { mutate: ['src/mine.ts'], incrementalFile: 'reports/incremental.json' };",
  );

  const none = run('1/2');
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /No earlier results/);

  mkdirSync(join(app, 'reports'));
  const path = join(app, 'reports/incremental.json');
  writeFileSync(
    path,
    JSON.stringify({
      schemaVersion: '1.0',
      files: { 'src/moved.ts': { mutants: [] }, 'src/mine.ts': { mutants: [] } },
    }),
  );

  const pruned = run('1/2');
  assert.equal(pruned.status, 0, pruned.stderr);
  assert.match(pruned.stdout, /Dropped 1 files/);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    schemaVersion: '1.0',
    files: { 'src/mine.ts': { mutants: [] } },
  });
});

test('without a shard it refuses, rather than drop every file', () => {
  assert.equal(run('').status, 2);
});
