import { describe, expect, it } from 'vitest';
import { paginate, type Block } from './paginate';

const text = (height: number): Block => ({ height });
const heading = (height: number): Block => ({ height, heading: true });

const list = (items: number[], extra = 0): Block => ({
  height: items.reduce((total, item) => total + item, extra),
  items,
});

/** Each sheet's parts, written short: `2` for a whole block, `'3:0-2'` for items 0 and 1 of 3. */
const layout = (blocks: Block[], contentHeight: number) =>
  paginate(blocks, contentHeight).map((sheet) =>
    sheet.parts.map(({ block, items }) => (items ? `${block}:${items.start}-${items.end}` : block)),
  );

describe('paginate', () => {
  it('gives no blocks one empty sheet of the content height', () => {
    expect(paginate([], 100)).toEqual([{ parts: [], height: 100 }]);
  });

  it('fills a sheet in order and starts the next when a block doesn’t fit', () => {
    expect(layout([text(40), text(40), text(20), text(1)], 100)).toEqual([[0, 1, 2], [3]]);
    expect(layout([text(40), text(40), text(30)], 100)).toEqual([[0, 1], [2]]);
  });

  it('gives every sheet the content height', () => {
    expect(paginate([text(40), text(80)], 100).map((sheet) => sheet.height)).toEqual([100, 100]);
  });

  it('never splits a paragraph or a table: one that doesn’t fit moves whole', () => {
    expect(layout([text(70), text(50)], 100)).toEqual([[0], [1]]);
  });

  it('splits a list between its items', () => {
    expect(layout([text(60), list([20, 20, 20, 20])], 100)).toEqual([[0, '1:0-2'], ['1:2-4']]);
  });

  it('never splits a list item: one that doesn’t fit moves whole', () => {
    expect(layout([text(70), list([20, 40])], 100)).toEqual([[0, '1:0-1'], ['1:1-2']]);
  });

  it('keeps a list that fits whole, without naming its items', () => {
    expect(layout([text(20), list([20, 20], 10)], 100)).toEqual([[0, 1]]);
  });

  it('puts the list’s height beyond its items with its last part', () => {
    // The items fit (60 + 40 = 100), but the list's bottom margin goes with the last.
    expect(layout([text(60), list([20, 20], 5)], 100)).toEqual([[0, '1:0-1'], ['1:1-2']]);
  });

  it('moves a list that can’t start here to the next sheet whole', () => {
    expect(layout([text(90), list([20, 20])], 100)).toEqual([[0], [1]]);
  });

  it('moves a heading that would end a sheet to the next, with the block after it', () => {
    expect(layout([text(70), heading(20), text(30)], 100)).toEqual([[0], [1, 2]]);
  });

  it('moves a run of headings together', () => {
    expect(layout([text(50), heading(20), heading(20), text(30)], 100)).toEqual([[0], [1, 2, 3]]);
  });

  it('keeps a heading with a list’s first item only', () => {
    expect(layout([text(50), heading(20), list([20, 20, 20])], 100)).toEqual([
      [0, 1, '2:0-1'],
      ['2:1-3'],
    ]);
    expect(layout([text(70), heading(20), list([20, 20, 20])], 100)).toEqual([[0], [1, 2]]);
  });

  it('leaves a heading where it is when it and the next block wouldn’t fit an empty sheet', () => {
    expect(layout([text(50), heading(20), text(90)], 100)).toEqual([[0, 1], [2]]);
  });

  it('leaves a heading that ends the Document where it fits', () => {
    expect(layout([text(70), heading(20)], 100)).toEqual([[0, 1]]);
  });

  it('gives a block taller than a sheet a sheet of its own, made as tall as the block', () => {
    const sheets = paginate([text(30), text(250), text(30)], 100);

    expect(sheets.map((sheet) => sheet.parts.map((part) => part.block))).toEqual([[0], [1], [2]]);
    expect(sheets.map((sheet) => sheet.height)).toEqual([100, 250, 100]);
  });

  it('gives a list item taller than a sheet a sheet of its own', () => {
    const sheets = paginate([list([20, 150, 20])], 100);

    expect(sheets.map((sheet) => sheet.parts)).toEqual([
      [{ block: 0, items: { start: 0, end: 1 } }],
      [{ block: 0, items: { start: 1, end: 2 } }],
      [{ block: 0, items: { start: 2, end: 3 } }],
    ]);
    expect(sheets.map((sheet) => sheet.height)).toEqual([100, 150, 100]);
  });

  it('fills a sheet exactly to its content height', () => {
    expect(layout([text(50), text(50), text(1)], 100)).toEqual([[0, 1], [2]]);
  });
});
