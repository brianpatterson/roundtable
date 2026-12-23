// Paper sizes (GLOSSARY.md, ADR-0126): the sheets a Document is previewed and exported at. The
// one home of the web's `PaperSize`: the shell's catalog, the account menu and the paged preview
// use it, and the design system never imports the contract's (identity's `preferences.ts` checks
// the two are the same set).

/** Every Paper size, in the order the account menu offers them. */
export const PAPER_SIZES = ['letter', 'a4'] as const;

export type PaperSize = (typeof PAPER_SIZES)[number];

/** A Paper size's sheet and the margin on each of its sides, in points (1/72in). */
export interface PaperDimensions {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
}

/**
 * Each Paper size's dimensions, in points: the one home of them (ADR-0126). The paged preview's
 * sheets, its `@page` rule and the Word export read them. In TypeScript, not tokens, because
 * `@page` can't read CSS variables in most browsers.
 */
export const PAPER: Readonly<Record<PaperSize, PaperDimensions>> = {
  letter: { width: 612, height: 792, margin: 54 },
  a4: { width: 595.28, height: 841.89, margin: 54 },
};

/** CSS pixels per point: a CSS inch is 96px and 72pt. */
export const PX_PER_PT = 4 / 3;
