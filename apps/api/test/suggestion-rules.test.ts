// A Suggestion's rules (ADR-0124), at the contract's interface: whether it fits, how it's applied
// and what Accept all takes. personas, the Fork's page and the panel all call these, so they're
// tested once here. Pure, so no database here; the contract has no test runner of its own.
import { describe, expect, it } from 'vitest';
import { Schema } from 'effect';
import {
  MAX_DOCUMENT_TEXT,
  MAX_PENDING_SUGGESTIONS,
  NewSuggestion,
  Suggestion,
  applySuggestion,
  fitsOnce,
  passagesOverlap,
  planAcceptAll,
} from '@roundtable/contract';

describe('fitsOnce', () => {
  it('is true for a passage that occurs exactly once', () => {
    expect(fitsOnce('Led a team of five.', 'team of five')).toBe(true);
    expect(fitsOnce('abc', 'abc')).toBe(true);
  });

  it('is false for a passage that doesn’t occur, or occurs twice', () => {
    expect(fitsOnce('Led a team.', 'squad')).toBe(false);
    expect(fitsOnce('Go. Go.', 'Go.')).toBe(false);
  });

  it('counts overlapping occurrences', () => {
    expect(fitsOnce('aaa', 'aa')).toBe(false);
    expect(fitsOnce('aba', 'aba')).toBe(true);
  });

  it('compares exactly, without folding whitespace or case', () => {
    expect(fitsOnce('Led a team', 'led a team')).toBe(false);
    expect(fitsOnce('Led a  team', 'Led a team')).toBe(false);
    expect(fitsOnce('Led a\nteam', 'Led a team')).toBe(false);
  });

  it('is false for an empty passage', () => {
    expect(fitsOnce('text', '')).toBe(false);
    expect(fitsOnce('', '')).toBe(false);
  });
});

describe('passagesOverlap', () => {
  const text = 'Led a team of five. Shipped the engine.';

  it('is true for passages that share even one character of the text', () => {
    expect(passagesOverlap(text, 'Led a team of five.', '. Shipped')).toBe(true);
    expect(passagesOverlap(text, '. Shipped', 'Led a team of five.')).toBe(true);
    expect(passagesOverlap(text, 'Shipped', 'Shipped the engine.')).toBe(true);
    expect(passagesOverlap(text, 'team of five', 'a team')).toBe(true);
    expect(passagesOverlap(text, 'Shipped', 'Shipped')).toBe(true);
  });

  it('is false for passages apart, or that only touch', () => {
    expect(passagesOverlap(text, 'Led', 'engine')).toBe(false);
    expect(passagesOverlap(text, 'Led a team of five.', ' Shipped')).toBe(false);
    expect(passagesOverlap(text, ' Shipped', 'Led a team of five.')).toBe(false);
  });

  it('is false when either passage isn’t in the text', () => {
    expect(passagesOverlap(text, 'Led', 'Missing')).toBe(false);
    expect(passagesOverlap(text, 'Missing', 'Led')).toBe(false);
    expect(passagesOverlap(text, '', 'Led')).toBe(false);
    expect(passagesOverlap(text, 'Led', '')).toBe(false);
  });
});

describe('applySuggestion', () => {
  it('replaces the passage where it is', () => {
    expect(applySuggestion('Led a team of five.', 'five', 'eight')).toBe('Led a team of eight.');
  });

  it('keeps `$&` and `$$` in a replacement exactly as written', () => {
    expect(applySuggestion('Cost: X.', 'X', '$& and $$ and $1')).toBe('Cost: $& and $$ and $1.');
  });

  it('deletes the passage for an empty replacement', () => {
    expect(applySuggestion('Led a big team.', ' big', '')).toBe('Led a team.');
  });

  it('replaces at the very start and end', () => {
    expect(applySuggestion('abc', 'a', 'X')).toBe('Xbc');
    expect(applySuggestion('abc', 'c', 'X')).toBe('abX');
  });
});

const suggestion = (id: string, passage: string, replacement: string, newClaim = false) => ({
  id,
  passage,
  replacement,
  newClaim,
});

describe('planAcceptAll', () => {
  it('accepts every Suggestion that fits, in order, against the text the earlier ones left', () => {
    const plan = planAcceptAll(
      'Led a team. Shipped a product.',
      [suggestion('a', 'Led a team', 'Led a team of five'), suggestion('b', 'Shipped', 'Launched')],
      false,
    );

    expect(plan).toEqual({
      text: 'Led a team of five. Launched a product.',
      accepted: ['a', 'b'],
      skipped: [],
    });
  });

  it('skips one the earlier one left no longer fitting', () => {
    const plan = planAcceptAll(
      'Led a team.',
      [
        suggestion('first', 'Led a team', 'Managed people'),
        suggestion('second', 'a team', 'a squad'),
      ],
      false,
    );

    expect(plan).toEqual({ text: 'Managed people.', accepted: ['first'], skipped: ['second'] });
  });

  it('skips one whose passage doesn’t fit to begin with', () => {
    const plan = planAcceptAll(
      'Go. Go. Stop.',
      [suggestion('twice', 'Go.', 'Run.'), suggestion('missing', 'Wait', 'Pause')],
      false,
    );

    expect(plan).toEqual({ text: 'Go. Go. Stop.', accepted: [], skipped: ['twice', 'missing'] });
  });

  it('checks each against the text the earlier ones left, not the text it started with', () => {
    const plan = planAcceptAll(
      'one two',
      [suggestion('a', 'two', 'three'), suggestion('b', 'one', 'two'), suggestion('c', 'two', 'x')],
      false,
    );

    // After a: "one three"; after b: "two three"; c's "two" then fits once.
    expect(plan).toEqual({ text: 'x three', accepted: ['a', 'b', 'c'], skipped: [] });
  });

  it('skips new claims unless they’re included', () => {
    const suggestions = [
      suggestion('claim', 'team', 'team of fifty', true),
      suggestion('plain', 'Led', 'Ran'),
    ];

    expect(planAcceptAll('Led a team.', suggestions, false)).toEqual({
      text: 'Ran a team.',
      accepted: ['plain'],
      skipped: ['claim'],
    });
    expect(planAcceptAll('Led a team.', suggestions, true)).toEqual({
      text: 'Ran a team of fifty.',
      accepted: ['claim', 'plain'],
      skipped: [],
    });
  });

  it(`skips one that would leave the text over ${MAX_DOCUMENT_TEXT} characters, and takes one that leaves it at exactly that`, () => {
    const text = 'x'.repeat(MAX_DOCUMENT_TEXT - 2) + 'ab';

    const plan = planAcceptAll(
      text,
      [suggestion('long', 'ab', 'abc'), suggestion('exact', 'ab', 'cd')],
      false,
    );

    expect(plan.accepted).toEqual(['exact']);
    expect(plan.skipped).toEqual(['long']);
    expect(plan.text).toHaveLength(MAX_DOCUMENT_TEXT);
  });

  it('answers the text unchanged for no Suggestions', () => {
    expect(planAcceptAll('Same', [], true)).toEqual({ text: 'Same', accepted: [], skipped: [] });
  });
});

describe('NewSuggestion', () => {
  const decode = Schema.decodeUnknownSync(NewSuggestion);

  const valid = {
    passage: 'Led a team',
    replacement: 'Led a team of five',
    reason: 'Size',
    newClaim: false,
  };

  it('takes exactly passage, replacement, reason, an optional jobQuote and newClaim, untrimmed', () => {
    expect(decode({ ...valid, passage: ' Led ', jobQuote: ' leadership ' })).toEqual({
      ...valid,
      passage: ' Led ',
      jobQuote: ' leadership ',
    });
    expect(decode(valid)).toEqual(valid);
  });

  it('takes an empty replacement, and every text at its limit', () => {
    expect(() =>
      decode({
        passage: 'p'.repeat(2_000),
        replacement: '',
        reason: 'r'.repeat(500),
        jobQuote: 'q'.repeat(500),
        newClaim: true,
      }),
    ).not.toThrow();
  });

  it.each([
    ['an empty passage', { passage: '' }],
    ['a passage over 2,000 characters', { passage: 'p'.repeat(2_001) }],
    ['a replacement over 2,000 characters', { replacement: 'r'.repeat(2_001) }],
    ['an empty reason', { reason: '' }],
    ['a blank reason', { reason: '  \n ' }],
    ['a reason over 500 characters', { reason: 'r'.repeat(501) }],
    ['an empty jobQuote', { jobQuote: '' }],
    ['a jobQuote over 500 characters', { jobQuote: 'q'.repeat(501) }],
    ['a NUL in the passage', { passage: 'a\u0000b' }],
    ['a NUL in the replacement', { replacement: 'a\u0000b' }],
    ['a NUL in the reason', { reason: 'a\u0000b' }],
    ['a NUL in the jobQuote', { jobQuote: 'a\u0000b' }],
    ['a missing newClaim', { newClaim: undefined }],
    ['a malformed replaces', { replaces: 'not-a-uuid' }],
    ['a null replaces', { replaces: null }],
  ])('refuses %s', (_, change) => {
    expect(() => decode({ ...valid, ...change })).toThrow();
  });

  it('takes an optional replaces, a UUID in either case', () => {
    const id = '0b6c3c8e-6a1f-4f0e-9a43-2a4b1d1e8c10';

    expect(decode({ ...valid, replaces: id })).toEqual({ ...valid, replaces: id });
    expect(decode({ ...valid, replaces: id.toUpperCase() })).toEqual({
      ...valid,
      replaces: id.toUpperCase(),
    });
  });
});

describe('Suggestion', () => {
  const stored = {
    id: 'id',
    passage: 'p',
    replacement: '',
    reason: 'r',
    jobQuote: null,
    newClaim: false,
    createdAt: '2026-12-13T00:00:00.000Z',
  };

  it('is NewSuggestion’s fields with an id, a null jobQuote for none, what it replaced and a createdAt', () => {
    const decoded = Schema.decodeSync(Suggestion)({
      ...stored,
      replaced: { id: 'old', passage: 'q', replacement: 'r' },
      jobQuoteChecked: false,
    });

    expect(decoded).toEqual({
      id: 'id',
      passage: 'p',
      replacement: '',
      reason: 'r',
      jobQuote: null,
      newClaim: false,
      replaced: { id: 'old', passage: 'q', replacement: 'r' },
      jobQuoteChecked: false,
      createdAt: new Date('2026-12-13T00:00:00.000Z'),
    });
  });

  it('has no replaces, and reads replaced as null and jobQuoteChecked as true when an older server leaves them out', () => {
    const decoded = Schema.decodeUnknownSync(Suggestion)({ ...stored, replaces: 'x' });

    expect(decoded).toEqual({
      ...stored,
      replaced: null,
      jobQuoteChecked: true,
      createdAt: new Date(stored.createdAt),
    });
    expect(decoded).not.toHaveProperty('replaces');
  });
});

describe('MAX_PENDING_SUGGESTIONS', () => {
  it('is 10 for a resume and 5 for a cover letter', () => {
    expect(MAX_PENDING_SUGGESTIONS).toEqual({ resume: 10, 'cover-letter': 5 });
  });
});
