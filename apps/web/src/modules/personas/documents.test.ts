import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import {
  documentKindName,
  documentKindNameInSentence,
  draftComparisonTitle,
  versionName,
  versionsComparisonTitle,
  versionTitle,
} from './documents';

// The English catalog, as a component reads it (test-setup.ts sets i18next up).
const t = i18next.getFixedT(null, 'personas');

describe('documentKindName', () => {
  it('names each kind of Document', () => {
    expect(documentKindName('resume', t)).toBe('Resume');
    expect(documentKindName('cover-letter', t)).toBe('Cover letter');
  });
});

describe('documentKindNameInSentence', () => {
  it('names each kind of Document as the middle of a sentence does', () => {
    expect(documentKindNameInSentence('resume', t)).toBe('resume');
    expect(documentKindNameInSentence('cover-letter', t)).toBe('cover letter');
  });
});

describe('versionName', () => {
  it('names a Version by its kind and number', () => {
    expect(versionName({ kind: 'resume', number: 3, label: null }, t)).toBe('Resume v3');
    expect(versionName({ kind: 'cover-letter', number: 1, label: null }, t)).toBe(
      'Cover letter v1',
    );
  });

  it('puts its label after a dash', () => {
    expect(versionName({ kind: 'resume', number: 3, label: 'Final' }, t)).toBe('Resume v3 – Final');
    expect(versionName({ kind: 'cover-letter', number: 1, label: 'Final' }, t)).toBe(
      'Cover letter v1 – Final',
    );
  });
});

describe('versionTitle', () => {
  it('names a Version, then its Persona after a dot', () => {
    expect(
      versionTitle({ kind: 'resume', number: 3, label: null }, { name: 'Backend focus' }, t),
    ).toBe('Resume v3 · Backend focus');
    expect(
      versionTitle({ kind: 'cover-letter', number: 2, label: null }, { name: 'Backend focus' }, t),
    ).toBe('Cover letter v2 · Backend focus');
  });

  it('keeps the label in the Version’s name', () => {
    expect(
      versionTitle({ kind: 'resume', number: 3, label: 'Final' }, { name: 'Backend focus' }, t),
    ).toBe('Resume v3 – Final · Backend focus');
  });
});

describe('comparison titles', () => {
  it('name the Document, then each Version’s number', () => {
    expect(versionsComparisonTitle({ kind: 'resume', number: 2 }, { number: 3 }, t)).toBe(
      'Resume v2 → v3',
    );
    expect(versionsComparisonTitle({ kind: 'cover-letter', number: 1 }, { number: 4 }, t)).toBe(
      'Cover letter v1 → v4',
    );
  });

  it('name the Document, then the Version’s number and the draft', () => {
    expect(draftComparisonTitle({ kind: 'resume', number: 3 }, t)).toBe('Resume v3 → draft');
    expect(draftComparisonTitle({ kind: 'cover-letter', number: 3 }, t)).toBe(
      'Cover letter v3 → draft',
    );
  });
});
