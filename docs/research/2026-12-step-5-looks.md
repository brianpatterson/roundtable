# The step 5 looks: Soft cards and At the Table

_Recorded 2026-12-05 from the prototype on the local branch `prototype/palettes`, which is never
pushed or merged. This file is the reference UX rework step 5 builds from
([ADR-0112](../adr/0112-a-theme-chooses-its-layout.md)); the prototype's code is not._

## The palettes

Each palette is three seeds, a hue and a chroma in OKLCH, turned into every `--ds-color-*` role
by one tone recipe modelled on Material 3's tones, then mapped into sRGB (chroma lowered until the
color is in gamut, hue and lightness kept). The error seed is the same for both: hue 27, chroma
0.17. Every pair of text on its background below meets 4.5:1, and `outline` on `surface` 3:1, in
both Modes.

### Corporate: C2 "Navy and steel"

Seeds: primary hue 262, chroma 0.13; secondary hue 250, chroma 0.035; neutral hue 255, chroma
0.006.

| Role                     | Light     | Dark      |
| ------------------------ | --------- | --------- |
| `primary`                | `#3057a3` | `#a4c5ff` |
| `on-primary`             | `#ffffff` | `#03266d` |
| `primary-container`      | `#d7e5ff` | `#183d86` |
| `on-primary-container`   | `#001c5d` | `#d7e5ff` |
| `secondary-container`    | `#d7e3ef` | `#35414e` |
| `on-secondary-container` | `#142332` | `#dce6f0` |
| `surface`                | `#f7fafe` | `#0e1012` |
| `on-surface`             | `#181b1f` | `#e2e5e9` |
| `on-surface-variant`     | `#464b51` | `#bdc1c7` |
| `surface-container-low`  | `#f0f4f8` | `#15171a` |
| `surface-container`      | `#ebeff4` | `#1a1c1f` |
| `surface-container-high` | `#e4e8ed` | `#222427` |
| `outline`                | `#70757c` | `#8c8f95` |
| `outline-variant`        | `#c2c8cf` | `#464b51` |
| `error`                  | `#b02b27` | `#f7afa6` |
| `on-error`               | `#ffffff` | `#5c0306` |
| `error-container`        | `#ffdbd6` | `#811d1a` |
| `on-error-container`     | `#4d0606` | `#ffdbd6` |
| `inverse-surface`        | `#2c2e31` | `#e2e5e9` |
| `inverse-on-surface`     | `#eff2f6` | `#2c2e31` |
| `inverse-primary`        | `#a4c5ff` | `#3057a3` |

### Fantasy: F2 "Gules and or"

Crimson and gold on parchment. Seeds: primary hue 12, chroma 0.15; secondary hue 85, chroma 0.11;
neutral hue 75, chroma 0.03. Its primary sits near the error red, so an error must never be told
apart by color alone.

| Role                     | Light     | Dark      |
| ------------------------ | --------- | --------- |
| `primary`                | `#9c2a44` | `#ffa8b2` |
| `on-primary`             | `#ffffff` | `#5b001d` |
| `primary-container`      | `#ffdadd` | `#7e032c` |
| `on-primary-container`   | `#4a0016` | `#ffdadd` |
| `secondary-container`    | `#f6dfb0` | `#523c00` |
| `on-secondary-container` | `#2d1f00` | `#f6e3bc` |
| `surface`                | `#fff9f1` | `#170d02` |
| `on-surface`             | `#271701` | `#f1e2cf` |
| `on-surface-variant`     | `#5d4523` | `#d2bda1` |
| `surface-container-low`  | `#fff1df` | `#1f1507` |
| `surface-container`      | `#feebd2` | `#241a0b` |
| `surface-container-high` | `#f9e5ca` | `#2d2213` |
| `outline`                | `#89704c` | `#a08c71` |
| `outline-variant`        | `#dfc29c` | `#5d4523` |
| `error`                  | `#b02b27` | `#f7afa6` |
| `on-error`               | `#ffffff` | `#5c0306` |
| `error-container`        | `#ffdbd6` | `#811d1a` |
| `on-error-container`     | `#4d0606` | `#ffdbd6` |
| `inverse-surface`        | `#372c1d` | `#f1e2cf` |
| `inverse-on-surface`     | `#feefdc` | `#372c1d` |
| `inverse-primary`        | `#ffa8b2` | `#9c2a44` |

## Corporate: Soft cards

A friendly product app.

- **Canvas:** the window is `surface-container`; the top bar and the drawer are transparent on it.
- **The page:** one `surface` card, radius 20px, padding 28px 32px, shadow
  `0 1px 2px rgb(0 0 0 / 6%), 0 8px 24px rgb(20 30 70 / 8%)`.
- **Groups inside the page** (a Round, a day of the Agenda, a table's rows): `surface-container-low`
  with radius 12 to 14px and no border.
- **Navigation:** pills in the drawer; the current page is filled `primary` with a soft primary
  shadow.
- **Type:** a humanist sans (Avenir Next in the prototype); headline small 700 1.75rem, title
  large 600 1.125rem; the wordmark 800 1.25rem.
- **New application** stays in the top bar.

## Fantasy: At the Table

The colors below that aren't F2 roles are values for new Fantasy tokens, never raw colors in a
module's or a Frame's CSS (rule 12).

A virtual tabletop, lightly Arthurian. The UI floats in panels over a Scene that fills the window.

- **Grid:** the whole window (`100dvh`), no page scroll. A top row (the brand and the account) over a side column of 212px (the navigation) and the page panel, gaps 12px by 14px,
  padding 10px 16px 16px. The page panel scrolls inside itself while the Scene stays put.
- **Scenes,** one per route, each in a light (day) and a dark (night) version, crossfading over
  700ms when the route changes:
  - **the round table,** seen from above, for the Adventure Log and any route not listed;
  - **the map room** for Quests, and closer in (scaled up) for one Quest;
  - **the armory** for Personas and Versions.

  A faint, slow candlelight flicker plays over the Scene (5s, alternating).

- **Panels:** a 1px gilt edge (`rgb(200 150 58 / 38%)`, a new Fantasy token), radius 6px, backdrop blur 10px with
  saturation 1.15, an inner highlight and a shadow `0 10px 30px rgb(0 0 0 / 30%)`. They rise in
  over 360ms, staggered by 60ms. The page panel's fill is `surface` at 80%, the side panel's `surface-container` at 90% (`surface-container-low` in dark), in both Modes. The prototype used less (70% for the page panel in dark), which fails ADR-0112's contrast rule.
- **Minimum surface opacity:** 100% for Corporate (its Surfaces are opaque), 80% for Fantasy. On F2, composited over pure black and pure white, `on-surface` and `on-surface-variant` reach 4.5:1 at 74% on `surface`, 76% on `surface-container-low` and 78% on `surface-container`, in both Modes; 80% clears all three.
- **The title plaque,** across the top of the page panel and part of it: the page's title, with an optional subtitle in small capitals, and the page's actions. The prototype floated it in the top row, outside the panel; it can't stay there, since the heading must stay inside `<main>` in the DOM and the focus order (ADR-0112).
- **The account,** top right: the avatar and the name; it opens the account menu.
- **The dock,** bottom center: New quest as a round crimson seal (`#9e2a2f`, `#e0565c` in dark, a new Fantasy token)
  in a frosted ring.
- **The brand,** top left: a roundel (a ring parted gules and or, the table in miniature) and the
  wordmark.
- **Type:** a book serif for text (Iowan Old Style or Baskerville), headline small 600 1.75rem;
  labels and dates in tracked small capitals (600 0.6875rem, Copperplate in the prototype).
- **Shape:** radii 3, 4 and 6px.

The art is SVG made for us: the prototype generated the Scenes with Python scripts
(feTurbulence textures, drawn shapes) rather than drawing each by hand or using photographs, which
the owner turned down. Step 5's piece 4 copies the Scenes in from the prototype branch, or redraws
them, as its author judges.

## What the prototype got wrong

- It restyled modules through their private CSS Module classes (`[class*='_day_']`): ADR-0112's
  `Surface` and `SectionHeader` replace that.
- It showed the page's title twice, on the plaque and as the page's own `h2`: ADR-0112's
  `PageHeader` replaces that.
- It showed a level and XP token in place of the account. They wait for their feature.
