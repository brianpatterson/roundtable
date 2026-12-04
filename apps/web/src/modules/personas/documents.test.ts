import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDocumentNames } from './documents';

// The names as a component reads them, through the hook and the English catalog (test-setup.ts).
const names = () => renderHook(() => useDocumentNames()).result.current;

describe('useDocumentNames', () => {
  it('names each kind of Document', () => {
    expect(names().kind('resume')).toBe('Resume');
    expect(names().kind('cover-letter')).toBe('Cover letter');
  });

  it('names each kind of Document as the middle of a sentence does', () => {
    expect(names().kindInSentence('resume')).toBe('resume');
    expect(names().kindInSentence('cover-letter')).toBe('cover letter');
  });

  it('names a Version by its kind and number', () => {
    expect(names().version({ kind: 'resume', number: 3, label: null })).toBe('Resume v3');
    expect(names().version({ kind: 'cover-letter', number: 1, label: null })).toBe(
      'Cover letter v1',
    );
  });

  it('puts a Version’s label after a dash', () => {
    expect(names().version({ kind: 'resume', number: 3, label: 'Final' })).toBe(
      'Resume v3 – Final',
    );
    expect(names().version({ kind: 'cover-letter', number: 1, label: 'Final' })).toBe(
      'Cover letter v1 – Final',
    );
  });

  it('titles a Version with its name, then its Persona after a dot', () => {
    const persona = { name: 'Backend focus' };

    expect(names().versionTitle({ kind: 'resume', number: 3, label: null }, persona)).toBe(
      'Resume v3 · Backend focus',
    );
    expect(names().versionTitle({ kind: 'cover-letter', number: 2, label: null }, persona)).toBe(
      'Cover letter v2 · Backend focus',
    );
    expect(names().versionTitle({ kind: 'resume', number: 3, label: 'Final' }, persona)).toBe(
      'Resume v3 – Final · Backend focus',
    );
  });

  it('titles a Comparison of two Versions with the Document, then each Version’s number', () => {
    expect(names().versionsComparisonTitle({ kind: 'resume', number: 2 }, { number: 3 })).toBe(
      'Resume v2 → v3',
    );
    expect(
      names().versionsComparisonTitle({ kind: 'cover-letter', number: 1 }, { number: 4 }),
    ).toBe('Cover letter v1 → v4');
  });

  it('titles a Comparison with the draft with the Document, the Version’s number and the draft', () => {
    expect(names().draftComparisonTitle({ kind: 'resume', number: 3 })).toBe('Resume v3 → draft');
    expect(names().draftComparisonTitle({ kind: 'cover-letter', number: 3 })).toBe(
      'Cover letter v3 → draft',
    );
  });

  it('names a Fork by its Document and the Version it was tailored from', () => {
    expect(names().fork({ kind: 'resume', versionNumber: 3 })).toBe('Resume, tailored from v3');
    expect(names().fork({ kind: 'cover-letter', versionNumber: 1 })).toBe(
      'Cover letter, tailored from v1',
    );
  });

  it('titles a Fork’s Comparison with the Version, then the Fork', () => {
    expect(names().forkComparisonTitle({ kind: 'resume', versionNumber: 3 })).toBe(
      'Resume v3 → tailored',
    );
    expect(names().forkComparisonTitle({ kind: 'cover-letter', versionNumber: 2 })).toBe(
      'Cover letter v2 → tailored',
    );
  });
});
