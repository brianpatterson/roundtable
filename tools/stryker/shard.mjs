// Splits a Stryker `mutate` list into shards, so the nightly mutation run (ADR-0078) can mutate an
// app in several jobs at once. With MUTATION_SHARD=<i>/<n> (1-based), `shard` returns only the
// files that fall in shard i of n; without it, the patterns unchanged, so local runs and CI's
// one-file run (`--mutate`, ADR-0069) mutate as before.
//
// Shards are contiguous runs of the files in path order, cut so each holds about the same number of
// bytes (a fair stand-in for its number of mutants, which aren't known before Stryker runs). A
// new or deleted file moves only files at the edges of its shard, so most files keep their shard
// and its incremental results (ADR-0062) from the night before.
import { globSync, statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

/**
 * @param {string[]} patterns Stryker `mutate` globs; a leading `!` excludes.
 * @param {string} cwd The directory the globs are relative to (the app).
 * @param {string | undefined} spec MUTATION_SHARD, `<i>/<n>`.
 * @returns {string[]}
 */
export function shard(patterns, cwd, spec = process.env.MUTATION_SHARD) {
  if (!spec) return patterns;
  const match = /^(\d+)\/(\d+)$/.exec(spec);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);

  if (!match || count < 1 || index < 1 || index > count) {
    throw new Error(`MUTATION_SHARD must be <i>/<n> with 1 <= i <= n, not "${spec}"`);
  }

  const include = patterns.filter((p) => !p.startsWith('!'));

  const exclude = new Set(
    globSync(
      patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1)),
      { cwd },
    ),
  );

  const files = globSync(include, { cwd })
    .filter((f) => !exclude.has(f))
    .sort()
    .map((f) => ({ f, size: statSync(join(cwd, f)).size }));

  if (files.length < count) {
    throw new Error(`${files.length} files can't fill ${count} shards`);
  }

  const total = files.reduce((sum, { size }) => sum + size, 0);
  const mine = [];
  let before = 0;
  // The shard of the file before; the first file can only go to the first shard.
  let current = -1;

  for (const [i, { f, size }] of files.entries()) {
    // The shard this file's middle byte falls in, moving on at most one shard per file (so a large
    // file can't leave a shard empty) and early enough that each later shard gets a file.
    const middle = Math.floor(((before + size / 2) / total) * count);
    const latest = count - (files.length - i);
    current = Math.max(Math.min(middle, current + 1), current, latest);
    before += size;

    if (current === index - 1) mine.push(f);
  }

  return mine;
}
