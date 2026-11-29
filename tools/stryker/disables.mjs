// The disable check on a Mutation pull request that adds Stryker disable comments (ADR-0084). A
// comment says its mutants are equivalent: no test can tell them from the original. The Review
// workflow's `verify` job tests that claim twice, with the comments switched off. Once with the
// pull request's tests (do the mutants survive?) and once more after an adversarial agent has
// written tests to kill them. Stryker decides; the agent only tries.
//
//   node disables.mjs find <app dir> <file> <base rev>
//     Prints JSON: the disable comments the pull request adds to <file> (relative to the app),
//     `{disables: [{line, mutators, reason}], other: [<line>…]}`. `other` lists each line it adds
//     or removes that isn't one: any is a change the check can't vouch for.
//   node disables.mjs neutralize <app dir> <file> <line>...
//     Switches those comments off in place, keeping every line where it is.
//   node disables.mjs check <mutation.json> <file> <disables JSON>
//     Passes when every comment covers at least one mutant and all of them survive. Exits 1 if not.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The one form the check accepts: one line, named mutators, a reason. A block `disable`, `all`, or
// a comment after code stays the Owner's, as before.
const comment = /^\s*\/\/ Stryker disable next-line ([A-Za-z]+(?:,[A-Za-z]+)*): (\S.*)$/;

// A neutralized comment no longer matches Stryker's `Stryker disable`.
const off = 'Stryker check-disabled';

// What a surviving mutant looks like. Ignored, a compile or runtime error, or a timeout isn't
// evidence of equivalence.
const survived = new Set(['Survived', 'NoCoverage']);

/**
 * The disable comments a unified diff (`git diff -U0`) adds, and every other line it changes.
 * @param {string} diff
 * @returns {{ disables: { line: number, mutators: string[], reason: string }[], other: number[] }}
 */
export function parse(diff) {
  const disables = [];
  const other = [];
  let line = 0;
  let inHunk = false;

  for (const text of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);

    if (hunk) {
      line = Number(hunk[1]);
      inHunk = true;
      continue;
    }

    // The file's headers come before its first hunk; after it, `+++x` is an added `++x`.
    if (!inHunk) continue;

    if (text.startsWith('+')) {
      const match = comment.exec(text.slice(1));

      if (match) disables.push({ line, mutators: match[1].split(','), reason: match[2] });
      else other.push(line);
      line += 1;
    } else if (text.startsWith('-')) {
      other.push(line);
    }
  }

  return { disables, other };
}

/** @returns {string} The file with the comments on those lines switched off. */
export function neutralize(text, lines) {
  const all = text.split('\n');

  for (const line of lines) {
    const index = line - 1;

    if (!comment.test(all[index] ?? '')) throw new Error(`line ${line} isn't a disable comment`);
    all[index] = all[index].replace('Stryker disable', off);
  }

  return all.join('\n');
}

/**
 * Each comment's mutants in a report of a run with the comments switched off: those that start on
 * the next line, by one of the mutators it names.
 * @returns {{ passed: boolean, lines: string[] }}
 */
export function check(report, file, disables) {
  const mutants = report.files?.[file]?.mutants ?? [];
  const lines = [];
  let passed = disables.length > 0;

  for (const { line, mutators } of disables) {
    const covered = mutants.filter(
      (m) => m.location.start.line === line + 1 && mutators.includes(m.mutatorName),
    );

    const caught = covered.filter((m) => !survived.has(m.status));

    if (covered.length === 0) {
      passed = false;
      lines.push(
        `- line ${line}: no ${mutators.join('/')} mutant on line ${line + 1}, so the comment hides nothing`,
      );
    } else if (caught.length > 0) {
      passed = false;

      for (const m of caught) {
        lines.push(
          `- line ${line}: ${m.mutatorName} \`${m.replacement ?? ''}\` is ${m.status}, not equivalent`,
        );
      }
    } else {
      lines.push(`- line ${line}: all ${covered.length} ${mutators.join('/')} mutant(s) survive`);
    }
  }

  return { passed, lines };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);

  if (command === 'find' && args.length === 3) {
    const [app, file, base] = args;

    const diff = execFileSync(
      'git',
      ['diff', '-U0', '--no-renames', base, 'HEAD', '--', `./${file}`],
      {
        cwd: app,
        encoding: 'utf8',
      },
    );

    console.log(JSON.stringify(parse(diff)));
  } else if (command === 'neutralize' && args.length >= 3) {
    const [app, file, ...lines] = args;
    const path = join(app, file);

    writeFileSync(path, neutralize(readFileSync(path, 'utf8'), lines.map(Number)));
  } else if (command === 'check' && args.length === 3) {
    const [reportPath, file, disables] = args;

    const { passed, lines } = check(
      JSON.parse(readFileSync(reportPath, 'utf8')),
      file,
      JSON.parse(disables),
    );

    console.log(lines.join('\n'));
    console.log(passed ? 'Every disabled mutant survives.' : 'Not every disabled mutant survives.');

    if (!passed) process.exitCode = 1;
  } else {
    console.error(
      'usage: disables.mjs find <app> <file> <base> | neutralize <app> <file> <line>... | check <report> <file> <json>',
    );
    process.exitCode = 2;
  }
}
