# 0099. Make Theme (Fantasy, Corporate) and Mode (light, dark, system) separate axes

- **Status:** Accepted, amended by [ADR-0110](0110-corporate-tokens-are-the-base.md) (Corporate's tokens are the base) and [ADR-0112](0112-a-theme-chooses-its-layout.md) (a Theme chooses the shell's layout)
- **Date:** 2026-12-02

## Context

ADR-0024 calls light, dark and system the "theme": `ThemeProvider` sets `data-theme` on `<html>`,
remembered per browser, and leaves room for "a brand theme later" as another set of token values.

The UX rework adds that brand axis. Roundtable defaults to something fun, a Knights of the Round
Table look (**Fantasy**), with a serious alternative (**Corporate**) for people who don't want
characters at work. Both need light and dark: brightness depends on the screen and the room, and
personality depends on the person. Naming both "theme" would leave every conversation, ticket and
CSS selector ambiguous.

## Options considered

1. **One list of themes** (Fantasy light, Fantasy dark, Corporate light, …). One setting, but it
   multiplies with every new Theme, and "system" has to be repeated per Theme.
2. **Two axes, both per browser.** Simple storage, but someone who picks Corporate on a laptop
   sees Fantasy again on their phone.
3. **Two axes: Theme per account, Mode per browser.** Theme follows the person; Mode follows the
   device. Theme needs a column and an endpoint.

## Decision

Option 3. **Theme** (Fantasy or Corporate) and **Mode** (light, dark or system) are independent,
and every Theme defines both Modes.

- **Words:** "Theme" means only Fantasy or Corporate; light, dark and system are the **Mode**
  (`GLOSSARY.md`). The code follows: `data-theme` holds the Theme, `data-mode` the Mode, and the
  current `ThemeProvider`'s light/dark logic becomes the Mode's.
- **Tokens:** each Theme is a set of `--ds-*` values under `:root[data-theme='…']`, each color
  still written once with `light-dark()`, so the Mode remains just `color-scheme`. Components don't
  change. A Theme may also change typography, shape, density and the art (`Illustration` slots),
  never a component's structure or behavior.
- **Storage:** the Theme is a column on the user, owned by identity, read with the session and
  set from the account menu. It is null until the user picks one, and null means the default
  Theme, so changing the default later reaches everyone who never chose. The browser caches it so
  the next visit paints in it before the session loads, and the signed-out pages use that cache,
  or the default without one. The Mode stays in `localStorage`; its value moves once from the old
  `roundtable.theme` key to `roundtable.mode`, and the Theme's cache uses a key that never held a
  Mode, so a saved `dark` is never read as a Theme.
- **Default:** Fantasy, and a new user isn't asked. A Theme choice can join a first-run flow when
  there is one.
- **Corporate** is ADR-0024's Material look, refreshed through tokens only (flatter, denser, a
  palette chosen later by prototype).

This amends ADR-0024's **Themes** bullet; the rest of ADR-0024 stands.

## Consequences

- Every Theme × Mode pair is a look to check: the browser tests' `screenshotThemes` and the axe
  scan run all four.
- Changing Theme writes to the server, so it can fail; the cached value means a failure shows the
  wrong Theme on the next device, not a broken page.
- Adding a Theme is a token file, a catalog of labels (ADR-0100) and art, not a component change.
- Revisit if a Theme ever needs different components or layout: that is a different design
  language, not a Theme.
