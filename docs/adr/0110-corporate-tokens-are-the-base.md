# 0110. Make Corporate's tokens the base that every other Theme overrides

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

[ADR-0099](0099-theme-and-mode-are-separate-axes.md) decided that "each Theme is a set of `--ds-*`
values under `:root[data-theme='…']`". UX rework step 4 builds the Theme's plumbing with Corporate
the only Theme, and today every token is written once, on bare `:root`, with `light-dark()` for
each color. Step 5 adds Fantasy, which changes the palette, the heading font and the art, but
keeps most of the scale (spacing, shape, motion, the type sizes).

`data-theme` is set by React in a layout effect, before React's first paint. The stylesheet loads
earlier, in `<head>`, and paints the body's background from the bare `:root` tokens before React
runs, so whatever is on bare `:root` is what the first frame shows.

## Options considered

1. **Every Theme is a complete set under its own selector** (ADR-0099 as written), Corporate's
   under `:root[data-theme='corporate']`. Each Theme stands alone, but every token is written once
   per Theme, a new token must be added to each, and one forgotten in a Theme is simply unset
   there.
2. **Corporate's tokens stay on bare `:root` as the base; another Theme overrides only what
   differs** under `:root[data-theme='…']`. A token is written once and every Theme has it; a
   Theme's file is short and says what makes it different. Corporate can't be removed without
   moving the base, and an override that should have been written falls back to Corporate's
   value rather than to nothing.

## Decision

Option 2. Corporate's tokens are the base, on bare `:root`; every other Theme is a set of overrides
under `:root[data-theme='<theme>']`, each color still written once with `light-dark()`. The
`data-theme` attribute is always set (to `corporate` while it's the only Theme), but no rule
selects `[data-theme='corporate']`.

This amends ADR-0099's **Tokens** bullet; the rest of ADR-0099 stands.

## Consequences

- A new token is added once, on `:root`, and every Theme has it.
- Fantasy's file in step 5 holds only its palette, font and what else differs.
- The first frame, before React runs, is Corporate's surface. With Fantasy the default (step 5)
  that is a frame of the wrong Theme unless a pre-paint script sets `data-theme`; step 5 decides.
- A missing override shows Corporate's value: the Theme × Mode screenshots and axe runs (step 5)
  are where it's caught.
- Revisit if Themes come to share less than they differ, or if Corporate is ever dropped.
