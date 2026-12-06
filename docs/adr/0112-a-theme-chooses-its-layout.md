# 0112. Let each Theme choose the shell's layout, over shared components and tokens

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

[ADR-0099](0099-theme-and-mode-are-separate-axes.md) made a Theme a set of token values: "A Theme
may also change typography, shape, density and the art, … never a component's structure or
behavior", and "Revisit if a Theme ever needs different components or layout: that is a
different design language, not a Theme."

UX rework step 5 picked the two looks by prototype, 2026-12-04 and 05. The prototype lives on a
local branch that is never pushed; what it settled is recorded in
[the step 5 looks](../research/2026-12-step-5-looks.md). Corporate is **Soft cards**: a tinted
canvas, the page on a white rounded card, pill navigation in the side drawer, New application in
the top bar. Fantasy is **At the Table**, a virtual tabletop:

- each page has a Scene, a picture that fills the window and crossfades as you move between pages;
- the UI floats over the Scene in translucent panels with a fine gilt edge, and the page sits in
  the largest panel;
- the page's title sits on a plaque across the top of the page panel;
- the account (avatar and name, opening the account menu) is at the top right;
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
   it needs a title plaque, a dock, Scenes and floating panels.
2. **Each Theme restyles the modules' markup** with CSS of its own, as the prototype did. No new
   components, but every Theme couples to every module's private classes, and the next Theme
   breaks on any markup change.
3. **A component set per Theme.** Total freedom, but every component is written, tested and
   kept accessible twice, and modules have to pick a set, so they learn the Theme.
4. **A layout (Frame) per Theme, over one set of components and tokens.** The shell picks the
   Theme's Frame. Frames arrange the same parts (the brand, the navigation, the page's title, the
   account, the main action and the page) differently. Tokens gain the roles both looks need,
   and the design system gains the few components that let modules stop drawing their own boxes.

## Decision

Option 4. **A Theme is its tokens, its Frame, its art and its catalog variant (ADR-0100).** Its
components are the same in every Theme. The words, as the code will use them:

- a **Frame** is a shell component that lays out the signed-in or signed-out app for one Theme
  (the shell's `Frame` today is Corporate's);
- a **Scene** is a full-window picture behind a Frame, named by the route;
- a **Surface** is what a module puts a group of content on.

The parts:

- **Tokens** gain roles that every Theme fills:
  - **Surface materials,** at two levels: a **page** Surface (the panel the page sits on, and
    the Frame's other panels) and a **group** Surface (a Round, a day of the Agenda, inside a
    page). Each level has a fill, an opacity, a backdrop blur, an edge, a radius and a shadow.
    Corporate's page level is an opaque card with a soft shadow and its group level a tinted
    block; Fantasy's page level is a frosted panel with a gilt hairline and its group level a
    hairline outline with no fill.
  - **A minimum surface opacity.** It exists for contrast over any art: in every Theme and Mode,
    everything a Surface shows text or a control's edge in, composited at that opacity over pure
    black and over pure white, meets WCAG's minimum: `on-surface`, `on-surface-variant`,
    `primary` and `error` at 4.5:1, `outline` at 3:1. Every page Surface's own opacity is at least the minimum.
    In a Frame with a Scene, every piece of text and every control the Frame shows sits on a page
    Surface, never straight on the Scene (the brand's roundel and wordmark are exempt, under WCAG 1.4.3's logotype exception). In a Frame without one, the
    canvas is an opaque token fill whose own pairs meet the same ratios, and text and controls
    may sit straight on it, as Corporate's drawer and top bar do. A decorative overlay on a page
    Surface's fill, such as a highlight, a texture or a gradient, stays outside its text and
    controls; a group Surface or a component on it carries its own fill and pairs. A unit test computes the contrast from the tokens
    for every fill a page Surface uses and every Frame's canvas when it has no Scene, and checks every page Surface's opacity against the
    minimum, in every Theme and Mode.
  - **Display and label type roles:** a heading face, and small tracked capitals for labels and
    dates.
  - **Motion:** the existing motion tokens (`--ds-motion-short`) gain the Scene crossfade's and
    the panels' entrance durations. Under `prefers-reduced-motion: reduce` the crossfade, the
    entrance and any ambient animation become an instant change.

  Corporate's values stay the base, on bare `:root` (ADR-0110).

- **Components** stay one set (ADR-0024). The design system adds:
  - **`Surface`**, at the page or the group level: a card in Corporate and a frosted panel in
    Fantasy. Modules use it, or another
    design-system component, instead of drawing their own containers and backgrounds. Lines
    between rows and a table's rules are layout, not containers: they stay in the module's CSS,
    on the outline tokens.
  - **`SectionHeader`**: a group's heading, such as a day in the Agenda.
  - **`PageHeader`**: the page's title (and an optional subtitle and actions). A page renders
    it, and the Frame decides where it shows by rendering the design system's slot for it. The slot is always inside `<main>`, at the top of the page's panel and before its content, so the DOM, the focus order and what's on screen agree: the top of the card in Corporate, a plaque across the top of the page panel in Fantasy. A Frame never moves it elsewhere, not even visually. The heading stays
    the page region's accessible name and focus target. With no slot mounted (a component test),
    `PageHeader` renders in place.
  - **`Scene`**: a full-window backdrop drawn from a Theme's art, by name, in the current Mode's
    version.
- **Frames** live in the shell, one per Theme, and the shell renders the current Theme's. A Frame
  arranges the parts above and nothing else:
  - It never contains a module's logic, and modules never import it or learn the Theme.
  - The shell maps each route to a Scene for the Frames that use one, as it already maps routes
    to pages (ADR-0049).
  - **Signed-out and loading:** identity's `AuthGate` takes a frame for its signed-out pages and
    its loading state, as `Routes` takes `frame` today, so the shell frames them by Theme and
    identity still doesn't know the Theme.
  - **Switching Theme keeps the page.** The shell renders the page into one host element whose identity never changes, and each Frame attaches that element to its page panel, so changing Frame doesn't remount the page and nothing the user typed is lost. The shell's own dialogs (New application, Report a problem) render outside the Frame for the same reason. Focus moves to the new Frame's account button.
- **Art** is the Theme's, kept in the design system with its tokens. Each picture has a light and
  a dark version. At the Table's art is SVG made for us, by hand or by script; the owner
  preferred it to photographs.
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
- **The browser tests' Theme switch changes.** Setting `data-theme` can't change a layout React
  renders, and the browser tests share one account, so writing its Theme to the server would
  change the other tests' pages. Instead the screenshot and axe helpers switch and reload:
  - signed in, they rewrite the session response's Theme with `page.route`; signed out, where
    there is no session, they seed the cached Theme (`roundtable.look`) before the reload;
  - a test with a menu or dialog open passes a callback that opens it again. A reload drops
    what was typed, so a test takes its screenshots before typing, or types again in the
    callback;
  - afterwards they remove the route, put back the Theme the test started in and reload, so the
    rest of the test runs as it began;
  - a Frame whose page scrolls inside a panel would cut a full-page screenshot at the window, so
    they grow the viewport to the panel's scroll height before taking it.

  No test hook ships in the production bundle.

- **Every Theme × Mode × viewport is a different layout,** not a recoloring. The screenshots and
  axe runs grow with it. axe reports text over a picture as incomplete, not as a failure, so
  contrast there rests on the minimum surface opacity's test.
- **Phones need At the Table's own answer:** the page panel goes full width, the navigation
  becomes a sheet, and the dock stays. The prototype doesn't settle it.
- **The first paint gets harder** (ADR-0110). Before React runs, the bare `:root` tokens paint
  Corporate's surface. With Fantasy the default, that's a paint of the wrong Theme, and a Frame
  rendered once the session loads would jump. The Frame is chosen from the cached Theme on the
  first render, not after the session, and that includes the loading state's Frame. When the
  cache doesn't match the account, such as a Corporate account's first visit on a new browser,
  the Frame changes once the session loads; that one jump is accepted.
- **Scenes cost bytes and paint.** They load per Theme and per route, not up front. Backdrop
  blur and SVG filters are kept within what a modest laptop paints smoothly.
- **Web fonts:** the prototype's faces are licensed system fonts that can't be shipped. Fantasy
  gets openly licensed (OFL) stand-ins for its text, display and label roles, chosen in step 5
  and self-hosted because of the CSP, through the dependency register. Corporate keeps a system
  sans stack and loads no web font.
- **One exception to WCAG, for now:** At the Table's candlelight flicker plays over the Scene
  without end and has no pause control, against WCAG 2.2.2 (Pause, Stop, Hide). The owner
  accepted it on 2026-12-05 for the first build; it is likely to be dropped or given a pause
  control later. It is faint, ambient and behind the content, and it stops under reduced
  motion.
- **The level and XP** shown in the prototype are a future feature. No Frame keeps a place for
  them until that feature is designed.
- **Revisit** if a third Theme needs a Frame that changes what the parts do and not just where
  they are, or if the Frames start to diverge in behavior. That would be a second app, not a
  Theme.
