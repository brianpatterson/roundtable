// What CI's `mutation` job mutates on a Mutation pull request (ADR-0120): the mutants its ticket
// lists, found again in the pull request's version of the file, rather than the whole file. An API
// file is mostly static mutants, each rerunning the whole suite, so all of one can take hours:
// `better-auth.ts`'s 183 reached 55 in the job's 23 minutes (#615) and left no report.
//
// The ticket lists its mutants (file-mutation-issue.sh), one a line:
// - `<app dir>/<file>:<line>` <status>, <mutator>: `` <replacement> ``
// the replacement's whitespace collapsed and cut to 80 characters, the line from the nightly run.
// Stryker's own instrumenter lists the file's mutants as they are now. For each of the ticket's, the
// one with its mutator and replacement nearest its line is mutated: the line alone may have moved
// (a disable comment above it moves it down one), and the mutator and replacement alone repeat
// (`""` for every string literal).
//
//   node ticket-mutants.mjs ranges <app dir> <file> <description file> [<missing.json>] [--base <rev>]
//     Run from the repository's root, <app dir> as the ticket names it (`apps/api`), <file>
//     relative to it. Prints Stryker's `--mutate` value: the lines of each mutant found, as
//     `ranges` in disables.mjs gives them. With no mutants listed, or none found, the whole file,
//     as before. Each listed one it can't find again is a `::warning::` on stderr and, with
//     <missing.json>, written there as `[{line, mutator, replacement}]` for the review: it wasn't
//     mutated, so the report has no line for it, just as for a killed one. With --base, each
//     listed line is first moved by the file's diff from <rev> to HEAD (`shift`): CI passes the
//     nightly commit the ticket records (its pull request's base, main, for an older ticket), so
//     neither main's changes since nor the lines the pull request adds send the match elsewhere.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { loadInstrumenter, ranges } from './disables.mjs';

/** The mutants a ticket's description lists, each with the line the nightly run found it on. */
export function listed(description) {
  const line = /^- `([^`]+):(\d+)` \w+, (\w+): `` (.*) ``$/;

  return description.split('\n').flatMap((text) => {
    const m = line.exec(text.trimEnd());

    return m ? [{ path: m[1], line: Number(m[2]), mutator: m[3], replacement: m[4] }] : [];
  });
}

/** A replacement as the ticket shows it: jq's `gsub("\\s+"; " ") | .[0:80]`, in characters. */
const shown = (replacement) => [...(replacement ?? '').replace(/\s+/g, ' ')].slice(0, 80).join('');

/**
 * Where a line of the base's file is in the head's, from `git diff -U0 <base> HEAD`: moved by every
 * hunk above it, and a line a hunk changed taken to where that hunk starts now. That's exact for a
 * Mutation pull request's own changes, which only add lines (disable comments). Main's since the
 * nightly run may edit or delete lines too; the nearest match in `select` takes up what's left.
 * @param {string} diff
 * @returns {(line: number) => number}
 */
export function shift(diff) {
  const hunks = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({
    oldStart: Number(m[1]),
    oldCount: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]),
    newCount: m[4] === undefined ? 1 : Number(m[4]),
  }));

  return (line) => {
    let delta = 0;

    for (const h of hunks) {
      // A hunk of no old lines inserts after its old start; one of some replaces them.
      const last = h.oldCount === 0 ? h.oldStart : h.oldStart + h.oldCount - 1;

      if (h.oldCount > 0 && line >= h.oldStart && line <= last) return h.newStart;

      if (line > last) delta += h.newCount - h.oldCount;
    }

    return line + delta;
  };
}

/**
 * For each mutant the ticket lists, in the order of its lines, the file's mutant with its mutator
 * and replacement nearest where its line is now (`at`, by default where it was) that no earlier one
 * took, each in the report's 1-based lines, and the listed ones left with no such mutant. Taking each
 * at most once keeps two listed mutants of one kind apart; of two as near, the lower wins, since
 * added lines only move a mutant down.
 * @param {{ mutatorName: string, replacement?: string, location: object }[]} mutants the file's, as
 *   Stryker's instrumenter lists them (0-based lines)
 * @param {(line: number) => number} [at] where a listed line is now (`shift`)
 */
export function select(path, mutants, entries, at = (line) => line) {
  const found = new Set();
  const missing = [];
  const ordered = entries.filter((e) => e.path === path).sort((a, b) => a.line - b.line);

  for (const entry of ordered) {
    const same = mutants.filter(
      (m) =>
        !found.has(m) &&
        m.mutatorName === entry.mutator &&
        shown(m.replacement) === entry.replacement,
    );

    const target = at(entry.line);
    const distance = (m) => Math.abs(m.location.start.line + 1 - target);

    const nearest = same.sort(
      (a, b) => distance(a) - distance(b) || b.location.start.line - a.location.start.line,
    )[0];

    if (nearest) found.add(nearest);
    else missing.push(entry);
  }

  const matched = [...found].map((m) => ({
    mutatorName: m.mutatorName,
    replacement: m.replacement,
    location: {
      start: { line: m.location.start.line + 1, column: m.location.start.column + 1 },
      end: { line: m.location.end.line + 1, column: m.location.end.column + 1 },
    },
  }));

  return { matched, missing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);

  const baseAt = args.indexOf('--base');
  const base = baseAt === -1 ? undefined : args.splice(baseAt, 2)[1];

  if (command === 'ranges' && (args.length === 3 || args.length === 4)) {
    const [app, file, descriptionPath, missingPath] = args;
    const entries = listed(readFileSync(descriptionPath, 'utf8'));
    let mutate = file;
    let unchecked = [];

    if (entries.length === 0) {
      console.error(`The ticket lists no mutants: mutating all of ${file}.`);
    } else {
      const content = readFileSync(join(app, file), 'utf8');
      const instrumenter = await loadInstrumenter(app);

      const { mutants } = await instrumenter.instrument([{ name: file, content, mutate: true }], {
        plugins: null,
        excludedMutations: [],
        ignorers: [],
      });

      let at;

      if (base) {
        try {
          const diff = execFileSync(
            'git',
            ['diff', '-U0', '--no-renames', base, 'HEAD', '--', `./${file}`],
            {
              cwd: app,
              encoding: 'utf8',
            },
          );

          at = shift(diff);
        } catch {
          console.error(
            `::warning::Couldn't diff ${file} against ${base}: matching by the listed lines.`,
          );
        }
      }

      const { matched, missing } = select(`${app}/${file}`, mutants, entries, at);

      if (matched.length === 0) {
        console.error(`None of the ticket's mutants found: all of ${file}.`);
      } else {
        mutate = ranges(file, matched);
        unchecked = missing.map(({ line, mutator, replacement }) => ({
          line,
          mutator,
          replacement,
        }));

        // A GitHub annotation in CI: not mutated, so absent from the report, as a killed one is.
        for (const m of unchecked) {
          console.error(
            `::warning::Listed mutant not in ${file} any more, so not mutated: line ${m.line}, ${m.mutator} \`${m.replacement}\``,
          );
        }
      }
    }

    // What the review lists as not checked (load-mutation-report.sh); none when it ran the file.
    if (missingPath) writeFileSync(missingPath, JSON.stringify(unchecked));

    console.log(mutate);
  } else {
    console.error(
      'usage: ticket-mutants.mjs ranges <app dir> <file> <description> [missing.json] [--base <rev>]',
    );
    process.exitCode = 2;
  }
}
