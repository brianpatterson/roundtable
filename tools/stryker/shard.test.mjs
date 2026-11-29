// Pins how the nightly mutation run splits an app into shards (ADR-0078). Run by
// scripts/test-stryker-shard.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { shard } from './shard.mjs';

const app = mkdtempSync(join(tmpdir(), 'shard-'));

after(() => rmSync(app, { recursive: true, force: true }));

// Path → size in bytes.
const files = {
  'src/a.ts': 100,
  'src/b.ts': 100,
  'src/c.ts': 100,
  'src/d.ts': 100,
  'src/big.ts': 400,
  'src/a.test.ts': 5000,
  'src/index.ts': 5000,
};

for (const [file, size] of Object.entries(files)) {
  mkdirSync(join(app, dirname(file)), { recursive: true });
  writeFileSync(join(app, file), 'x'.repeat(size));
}

const patterns = ['src/**/*.ts', '!src/**/*.test.ts', '!src/**/index.ts'];

const shards = (count) =>
  Array.from({ length: count }, (_, i) => shard(patterns, app, `${i + 1}/${count}`));

test('without a shard, the patterns are unchanged', () => {
  assert.deepEqual(shard(patterns, app, undefined), patterns);
  assert.deepEqual(shard(patterns, app, ''), patterns);
});

test('every mutated file is in exactly one shard, and excluded files in none', () => {
  for (const count of [1, 2, 3, 4]) {
    const all = shards(count).flat();
    assert.deepEqual(all.toSorted(), [
      'src/a.ts',
      'src/b.ts',
      'src/big.ts',
      'src/c.ts',
      'src/d.ts',
    ]);
  }
});

test('shards are runs of files in path order, about equal in bytes', () => {
  // 800 bytes in path order: a, b, big (400), c, d. big's middle byte is at 400 of 800.
  assert.deepEqual(shards(2), [
    ['src/a.ts', 'src/b.ts'],
    ['src/big.ts', 'src/c.ts', 'src/d.ts'],
  ]);
});

test('a large file takes the next shard, never leaving one empty', () => {
  // By middle byte alone, big (at 400 of 800) would be in the third of four shards, leaving the
  // second empty.
  assert.deepEqual(shards(4), [
    ['src/a.ts', 'src/b.ts'],
    ['src/big.ts'],
    ['src/c.ts'],
    ['src/d.ts'],
  ]);
  assert.deepEqual(shards(5), [
    ['src/a.ts'],
    ['src/b.ts'],
    ['src/big.ts'],
    ['src/c.ts'],
    ['src/d.ts'],
  ]);
});

test('a large first file still leaves the first shard to itself', () => {
  const first = mkdtempSync(join(tmpdir(), 'shard-first-'));

  try {
    mkdirSync(join(first, 'src'));

    for (const [file, size] of [
      ['a', 600],
      ['b', 100],
      ['c', 100],
      ['d', 100],
      ['e', 100],
    ]) {
      writeFileSync(join(first, `src/${file}.ts`), 'x'.repeat(size));
    }

    // By middle byte alone, a (at 300 of 1000) would be in the second of four shards.
    const split = Array.from({ length: 4 }, (_, i) => shard(['src/*.ts'], first, `${i + 1}/4`));
    assert.deepEqual(split, [['src/a.ts'], ['src/b.ts'], ['src/c.ts'], ['src/d.ts', 'src/e.ts']]);
  } finally {
    rmSync(first, { recursive: true, force: true });
  }
});

test('a new file moves only the files at the edge of a shard', () => {
  writeFileSync(join(app, 'src/e.ts'), 'x'.repeat(100));

  try {
    // 900 bytes: big's middle byte (400) is now in the first half. It was the second shard's
    // first file; the rest stay where they were.
    assert.deepEqual(shards(2), [
      ['src/a.ts', 'src/b.ts', 'src/big.ts'],
      ['src/c.ts', 'src/d.ts', 'src/e.ts'],
    ]);
  } finally {
    rmSync(join(app, 'src/e.ts'));
  }
});

test('more shards than files, or a malformed shard, is an error', () => {
  assert.throws(() => shard(['src/none/*.ts'], app, '1/1'), /0 files can't fill 1 shards/);
  assert.throws(() => shard(patterns, app, '1/6'), /5 files can't fill 6 shards/);

  for (const spec of ['0/2', '3/2', '1/0', '1', 'a/b', '1/2/3']) {
    assert.throws(() => shard(patterns, app, spec), /MUTATION_SHARD/, spec);
  }
});
