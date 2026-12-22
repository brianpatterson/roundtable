import { describe, expect, it } from 'vitest';
import { FORMAT_ACTIONS, isApplePlatform, shortcut, type FormatAction } from './formatting';

/**
 * Applies `action` to `marked`, where `[` and `]` mark the selection (or `|` a caret), and answers
 * the text after with the selection after marked the same way.
 */
function apply(action: FormatAction, marked: string): string {
  const caret = marked.indexOf('|');
  const start = caret === -1 ? marked.indexOf('[') : caret;
  const end = caret === -1 ? marked.indexOf(']') - 1 : caret;

  const text =
    caret === -1
      ? `${marked.slice(0, start)}${marked.slice(start + 1, end + 1)}${marked.slice(end + 2)}`
      : `${marked.slice(0, caret)}${marked.slice(caret + 1)}`;

  const edit = FORMAT_ACTIONS[action](text, start, end);
  const after = `${text.slice(0, edit.start)}${edit.insert}${text.slice(edit.end)}`;

  return edit.selectStart === edit.selectEnd
    ? `${after.slice(0, edit.selectStart)}|${after.slice(edit.selectStart)}`
    : `${after.slice(0, edit.selectStart)}[${after.slice(edit.selectStart, edit.selectEnd)}]${after.slice(edit.selectEnd)}`;
}

describe('headings', () => {
  it('marks the caret’s line, keeping the caret in its text', () => {
    expect(apply('name', 'Ada Love|lace')).toBe('# Ada Love|lace');
    expect(apply('section', 'Intro\nExperi|ence\nMore')).toBe('Intro\n## Experi|ence\nMore');
    expect(apply('subsection', '|Acme')).toBe('### |Acme');
  });

  it('starts a heading on a blank line under the caret', () => {
    expect(apply('section', 'Intro\n|\nMore')).toBe('Intro\n## |\nMore');
  });

  it('replaces a heading marker the line had, leaving the same one as it is', () => {
    expect(apply('name', '## O|ld')).toBe('# O|ld');
    expect(apply('section', '## O|ld')).toBe('## O|ld');
    expect(apply('subsection', '#|# Old')).toBe('### |Old');
  });

  it('leaves `#1` alone, which isn’t a heading marker', () => {
    expect(apply('section', '#1 in |sales')).toBe('## #1 in |sales');
  });

  it('marks the line of a selection within it, selecting the line', () => {
    expect(apply('section', 'Intro\nExp[eri]ence')).toBe('Intro\n[## Experience]');
  });

  it('marks each non-blank line of a selection across lines', () => {
    expect(apply('subsection', 'A[cme\n\n# Glob]ex\nRest')).toBe('[### Acme\n\n### Globex]\nRest');
  });

  it('leaves the line a selection ends at column 0 of', () => {
    expect(apply('name', '[Acme\n]Globex')).toBe('[# Acme]\nGlobex');
  });
});

describe('bold and italic', () => {
  it('inserts the pair with the caret between', () => {
    expect(apply('bold', 'Ada |Lovelace')).toBe('Ada **|**Lovelace');
    expect(apply('italic', '|')).toBe('*|*');
  });

  it('wraps a selection within a line, keeping it selected', () => {
    expect(apply('bold', 'Ada [Lovelace]')).toBe('Ada **[Lovelace]**');
    expect(apply('italic', '[Ada] Lovelace')).toBe('*[Ada]* Lovelace');
  });

  it('wraps a selection across lines as it is', () => {
    expect(apply('bold', 'A[da\nLove]lace')).toBe('A**[da\nLove]**lace');
  });

  it('doesn’t toggle off', () => {
    expect(apply('bold', '**[Ada]**')).toBe('****[Ada]****');
  });
});

describe('lists', () => {
  it('marks the caret’s line', () => {
    expect(apply('bulletedList', 'Led a |team')).toBe('- Led a |team');
    expect(apply('numberedList', 'Led a |team')).toBe('1. Led a |team');
  });

  it('starts a list on a blank line under the caret', () => {
    expect(apply('bulletedList', 'Intro\n\n|')).toBe('Intro\n\n- |');
  });

  it('marks the line of a selection within it', () => {
    expect(apply('bulletedList', 'Led a [team]')).toBe('[- Led a team]');
  });

  it('marks each non-blank line across lines, numbering only those', () => {
    expect(apply('bulletedList', '[One\n\nTwo\nThree]')).toBe('[- One\n\n- Two\n- Three]');
    expect(apply('numberedList', 'O[ne\n\nTwo\nTh]ree')).toBe('[1. One\n\n2. Two\n3. Three]');
  });

  it('replaces a list marker the line had rather than adding a second', () => {
    expect(apply('numberedList', '[- One\n* Two\n7. Three]')).toBe('[1. One\n2. Two\n3. Three]');
    expect(apply('bulletedList', '[1. One\n2. Two]')).toBe('[- One\n- Two]');
  });

  it('keeps bold text at the start of a line', () => {
    expect(apply('bulletedList', '**Bold** |text')).toBe('- **Bold** |text');
  });
});

describe('divider', () => {
  it('puts --- on a line of its own with a blank line around it, at the caret', () => {
    expect(apply('divider', 'Intro|More')).toBe('Intro\n\n---\n\n|More');
    expect(apply('divider', 'Intro\n|\nMore')).toBe('Intro\n\n---\n\n|More');
    expect(apply('divider', 'Intro\n\n|\n\nMore')).toBe('Intro\n\n---\n\n|More');
  });

  it('adds no newline before it at the start of the text', () => {
    expect(apply('divider', '|Intro')).toBe('---\n\n|Intro');
  });

  it('replaces a selection within a line', () => {
    expect(apply('divider', 'Intro [here] more')).toBe('Intro \n\n---\n\n| more');
  });

  it('replaces a selection across lines', () => {
    expect(apply('divider', 'Intro\n\n[One\nTwo]\n\nMore')).toBe('Intro\n\n---\n\n|More');
  });
});

describe('shortcuts', () => {
  const browser = (fields: {
    readonly platform?: string;
    readonly userAgentData?: { readonly platform: string };
  }) => ({ platform: '', ...fields });

  it('uses ⌘ on macOS and iOS, read from userAgentData or else platform', () => {
    expect(isApplePlatform(browser({ userAgentData: { platform: 'macOS' } }))).toBe(true);
    expect(isApplePlatform(browser({ platform: 'MacIntel' }))).toBe(true);
    expect(isApplePlatform(browser({ platform: 'iPhone' }))).toBe(true);
    expect(isApplePlatform(browser({ userAgentData: { platform: 'Windows' } }))).toBe(false);
    expect(isApplePlatform(browser({ platform: 'Linux x86_64' }))).toBe(false);
  });

  it('prefers userAgentData to platform', () => {
    expect(
      isApplePlatform(browser({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })),
    ).toBe(false);
  });

  it('shows and names the shortcut for the platform', () => {
    expect(shortcut('B', true)).toEqual({ shown: '⌘B', aria: 'Meta+B' });
    expect(shortcut('B', false)).toEqual({ shown: 'Ctrl+B', aria: 'Control+B' });
  });
});
