// Paper sizes (GLOSSARY.md, ADR-0126): the sheets a Document is previewed and exported at. The
// one home of the web's `PaperSize`: the shell's catalog, the account menu and the paged preview
// use it, and the design system never imports the contract's (identity's `preferences.ts` checks
// the two are the same set).

/** Every Paper size, in the order the account menu offers them. */
export const PAPER_SIZES = ['letter', 'a4'] as const;

export type PaperSize = (typeof PAPER_SIZES)[number];
