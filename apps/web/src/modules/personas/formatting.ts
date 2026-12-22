import { Schema } from 'effect';

// The formatting bar's actions (ADR-0126): each a pure function of the text and its selection,
// answering the range to replace and the selection after. `DraftEditor` applies them through
// `insertText`, so the browser's undo takes them back. No action toggles off.

export type FormatAction =
  | 'name'
  | 'section'
  | 'subsection'
  | 'bold'
  | 'italic'
  | 'bulletedList'
  | 'numberedList'
  | 'divider';

/** Replace `start`…`end` with `insert`, then select `selectStart`…`selectEnd`. */
export interface FormatEdit {
  readonly start: number;
  readonly end: number;
  readonly insert: string;
  readonly selectStart: number;
  readonly selectEnd: number;
}

const HEADING_MARK = /^ {0,3}#{1,6}(?:[ \t]+|$)/;
const LIST_MARK = /^ {0,3}(?:[-*]|\d+\.)[ \t]+/;

const isBlank = (line: string) => line.trim() === '';

/** A line rewritten: its new marker, then the rest of it. */
interface Rewritten {
  readonly marker: string;
  readonly content: string;
}

/**
 * The lines the selection touches, each non-blank one rewritten by `rewrite` (given its count among
 * them). A selection ending at column 0 doesn't touch that line. A caret on a blank line rewrites
 * it too, so a heading or a list can be started on an empty line. A selection ends covering the
 * lines; a caret keeps its place in the line's text, after the new marker at the least.
 */
function rewriteLines(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  rewrite: (line: string, index: number) => Rewritten,
): FormatEdit {
  const lastTouched =
    selectionEnd > selectionStart && text[selectionEnd - 1] === '\n'
      ? selectionEnd - 1
      : selectionEnd;

  const start = text.lastIndexOf('\n', selectionStart - 1) + 1;
  const newline = text.indexOf('\n', lastTouched);
  const end = newline === -1 ? text.length : newline;
  const lines = text.slice(start, end).split('\n');

  if (selectionStart === selectionEnd) {
    const line = lines[0] ?? '';
    const { marker, content } = rewrite(isBlank(line) ? '' : line, 0);
    const insert = `${marker}${content}`;
    const caret = start + Math.max(marker.length, insert.length - (end - selectionStart));

    return { start, end, insert, selectStart: caret, selectEnd: caret };
  }

  let count = 0;

  const insert = lines
    .map((line) => {
      if (isBlank(line)) return line;

      const { marker, content } = rewrite(line, count++);

      return `${marker}${content}`;
    })
    .join('\n');

  return { start, end, insert, selectStart: start, selectEnd: start + insert.length };
}

const heading = (marks: string) => (text: string, selectionStart: number, selectionEnd: number) =>
  rewriteLines(text, selectionStart, selectionEnd, (line) => ({
    marker: `${marks} `,
    content: line.replace(HEADING_MARK, '').trimStart(),
  }));

const wrap = (marks: string) => (text: string, selectionStart: number, selectionEnd: number) => {
  const inner = text.slice(selectionStart, selectionEnd);
  const selectStart = selectionStart + marks.length;

  return {
    start: selectionStart,
    end: selectionEnd,
    insert: `${marks}${inner}${marks}`,
    selectStart,
    selectEnd: selectStart + inner.length,
  };
};

const list =
  (marker: (index: number) => string) =>
  (text: string, selectionStart: number, selectionEnd: number) =>
    rewriteLines(text, selectionStart, selectionEnd, (line, index) => ({
      marker: marker(index),
      content: line.replace(LIST_MARK, '').trimStart(),
    }));

/** The newlines missing for a blank line, given how many `side` already has next to it. */
const missing = (has: (newlines: string) => boolean) => (has('\n\n') ? 0 : has('\n') ? 1 : 2);

function divider(text: string, selectionStart: number, selectionEnd: number): FormatEdit {
  const before = text.slice(0, selectionStart);
  const after = text.slice(selectionEnd);
  const leading = before === '' ? 0 : missing((newlines) => before.endsWith(newlines));
  const trailing = missing((newlines) => after.startsWith(newlines));
  const insert = `${'\n'.repeat(leading)}---${'\n'.repeat(trailing)}`;
  // The caret goes to the start of the line after the blank one.
  const caret = selectionStart + insert.length + (2 - trailing);

  return { start: selectionStart, end: selectionEnd, insert, selectStart: caret, selectEnd: caret };
}

export const FORMAT_ACTIONS: Record<
  FormatAction,
  (text: string, selectionStart: number, selectionEnd: number) => FormatEdit
> = {
  name: heading('#'),
  section: heading('##'),
  subsection: heading('###'),
  bold: wrap('**'),
  italic: wrap('*'),
  bulletedList: list(() => '- '),
  numberedList: list((index) => `${index + 1}. `),
  divider,
};

const NavigatorWithPlatform = Schema.Struct({
  userAgentData: Schema.Struct({ platform: Schema.String }),
});

const isNavigatorWithPlatform = Schema.is(NavigatorWithPlatform);

/**
 * Whether the browser runs on macOS or iOS, whose shortcuts use ⌘: `navigator.userAgentData`'s
 * platform (not in the DOM types, so decoded), or else the older `navigator.platform`.
 */
export function isApplePlatform(
  browser: {
    readonly platform: string;
    readonly userAgentData?: { readonly platform?: string };
  } = navigator,
): boolean {
  const platform = isNavigatorWithPlatform(browser)
    ? browser.userAgentData.platform
    : browser.platform;

  return /mac|iphone|ipad|ipod|ios/i.test(platform);
}

/** A shortcut as the tooltip shows it (`⌘B`, `Ctrl+B`) and as `aria-keyshortcuts` names it. */
export function shortcut(
  key: string,
  apple: boolean,
): { readonly shown: string; readonly aria: string } {
  return apple
    ? { shown: `⌘${key}`, aria: `Meta+${key}` }
    : { shown: `Ctrl+${key}`, aria: `Control+${key}` };
}
