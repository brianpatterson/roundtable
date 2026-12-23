// The paged preview's splitter (ADR-0126): which of a Document's top-level blocks go on which
// sheet, from their measured heights alone. Pure, so its rules are tested on numbers.

/** One top-level block of the Document, as measured at the sheet's content width. */
export interface Block {
  /**
   * The space it takes: from its top to the next block's (so margins count), or the last block's
   * own height plus its bottom margin.
   */
  readonly height: number;
  /** A heading (`h1`…`h6`): kept with the block after it. */
  readonly heading?: boolean;
  /**
   * A list's items' heights, each from its top to the next item's: a list may split between them.
   * The list's height beyond its items goes with its last part.
   */
  readonly items?: readonly number[];
}

/** A block, or the items `start` up to (not including) `end` of a list split across sheets. */
export interface Part {
  readonly block: number;
  readonly items?: { readonly start: number; readonly end: number };
}

export interface Sheet {
  readonly parts: readonly Part[];
  /** Its content's height: the sheet's own, or a taller block's that has the sheet to itself. */
  readonly height: number;
}

/** The smallest piece of `block` that can start a sheet: a list's first item, or all of it. */
const firstPiece = (block: Block) =>
  block.items && block.items.length > 1 ? (block.items[0] ?? 0) : block.height;

const sum = (heights: readonly number[]) => heights.reduce((total, height) => total + height, 0);

/**
 * Splits `blocks` into sheets of `contentHeight`. A sheet fills in order, and the next starts when
 * a block doesn't fit. A list splits between its items; a table, a paragraph or a list item never
 * splits. A heading (or a run of them) that would end a sheet moves to the next with the block
 * after it, unless they wouldn't fit an empty sheet either. A block taller than a sheet gets one of
 * its own, as tall as the block. No blocks is one empty sheet.
 */
export function paginate(blocks: readonly Block[], contentHeight: number): Sheet[] {
  const sheets: Sheet[] = [];
  let parts: Part[] = [];
  let used = 0;

  const startSheet = () => {
    sheets.push({ parts, height: Math.max(contentHeight, used) });
    parts = [];
    used = 0;
  };

  /** Starts a new sheet first unless `height` fits on this one, or this one is empty. */
  const makeRoom = (height: number) => {
    if (parts.length > 0 && used + height > contentHeight) startSheet();
  };

  const place = (block: Block, index: number) => {
    const items = block.items;

    if (!items || items.length < 2) {
      makeRoom(block.height);
      parts.push({ block: index });
      used += block.height;

      return;
    }

    const rest = block.height - sum(items);
    let start = 0;

    items.forEach((itemHeight, item) => {
      const height = item === items.length - 1 ? itemHeight + rest : itemHeight;

      // The sheet holds something already: earlier blocks, or this list's earlier items.
      if ((parts.length > 0 || item > start) && used + height > contentHeight) {
        if (item > start) parts.push({ block: index, items: { start, end: item } });

        startSheet();
        start = item;
      }

      used += height;
    });

    parts.push(
      start === 0 ? { block: index } : { block: index, items: { start, end: items.length } },
    );
  };

  let index = 0;

  while (index < blocks.length) {
    // A run of headings, and the block after it.
    let end = index;

    while (blocks[end]?.heading) end += 1;

    if (end > index) {
      const next = blocks[end];
      const kept = sum(blocks.slice(index, end).map((block) => block.height));
      const together = kept + (next ? firstPiece(next) : 0);

      if (next && together <= contentHeight) makeRoom(together);
    }

    const last = Math.max(end, index + 1);

    for (; index < last && index < blocks.length; index += 1) {
      const block = blocks[index];

      if (block) place(block, index);
    }
  }

  if (parts.length > 0 || sheets.length === 0) startSheet();

  return sheets;
}
