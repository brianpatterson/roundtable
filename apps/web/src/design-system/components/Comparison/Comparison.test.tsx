import { getDefaultNormalizer, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Comparison } from './Comparison';

// Text as written: its spaces are part of what's compared.
const asWritten = { normalizer: getDefaultNormalizer({ trim: false, collapseWhitespace: false }) };

// The words it shows by itself come from its caller's catalog (ADR-0102).
const labels = { removed: 'Removed:', added: 'Added:', noDifferences: 'No differences' };

const renderComparison = (before: string, after: string) =>
  render(
    <Comparison
      before={{ label: 'Resume v1', text: before }}
      after={{ label: 'Resume v2', text: after }}
      labels={labels}
    />,
  );

const texts = (container: HTMLElement, selector: string) =>
  Array.from(container.querySelectorAll(selector), (element) => element.textContent);

// Every row is a line of `before` then the line of `after` beside it (empty if it has none).
const rowsOf = (container: HTMLElement) =>
  Array.from(container.querySelectorAll(':scope > div > div'), (row) =>
    Array.from(row.children, (cell) => cell.textContent),
  );

describe('Comparison', () => {
  it('says “No differences”, and nothing else, for equal texts', () => {
    const { container } = renderComparison('# Ada\n\nAnalyst.', '# Ada\n\nAnalyst.');

    expect(container.textContent).toBe('No differences');
  });

  it('counts a missing newline at the end as no difference', () => {
    const { container } = renderComparison('Ada\n', 'Ada');

    expect(container.textContent).toBe('No differences');
  });

  it('says “No differences” for two empty texts', () => {
    const { container } = renderComparison('', '');

    expect(container.textContent).toBe('No differences');
  });

  it('shows both labels above the texts', () => {
    renderComparison('Ada', 'Grace');

    expect(screen.getByText('Resume v1')).toBeDefined();
    expect(screen.getByText('Resume v2')).toBeDefined();
  });

  it('marks the words that changed in a changed line, removed in a del and added in an ins', () => {
    const { container } = renderComparison(
      'Analyst at Babbage & Co\nSame line',
      'Engineer at Babbage & Co\nSame line',
    );

    expect(texts(container, 'del')).toEqual(['Analyst']);
    expect(texts(container, 'ins')).toEqual(['Engineer']);
    // The rest of the changed line isn't marked, and neither is the unchanged line.
    expect(screen.getAllByText(' at Babbage & Co', asWritten)).toHaveLength(2);
    expect(screen.getAllByText('Same line')).toHaveLength(2);
  });

  it('announces each change in words, so color isn’t the only cue', () => {
    const { container } = renderComparison('Analyst', 'Engineer');

    expect(container.textContent).toContain('Removed: Analyst');
    expect(container.textContent).toContain('Added: Engineer');
  });

  it('has no words of its own: they come from labels', () => {
    const own = { removed: 'Gone:', added: 'New:', noDifferences: 'Same' };

    const { container, rerender } = render(
      <Comparison
        before={{ label: 'Resume v1', text: 'Analyst' }}
        after={{ label: 'Resume v2', text: 'Engineer' }}
        labels={own}
      />,
    );

    expect(rowsOf(container)).toEqual([['Gone: Analyst', 'New: Engineer']]);

    rerender(
      <Comparison
        before={{ label: 'Resume v1', text: 'Ada' }}
        after={{ label: 'Resume v2', text: 'Ada' }}
        labels={own}
      />,
    );

    expect(container.textContent).toBe('Same');
  });

  it('puts each line of before beside the line of after it lines up with, before first', () => {
    const { container } = renderComparison('One\nTwo\nThree', 'One\nThree\nFour');

    expect(rowsOf(container)).toEqual([
      ['One', 'One'],
      ['Removed: Two', ''],
      ['Three', 'Three'],
      ['', 'Added: Four'],
    ]);
  });

  it('pairs a run of removed lines with the added lines that replace them, leaving the rest alone', () => {
    const { container } = renderComparison('A one\nB two\nC three', 'A uno\nB dos');

    expect(texts(container, 'del')).toEqual(['one', 'two', 'C three']);
    expect(texts(container, 'ins')).toEqual(['uno', 'dos']);
  });

  it('shows a changed line with only its own words on each side', () => {
    const { container } = renderComparison('Analyst at Babbage', 'Engineer at Babbage');

    expect(rowsOf(container)).toEqual([
      ['Removed: Analyst at Babbage', 'Added: Engineer at Babbage'],
    ]);
  });

  it('shows the added lines left over after a pair on their own, beside an empty cell', () => {
    const { container } = renderComparison('One', 'Uno\nDos\nTres');

    expect(rowsOf(container)).toEqual([
      ['Removed: One', 'Added: Uno'],
      ['', 'Added: Dos'],
      ['', 'Added: Tres'],
    ]);
  });

  it('compares the new texts when they change', () => {
    const { container, rerender } = renderComparison('Ada', 'Ada');

    rerender(
      <Comparison
        before={{ label: 'Resume v1', text: 'Ada' }}
        after={{ label: 'Resume v2', text: 'Grace' }}
        labels={labels}
      />,
    );

    expect(rowsOf(container)).toEqual([['Removed: Ada', 'Added: Grace']]);
  });

  it('shows every line as added when before is empty', () => {
    const { container } = renderComparison('', 'Ada\n\nAnalyst');

    expect(texts(container, 'ins')).toEqual(['Ada', '', 'Analyst']);
    expect(container.querySelectorAll('del')).toHaveLength(0);
  });

  it('shows every line as removed when after is empty', () => {
    const { container } = renderComparison('Ada\nAnalyst', '');

    expect(texts(container, 'del')).toEqual(['Ada', 'Analyst']);
    expect(container.querySelectorAll('ins')).toHaveLength(0);
  });

  it('shows the Markdown as written, and HTML in it as text', () => {
    const { container } = renderComparison('# Ada', '# Ada\n<b>bold</b> **strong**');

    expect(screen.getAllByText('# Ada')).toHaveLength(2);
    expect(screen.getByText('<b>bold</b> **strong**')).toBeDefined();
    expect(container.querySelector('b, strong, h1')).toBeNull();
  });

  it('keeps a line’s spaces as written', () => {
    const { container } = renderComparison('a  b', 'a  c');

    expect(screen.getAllByText('a  ', asWritten)).toHaveLength(2);
    expect(texts(container, 'del')).toEqual(['b']);
  });
});
