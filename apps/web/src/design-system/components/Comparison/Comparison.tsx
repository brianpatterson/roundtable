import { diffLines, diffWordsWithSpace } from 'diff';
import { useMemo } from 'react';
import styles from './Comparison.module.css';

/*
 * The one place the app diffs two texts, and the one importer of `diff` (jsdiff). The texts are
 * compared as written, line by line, and each changed line with the one it replaced word by word.
 * Everything is set as text: the user's Markdown is shown, never rendered.
 */

export interface ComparisonSide {
  /** What this text is, shown above it ("Resume v2", "Draft"). */
  readonly label: string;
  readonly text: string;
}

export interface ComparisonProps {
  /** The older text: what was removed from it is marked. */
  readonly before: ComparisonSide;
  /** The newer text: what was added to it is marked. */
  readonly after: ComparisonSide;
}

type Change = 'same' | 'removed' | 'added';

/** A run of a line's text: `marked` when it's what changed in a changed line. */
interface Segment {
  readonly text: string;
  readonly marked: boolean;
}

interface Line {
  readonly change: Change;
  readonly segments: readonly Segment[];
}

/** One row: a line of `before` beside the line of `after` it lines up with, either may be absent. */
interface Row {
  readonly before?: Line;
  readonly after?: Line;
}

/** A change's lines, without the empty one after its last newline. */
const splitLines = (value: string) => {
  const lines = value.split('\n');

  if (lines.at(-1) === '') lines.pop();

  return lines;
};

const whole = (change: Change, text: string): Line => ({
  change,
  segments: [{ text, marked: change !== 'same' }],
});

/** A changed line beside the one that replaced it, each with its own changed words marked. */
const pair = (removed: string, added: string): Row => {
  const words = diffWordsWithSpace(removed, added);

  return {
    before: {
      change: 'removed',
      segments: words
        .filter((part) => !part.added)
        .map((part) => ({ text: part.value, marked: part.removed })),
    },
    after: {
      change: 'added',
      segments: words
        .filter((part) => !part.removed)
        .map((part) => ({ text: part.value, marked: part.added })),
    },
  };
};

/**
 * The rows of a comparison: unchanged lines side by side, and each run of removed lines paired
 * with the run of added lines that follows it, line by line; what's left over of either stands
 * alone. Empty when the texts are the same (a missing newline at the end doesn't count).
 */
function compare(before: string, after: string): readonly Row[] {
  const changes = diffLines(before, after, { ignoreNewlineAtEof: true });
  const rows: Row[] = [];

  if (changes.every((change) => !change.added && !change.removed)) return rows;

  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];

    if (!change) continue;

    if (change.added) {
      // Added without a removal before it: a pair takes its added lines below.
      for (const line of splitLines(change.value)) rows.push({ after: whole('added', line) });
    } else if (change.removed) {
      const removed = splitLines(change.value);
      const next = changes[i + 1];
      const added = next?.added ? splitLines(next.value) : [];

      if (next?.added) i++;

      for (let j = 0; j < Math.max(removed.length, added.length); j++) {
        const was = removed[j];
        const is = added[j];

        if (was !== undefined && is !== undefined) rows.push(pair(was, is));
        else if (was !== undefined) rows.push({ before: whole('removed', was) });
        else if (is !== undefined) rows.push({ after: whole('added', is) });
      }
    } else {
      for (const line of splitLines(change.value)) {
        rows.push({ before: whole('same', line), after: whole('same', line) });
      }
    }
  }

  return rows;
}

const changeClass: Record<Change, string | undefined> = {
  same: styles.same,
  removed: styles.removed,
  added: styles.added,
};

function Marked({ change, text }: { readonly change: Change; readonly text: string }) {
  if (change === 'removed') {
    return (
      <>
        <span className={styles.visuallyHidden}>Removed: </span>
        <del>{text}</del>
      </>
    );
  }

  return (
    <>
      <span className={styles.visuallyHidden}>Added: </span>
      <ins>{text}</ins>
    </>
  );
}

function Cell({ line }: { readonly line: Line | undefined }) {
  if (!line) return <div className={`${styles.cell} ${styles.empty}`} />;

  return (
    <div className={`${styles.cell} ${changeClass[line.change]}`}>
      {line.segments.map((segment, i) =>
        segment.marked ? (
          <Marked key={i} change={line.change} text={segment.text} />
        ) : (
          <span key={i}>{segment.text}</span>
        ),
      )}
    </div>
  );
}

/**
 * Two texts of one Document compared (GLOSSARY.md: Comparison): their Markdown as written, line by
 * line, with the words that changed in a changed line marked. Beside each other on a wide screen,
 * `before` on the left and `after` on the right, unchanged lines aligned; one column on a phone,
 * each changed line removed then added. Removed text is a `<del>` and added text an `<ins>`, each
 * also announced as "Removed" or "Added", so color isn't the only cue.
 */
export function Comparison({ before, after }: ComparisonProps) {
  const rows = useMemo(() => compare(before.text, after.text), [before.text, after.text]);

  if (rows.length === 0) return <p className={styles.none}>No differences</p>;

  return (
    <div className={styles.comparison}>
      <p className={`${styles.label} ${styles.beforeLabel}`}>{before.label}</p>
      <p className={styles.label}>{after.label}</p>
      {rows.map((row, i) => (
        <div key={i} className={styles.row}>
          <Cell line={row.before} />
          <Cell line={row.after} />
        </div>
      ))}
    </div>
  );
}
