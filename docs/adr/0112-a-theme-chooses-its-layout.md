# 0112. Let each Theme choose the shell's layout, over shared components and tokens

- **Status:** Proposed
- **Date:** 2026-12-05

## Context

[ADR-0099](0099-theme-and-mode-are-separate-axes.md) made a Theme a set of token values: "A Theme
may also change typography, shape, density and the art, … never a component's structure or
behavior", and "Revisit if a Theme ever needs different components or layout: that is a
different design language, not a Theme."

UX rework step 5 picked the two looks by prototype (branch `prototype/palettes`, 2026-12-04 and
05). Corporate is **Soft cards**: a tinted canvas, the page on a white rounded card, pill
navigation in the side drawer, New application in the top bar. Fantasy is **At the Table**, a
virtual tabletop:

- each page has a hand-drawn scene that fills the window and crossfades as you move between pages;
- the UI floats over the scene in translucent panels with a fine gilt edge, and the page sits in
  the largest panel;
- the page's title sits on a plaque at the top center;
- the level is a token at the top right;
- New quest sits in a round dock at the bottom.

No set of token values turns one of these into the other. The prototype also shows the cost of
trying: to restyle a day of the Agenda or a Round, every look reached into modules' private CSS
Module classes (`[class*='_day_']`), and At the Table showed the page's title twice, once on its
plaque and once as the page's own `h2`.

Some things stay as ADR-0099 and its amendment
[ADR-0110](0110-corporate-tokens-are-the-base.md) decided them: Theme and Mode are separate axes,
the Theme is kept per account and cached per browser, Fantasy is the default, and Corporate's
tokens are the base that other Themes override. Modules must still never know which Theme is on
(ADR-0023).

## Options considered

1. **Tokens only** (ADR-0099 as written). One layout for all Themes. At the Table can't be built:
   it needs a title plaque, a dock, scenes and floating panels.
2. **Each Theme restyles the modules' markup** with CSS of its own, as the prototype did. No new
   components, but every Theme couples to every module's private classes, and the next Theme
   breaks on any markup change.
3. **A component set per Theme.** Total freedom, but every component is written, tested and
   kept accessible twice, and modules have to pick a set, so they learn the Theme.
4. **A layout (Frame) per Theme, over one set of components and tokens.** The shell picks the
   Theme's Frame. Frames arrange the same parts (the brand, the navigation, the page's title, the
   identity, the main action and the page) differently. Tokens gain the roles both looks need,
   and the design system gains the few components that let modules stop drawing their own boxes.

## Decision

Option 4. **A Theme is its tokens, its Frame, its art and its catalog variant (ADR-0100).** Its
components are the same in every Theme.

- **Tokens** gain roles that every Theme fills:
  - **Surface materials:** a panel's fill, its opacity, its backdrop blur, its edge and its
    shadow. Corporate's are an opaque card with a soft shadow; Fantasy's are a frosted panel with
    a gilt hairline.
  - **A minimum surface opacity** that keeps text contrast over any art.
  - **Display and label type roles:** a heading face, and small tracked capitals for labels and
    dates.
  - **Motion:** the scene crossfade and the panels' entrance.

  Corporate's values stay the base, on bare `:root` (ADR-0110).

- **Components** stay one set (ADR-0024). The design system adds:
  - **`Surface`**: what a module puts a group of content on, a card in Corporate and a frosted
    panel in Fantasy. Modules use it, or another design-system component, instead of styling
    their own containers, borders and backgrounds.
  - **`SectionHeader`**: a group's heading, such as a day in the Agenda.
  - **`PageHeader`**: the page's title (and an optional subtitle and actions). A page renders
    it, and the Frame decides where it shows by rendering the design system's slot for it. In
    Corporate the slot is at the top of the page's card; in Fantasy it's the top plaque. The
    heading stays the page region's accessible name and focus target, wherever it's drawn.
  - **`Scene`**: a full-window backdrop drawn from a Theme's art, by name.
- **Frames** live in the shell, one per Theme, and the shell renders the current Theme's. A Frame
  arranges the parts above and nothing else:
  - It never contains a module's logic, and modules never import it or learn the Theme.
  - The shell maps each route to a Scene for the Frames that use one, as it already maps routes
    to pages (ADR-0049).
  - The signed-out pages get a Frame per Theme too.
- **Art** is the Theme's, kept in the design system with its tokens. Each picture has a light and
  a dark version. At the Table's art is hand-drawn SVG; the owner preferred it to photographs.
- **Material 3** stops being the target look. Components keep Base UI underneath and ADR-0024's
  rules (tokens only, one door in), but Corporate is our own look, not stock Material, and
  Fantasy isn't Material at all.

This amends ADR-0099's **Tokens** bullet (a Theme may now change the layout, through its Frame)
and its **Corporate** bullet (refreshed beyond tokens), and ADR-0024's "Material 3 look". The rest
of both stands, and so does ADR-0110.

## Consequences

- **Adding a Theme is no longer just a token file:** it's tokens, a Frame, art and a catalog
  variant. That's the cost of looks this different. A component still never changes for a Theme.
- **Modules lose their own containers.** Their `.module.css` keeps only layout (rule 12), and
  every box a module draws today moves onto `Surface` or `SectionHeader`. Every page moves its
  title into `PageHeader`.
- **The browser tests' Theme switch changes.** Step 5 planned to switch Theme by setting
  `data-theme` directly, so that an open menu or dialog stays open. That can't change a layout
  React renders, so the switch has to go through the Theme provider. Step 5 decides how a
  screenshot of an open menu survives that.
- **Every Theme × Mode × viewport is a different layout,** not a recoloring. The screenshots and
  axe runs grow with it. axe can't judge text over a picture, so contrast there rests on the
  minimum surface opacity, which a test pins.
- **Phones need At the Table's own answer:** the page panel goes full width, the navigation
  becomes a sheet, and the dock stays. The prototype doesn't settle it.
- **The first frame gets harder** (ADR-0110). Before React runs, the bare `:root` tokens paint
  Corporate's surface. With Fantasy the default, that's a frame of the wrong Theme, and a Frame
  rendered once the session loads would jump. The Frame is chosen from the cached Theme on the
  first render, not after the session.
- **Scenes cost bytes and paint.** They load per Theme and per route, not up front. Backdrop
  blur and SVG filters are kept within what a modest laptop paints smoothly.
- **Web fonts** for the display and label roles are self-hosted, because of the CSP. They are
  added through the dependency register.
- **The level and XP** shown in the prototype are a future feature: a module that fills a slot
  the Fantasy Frame offers. Corporate can leave that slot empty.
- **Revisit** if a third Theme needs a Frame that changes what the parts do and not just where
  they are, or if the Frames start to diverge in behavior. That would be a second app, not a
  Theme.
