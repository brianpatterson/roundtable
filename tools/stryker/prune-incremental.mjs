// Drops the results the nightly mutation run must not reuse (ADR-0139) from a shard's restored
// incremental file, before Stryker reads it:
//
//   MUTATION_SHARD=<i>/<n> node tools/stryker/prune-incremental.mjs <app dir>
//
// - Files this shard no longer mutates. Stryker copies their old results into every later report,
//   so a file that moved to the next shard was reported by both, and each of its mutants counted
//   twice: the ticket filer then took the second copy for a mutant no ticket had asked about.
// - Static mutants that survived. Stryker retests a survivor when a new test covers it, but a static
//   mutant (code that runs on import) has no covering tests on record, so it never does, and a
//   mutant a new test kills stayed a survivor.
//
// Every other result stays. With no incremental file (a full run, or nothing cached) it does nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ files: Record<string, { mutants: { status: string, static?: boolean }[] }> }} report
 *   Stryker's incremental file. Changed in place.
 * @param {string[]} mutated The files this shard mutates, relative to the app.
 * @returns {{ files: number, survivors: number }} How many files and static survivors it dropped.
 */
export function prune(report, mutated) {
  const mine = new Set(mutated);
  const dropped = { files: 0, survivors: 0 };

  for (const [name, file] of Object.entries(report.files)) {
    if (!mine.has(name)) {
      delete report.files[name];
      dropped.files += 1;
      continue;
    }

    const kept = file.mutants.filter((m) => !(m.static && m.status === 'Survived'));
    dropped.survivors += file.mutants.length - kept.length;
    file.mutants = kept;
  }

  return dropped;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = process.argv[2];

  // Without a shard, `mutate` is globs, not files, and every file would look moved.
  if (!app || !process.env.MUTATION_SHARD) {
    console.error('usage: MUTATION_SHARD=<i>/<n> prune-incremental.mjs <app dir>');
    process.exit(2);
  }

  const { default: config } = await import(pathToFileURL(resolve(app, 'stryker.config.mjs')).href);
  const path = join(app, config.incrementalFile);

  let text;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.log('No earlier results to prune.');
    process.exit(0);
  }

  const report = JSON.parse(text);
  const { files, survivors } = prune(report, config.mutate);
  writeFileSync(path, JSON.stringify(report));
  console.log(
    `Dropped ${files} files another shard mutates now, and ${survivors} static survivors to test again.`,
  );
}
