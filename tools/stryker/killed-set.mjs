// The killed-set check on a Mutation pull request that removes lines from tests (ADR-0083): every
// mutant main's tests kill must still be killed with the pull request's tests. CI's `mutation` job
// runs Stryker twice on the same files, once with the base's test files and once with the head's,
// and this compares the two reports. Removing a test or an assertion is fine when it kills
// nothing the others don't.
//
//   node killed-set.mjs targets <app dir> <ticket's file> <test file>...
//     Prints, comma-separated for `--mutate`, the files to mutate: the ticket's file and every
//     source file the given test files import by a relative path (paths relative to the app).
//   node killed-set.mjs compare <base mutation.json> <head mutation.json>
//     Prints what the base kills that the head doesn't, and exits 1 if there's any.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import console from 'node:console';
import process from 'node:process';

// Stryker counts a timed-out mutant as detected, like a killed one.
const detected = new Set(['Killed', 'Timeout']);

/** A source file Stryker may mutate: under src/, TypeScript, not a test, not a re-export. */
function mutable(file) {
  return (
    /^src\/.+\.tsx?$/.test(file) &&
    !/\.test\.tsx?$/.test(file) &&
    !/(^|\/)index\.ts$/.test(file) &&
    !file.includes('..')
  );
}

/** The file a relative import names, as Vite resolves it, or undefined. */
function resolve(app, from, specifier) {
  const base = normalize(join(dirname(from), specifier.replace(/\.js$/, '')));

  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    const path = join(app, candidate);

    if (existsSync(path) && statSync(path).isFile()) return relative(app, path);
  }

  return undefined;
}

/**
 * @param {string} app The app's directory.
 * @param {string} ticketFile The ticket's file, relative to the app (`src/…`).
 * @param {string[]} tests Test files, relative to the app.
 * @returns {string[]}
 */
export function targets(app, ticketFile, tests) {
  const files = new Set([ticketFile]);

  for (const test of tests) {
    const path = join(app, test);

    if (!existsSync(path)) continue;
    const source = readFileSync(path, 'utf8');

    for (const [, specifier] of source.matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const file = resolve(app, test, specifier);

      if (file && mutable(file)) files.add(file);
    }
  }

  return [...files].sort();
}

/** Each mutant's identity across two runs on the same source: file, mutator, place, replacement. */
function key(file, mutant) {
  const { start, end } = mutant.location;

  return `${file}:${start.line}:${start.column}-${end.line}:${end.column} ${mutant.mutatorName} → ${mutant.replacement ?? ''}`;
}

function detectedKeys(report) {
  const keys = new Set();

  for (const [file, { mutants }] of Object.entries(report.files ?? {})) {
    for (const mutant of mutants) {
      if (detected.has(mutant.status)) keys.add(key(file, mutant));
    }
  }

  return keys;
}

/**
 * @param {{ files?: Record<string, { mutants: object[] }> }} base
 * @param {{ files?: Record<string, { mutants: object[] }> }} head
 * @returns {{ killed: number, lost: string[] }} How many the base detects, and those the head doesn't.
 */
export function compare(base, head) {
  const before = detectedKeys(base);
  const after = detectedKeys(head);

  return { killed: before.size, lost: [...before].filter((k) => !after.has(k)).sort() };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, ...args] = process.argv.slice(2);

  if (command === 'targets' && args.length >= 2) {
    const [app, ticketFile, ...tests] = args;

    console.log(targets(app, ticketFile, tests).join(','));
  } else if (command === 'compare' && args.length === 2) {
    const [base, head] = args.map((f) => JSON.parse(readFileSync(f, 'utf8')));
    const { killed, lost } = compare(base, head);

    if (lost.length === 0) {
      console.log(`The head's tests still detect all ${killed} mutants the base's detect.`);
    } else {
      console.log(
        `The head's tests no longer detect ${lost.length} of the ${killed} mutants the base's detect:`,
      );

      for (const k of lost) console.log(`- ${k}`);
      process.exitCode = 1;
    }
  } else {
    console.error(
      'usage: killed-set.mjs targets <app> <file> <test>... | compare <base.json> <head.json>',
    );
    process.exitCode = 2;
  }
}
