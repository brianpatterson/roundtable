# 0113. Let a Frame without a Scene put text on its canvas, and keep overlays off text

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

[ADR-0112](0112-a-theme-chooses-its-layout.md) says every piece of text and every control a Frame
shows sits on a page Surface, never straight on a Scene, and that a unit test checks the contrast
of every page Surface's fill at the minimum opacity. Its review (#537) found two gaps:

- **Corporate has no Scene.** Soft cards puts its drawer and top bar straight on the
  `surface-container` canvas ([the step 5 looks](../research/2026-12-step-5-looks.md)). Read
  literally, ADR-0112 would put them on cards, against the chosen look; and nothing checks the
  canvas's own contrast.
- **Overlays.** At the Table's panels carry an inner highlight. The test sees only the fill, so a
  lighter overlay under light text in dark Mode would lower the contrast the test proves.

## Options considered

1. **Put Corporate's navigation on a page Surface.** Keeps ADR-0112's sentence, but changes the
   look the owner picked.
2. **Scope the rule to Frames with a Scene,** and test a Scene-less Frame's canvas like a Surface.
   Keeps the look and the guarantee.

## Decision

Option 2. This amends ADR-0112's minimum surface opacity bullet:

- **In a Frame with a Scene,** every piece of text and every control the Frame shows sits on a
  page Surface, never straight on the Scene (the brand's roundel and wordmark are exempt, under
  WCAG 1.4.3's logotype exception).
- **In a Frame without one,** the canvas is an opaque token fill whose own pairs meet the same
  ratios (`on-surface`, `on-surface-variant`, `primary` and `error` at 4.5:1, `outline` at 3:1),
  and text and controls may sit straight on it, as Corporate's drawer and top bar do.
- **A decorative overlay** on a page Surface's fill, such as a highlight, a texture or a gradient,
  stays outside its text and controls. A group Surface or a component on a page Surface carries
  its own fill and pairs.
- **The unit test** computes the contrast for every fill a page Surface uses and for every
  Scene-less Frame's canvas, and checks every page Surface's opacity against the minimum, in every
  Theme and Mode.

## Consequences

- Corporate's Frame (UX rework step 5, piece 3) builds Soft cards as picked, and its canvas is
  tested like a Surface.
- At the Table's highlight is a hairline at the panel's edge, never under the title plaque, a row
  or a control.
- Revisit if a Frame needs text over a translucent canvas without a Scene: that is a Surface, and
  the first bullet applies.
