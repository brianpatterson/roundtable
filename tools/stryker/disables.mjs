// The disable check on a Mutation pull request that adds Stryker disable comments (ADR-0084,
// ADR-0087). A comment says its mutants are equivalent: no test can tell them from the original.
// The Review workflow's `verify` job tests that claim twice, with the comments switched off. Once
// with the pull request's tests (do the mutants survive?) and once more after an adversarial agent
// has written tests to kill them. Stryker decides; the agent only tries.
//
// Which mutants a comment hides is Stryker's call, not the comment's text: a `restore` that isn't
// the leading comment of a node Stryker visits (the end of a block, say) never applies, and the
// disable runs on to the end of the file (#338). So `hidden` asks Stryker's own instrumenter.
//
//   node disables.mjs find <app dir> <file> <base rev>
//     Prints JSON: the disable comments the pull request adds to <file> (relative to the app),
//     `{disables: [{line, mutators, reason, end?}], other: [<line>…]}`. A `disable … restore` pair
//     is one entry, `end` its restore's line, and a `next-line` disable inside it another (ADR-0118).
//     `other` lists each line it adds or removes that isn't one: any is a change the check can't
//     vouch for.
//   node disables.mjs neutralize <app dir> <file> <line>...
//     Switches those comments off in place, keeping every line where it is.
//   node disables.mjs hidden <app dir> <file> <line>...
//     Prints JSON: the mutants the comments on those lines hide, by Stryker's own instrumenter, run
//     on the file as it is and with them switched off. It parses the file; it runs none of it.
//   node disables.mjs claims <disables JSON> <hidden.json>
//     Prints JSON: each comment with the mutants it hides, for the verifier's prompt.
//   node disables.mjs ranges <file> <hidden.json>
//     Prints Stryker's `--mutate` value for the check's runs: the lines of each hidden mutant.
//   node disables.mjs check <mutation.json> <file> <disables JSON> <hidden.json>
//     Passes when every hidden mutant is within its comment's lines, every comment hides at least
//     one, and all of them survive. Exits 1 if not, and on a hidden mutant that exists only with
//     the comments on, which its run can't test (#630).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The forms the check accepts, each a line of its own with named mutators: a `next-line` disable
// with a reason, a block `disable` with a reason, and the `restore` that ends it. A comment after
// code, or one without a reason, stays the Owner's, as before.
const forms = {
  'next-line': /^\s*\/\/ Stryker disable next-line ([A-Za-z]+(?:,[A-Za-z]+)*): (\S.*)$/,
  disable: /^\s*\/\/ Stryker disable ([A-Za-z]+(?:,[A-Za-z]+)*): (\S.*)$/,
  restore: /^\s*\/\/ Stryker restore ([A-Za-z]+(?:,[A-Za-z]+)*)$/,
};

// The most lines a `disable … restore` pair may hold between its comments: the smallest span is
// the point of one (ADR-0068), and a long one is the Owner's to read.
export const maxSpan = 20;

// A neutralized comment no longer matches Stryker's `Stryker disable`.
const off = 'Stryker check-disabled';

// What a surviving mutant looks like. Ignored, a compile or runtime error, or a timeout isn't
// evidence of equivalence.
const survived = new Set(['Survived', 'NoCoverage']);

/**
 * Which of the check's forms a line is, if any, with its mutators and reason.
 * @param {string} text
 * @returns {{ form: 'next-line' | 'disable' | 'restore', mutators: string[], reason?: string } | undefined}
 */
export function classify(text) {
  for (const [form, re] of Object.entries(forms)) {
    const match = re.exec(text);
    const mutators = match?.[1].split(',');

    // `all`, in any case (Stryker lowercases the names), hides every mutator (ADR-0068).
    if (mutators?.some((m) => m.toLowerCase() === 'all')) return undefined;

    if (match) return { form, mutators, reason: match[2] };
  }

  return undefined;
}

const sameMutators = (a, b) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * The disable comments a unified diff (`git diff -U0`) adds, and every other line it changes but
 * an added blank one. A block `disable` counts only when the next change the diff makes, past any
 * `next-line` disables, is its `restore`, naming the same mutators, at most `maxSpan` lines on;
 * any other block comment is `other`. A `next-line` disable inside a pair is an entry of its own
 * (ADR-0118): Stryker stacks it on the block's rule, for its one line.
 * @param {string} diff
 * @returns {{ disables: { line: number, mutators: string[], reason: string, end?: number }[], other: number[] }}
 */
export function parse(diff) {
  // Every change, in the diff's order: a removed line sits where the next added one would.
  const changes = [];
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
      // An added blank line changes no mutant, wherever it is: around a `restore` moved out of a
      // block, say (#338).
      if (text.slice(1).trim() !== '') changes.push({ line, ...classify(text.slice(1)) });
      line += 1;
    } else if (text.startsWith('-')) {
      changes.push({ line });
    }
  }

  const disables = [];
  const other = [];

  const nextLine = (change) => ({
    line: change.line,
    mutators: change.mutators,
    reason: change.reason,
  });

  for (let i = 0; i < changes.length; i += 1) {
    const change = changes[i];

    if (change.form === 'next-line') {
      disables.push(nextLine(change));
      continue;
    }

    // A pair's `restore` is the next change that isn't a `next-line` disable nested in it.
    let r = i + 1;

    while (change.form === 'disable' && changes[r]?.form === 'next-line') r += 1;

    const restore = changes[r];

    if (
      change.form === 'disable' &&
      restore?.form === 'restore' &&
      sameMutators(change.mutators, restore.mutators) &&
      restore.line - change.line - 1 >= 1 &&
      restore.line - change.line - 1 <= maxSpan
    ) {
      disables.push({
        line: change.line,
        mutators: change.mutators,
        reason: change.reason,
        end: restore.line,
      });

      // The nested `next-line` disables, then on past the `restore`.
      for (const nested of changes.slice(i + 1, r)) disables.push(nextLine(nested));
      i = r;
    } else {
      // An unpaired `disable` is the Owner's; the `next-line` disables after it count on their own.
      other.push(change.line);
    }
  }

  return { disables, other };
}

/** @returns {string} The file with the disable comments on those lines switched off. */
export function neutralize(text, lines) {
  const all = text.split('\n');

  for (const line of lines) {
    const index = line - 1;
    const found = classify(all[index] ?? '');

    if (!found || found.form === 'restore') throw new Error(`line ${line} isn't a disable comment`);
    all[index] = all[index].replace('Stryker disable', off);
  }

  return all.join('\n');
}

/** Whether a mutant (in the report's 1-based lines) is within a comment's lines. */
const inLines = (disable, mutant) => {
  const start = mutant.location.start.line;

  return disable.end === undefined
    ? start === disable.line + 1
    : start > disable.line && start < disable.end;
};

/** Whether a comment names a mutant's mutator, as Stryker compares them: ignoring case. */
const names = (disable, mutant) =>
  disable.mutators.some((m) => m.toLowerCase() === mutant.mutatorName.toLowerCase());

/**
 * The comment a hidden mutant belongs to, if any: one whose lines it's within and that names its
 * mutator. A `next-line` disable nested in a pair (ADR-0118) comes before the pair, so a mutant
 * both name counts once, for the comment nearest it.
 */
const owner = (disables, mutant) => {
  const candidates = disables.filter((d) => inLines(d, mutant) && names(d, mutant));

  return candidates.find((d) => d.end === undefined) ?? candidates[0];
};

/** Whether a hidden mutant belongs to that comment. */
const within = (disables, disable, mutant) => owner(disables, mutant) === disable;

/**
 * A mutant by its mutator, replacement and location, the same with its comments on or off: a
 * mutant whose span holds a disable comment holds it in its replacement, and the check's run sees
 * it switched off (#630).
 */
const key = (m) =>
  [
    m.mutatorName,
    m.replacement?.replaceAll(off, 'Stryker disable'),
    m.location.start.line,
    m.location.start.column,
    m.location.end.line,
    m.location.end.column,
  ].join('|');

/**
 * The mutants the comments on those lines hide: those Stryker's instrumenter ignores in the file as
 * it is, but not with the comments switched off. Everything else that ignores a mutant (the file's
 * other comments) applies to both, so it cancels out. Locations as Stryker's report gives them.
 *
 * Some exist only with the comments on: CallExpression's `;` is dropped when anything else in its
 * statement is tested, but never when it's ignored, so a comment over `resolve('other')` makes one
 * the check's run never has (#630). They're still hidden, and a test might kill them, so they're
 * marked `onlyWithComments` and the check fails on them rather than leave them untested.
 * @param {{ instrument: Function }} instrumenter
 */
export async function hidden(instrumenter, name, text, lines) {
  const options = { plugins: null, excludedMutations: [], ignorers: [] };

  const mutants = async (content) =>
    (await instrumenter.instrument([{ name, content, mutate: true }], options)).mutants;

  const switchedOff = await mutants(neutralize(text, lines));
  const tested = new Set(switchedOff.filter((m) => m.status !== 'Ignored').map(key));
  const ignored = new Set(switchedOff.filter((m) => m.status === 'Ignored').map(key));

  return (await mutants(text))
    .filter((m) => m.status === 'Ignored' && !ignored.has(key(m)))
    .map((m) => ({
      mutatorName: m.mutatorName,
      replacement: m.replacement,
      onlyWithComments: !tested.has(key(m)),
      // The instrumenter counts lines and columns from 0, the report from 1.
      location: {
        start: { line: m.location.start.line + 1, column: m.location.start.column + 1 },
        end: { line: m.location.end.line + 1, column: m.location.end.column + 1 },
      },
    }));
}

/** Each comment with the mutants it hides, as the verifier reads its claims. */
export function claims(disables, hiddenMutants) {
  return disables.map((disable) => ({
    ...disable,
    mutants: hiddenMutants
      .filter((m) => within(disables, disable, m))
      .map((m) => ({
        line: m.location.start.line,
        mutator: m.mutatorName,
        replacement: m.replacement,
      })),
  }));
}

/**
 * What the check's Stryker runs mutate: the lines of each mutant the comments hide, which `check`
 * reads, rather than the whole file. Stryker keeps a mutant only when it lies wholly within a range,
 * so each range spans its mutant's lines. A file of static mutants reruns every test for each one:
 * all of an API file's took longer than the step allows (#360). None hidden, the whole file.
 * @returns {string} Stryker's `--mutate` value.
 */
export function ranges(file, hiddenMutants) {
  const spans = new Set(
    hiddenMutants.map((m) => `${file}:${m.location.start.line}-${m.location.end.line}`),
  );

  return spans.size > 0 ? [...spans].join(',') : file;
}

const describe = (d) => (d.end === undefined ? `line ${d.line}` : `lines ${d.line}-${d.end}`);

/**
 * Whether the comments hold, in a report of a run with them switched off: every mutant they hide
 * is within its comment's lines, each comment hides at least one, and every one survives.
 * @returns {{ passed: boolean, lines: string[] }}
 */
export function check(report, file, disables, hiddenMutants) {
  const mutants = new Map((report.files?.[file]?.mutants ?? []).map((m) => [key(m), m]));
  const lines = [];
  let passed = disables.length > 0;

  for (const m of hiddenMutants) {
    if (owner(disables, m) === undefined) {
      passed = false;
      lines.push(
        `- line ${m.location.start.line}: ${m.mutatorName} \`${m.replacement ?? ''}\` is hidden, outside every comment's lines (a \`restore\` Stryker doesn't apply?)`,
      );
    }
  }

  for (const disable of disables) {
    const covered = hiddenMutants.filter((m) => within(disables, disable, m));
    const names = disable.mutators.join('/');

    if (covered.length === 0) {
      passed = false;
      lines.push(`- ${describe(disable)}: no ${names} mutant is hidden by it, so it hides nothing`);
      continue;
    }

    let held = true;

    for (const m of covered) {
      // The check's run has the comments off, so it never makes this one: fail closed (#630).
      if (m.onlyWithComments) {
        held = false;
        lines.push(
          `- ${describe(disable)}: ${m.mutatorName} \`${m.replacement ?? ''}\` on line ${m.location.start.line} exists only with the comment on, so the check can't test it`,
        );
        continue;
      }

      const status = mutants.get(key(m))?.status ?? 'missing from the report';

      if (!survived.has(status)) {
        held = false;
        lines.push(
          `- ${describe(disable)}: ${m.mutatorName} \`${m.replacement ?? ''}\` on line ${m.location.start.line} is ${status}, not equivalent`,
        );
      }
    }

    if (held)
      lines.push(`- ${describe(disable)}: all ${covered.length} ${names} mutant(s) survive`);
    else passed = false;
  }

  return { passed, lines };
}

/** Stryker's instrumenter, from the app's own Stryker install (main's lockfile). */
export async function loadInstrumenter(app) {
  // pnpm puts a package's dependencies beside it: core's instrumenter is its sibling.
  const core = realpathSync(join(app, 'node_modules/@stryker-mutator/core'));
  const root = join(dirname(core), 'instrumenter');
  const { exports } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const { Instrumenter } = await import(pathToFileURL(join(root, exports['.'])).href);
  const quiet = () => undefined;

  return new Instrumenter({
    debug: quiet,
    info: quiet,
    warn: (...args) => console.error(...args),
    isDebugEnabled: () => false,
  });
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
  } else if (command === 'hidden' && args.length >= 3) {
    const [app, file, ...lines] = args;
    const path = join(app, file);

    console.log(
      JSON.stringify(
        await hidden(
          await loadInstrumenter(app),
          path,
          readFileSync(path, 'utf8'),
          lines.map(Number),
        ),
      ),
    );
  } else if (command === 'claims' && args.length === 2) {
    const [disables, hiddenPath] = args;

    console.log(
      JSON.stringify(claims(JSON.parse(disables), JSON.parse(readFileSync(hiddenPath, 'utf8')))),
    );
  } else if (command === 'ranges' && args.length === 2) {
    const [file, hiddenPath] = args;

    console.log(ranges(file, JSON.parse(readFileSync(hiddenPath, 'utf8'))));
  } else if (command === 'check' && args.length === 4) {
    const [reportPath, file, disables, hiddenPath] = args;

    const { passed, lines } = check(
      JSON.parse(readFileSync(reportPath, 'utf8')),
      file,
      JSON.parse(disables),
      JSON.parse(readFileSync(hiddenPath, 'utf8')),
    );

    console.log(lines.join('\n'));
    console.log(passed ? 'Every disabled mutant survives.' : 'Not every disabled mutant survives.');

    if (!passed) process.exitCode = 1;
  } else {
    console.error(
      'usage: disables.mjs find <app> <file> <base> | neutralize <app> <file> <line>... | hidden <app> <file> <line>... | claims <json> <hidden> | ranges <file> <hidden> | check <report> <file> <json> <hidden>',
    );
    process.exitCode = 2;
  }
}
