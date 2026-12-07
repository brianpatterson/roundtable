# 0114. Render every page through the design system's `Page`

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

[ADR-0112](0112-a-theme-chooses-its-layout.md) made `PageHeader` the page's title, rendered by the
page into the Frame's slot, and made the heading the page region's accessible name and focus
target. That rule lived at every call site: about 25 page states each wrote `useId()`, a
`<section aria-labelledby>`, the `PageHeader`, a back `Link` that had to remember
`activeOptions={{ exact: true }}`, and (on an Application's and a Persona's page) a hand-written
"focus the heading once per id" effect. The loading, failed and not-found states were extracted
three ways, and the `.page` column rule was copied into seven CSS modules. The copying produced a
bug: the Application page's way back omitted `exact`, so the router marked it as the current page.

## Options considered

1. **Keep `PageHeader` as the interface,** and fix the call sites. Every new page repeats the
   wiring, and the next missed `exact` or focus effect is the same bug again.
2. **A `Page` component with a state prop** (loading, error, not found). The design system would
   choose the words and render API errors, which live in `shared/` and the modules' catalogs.
3. **A `Page` component that owns the wiring,** and pages whose states are ordinary `Page`s with
   their own title and content.

## Decision

Option 3. The design system exports `Page` and `BackLink`, and no longer exports `PageHeader`:

- **`Page`** takes `title`, and optionally `subtitle`, `back`, `actions`, `focusKey` and its
  content as children. It owns the region and its `aria-labelledby`, the heading's id, the
  `PageHeader` (so the header slot), and the vertical rhythm between the header and the content.
  It shows no words of its own.
- **Focus on arrival** is `focusKey`: when given, the heading is focusable (`tabIndex={-1}`) and
  takes focus each time the key changes; when absent, nothing moves focus. A page that keeps one
  `Page` mounted across its states (an Application's) keeps the key it focused, so coming back to
  the same id doesn't take focus again.
- **`BackLink`** is a `Link` matched only on its own address, so a way back is never marked as the
  current page. A `Page`'s `back` is a `BackLink`; modules name their destinations with it
  (personas' and applications' `backLinks.tsx`).
- **States are pages.** A module's loading, failed and not-found states are `Page`s with that
  title and a body; the module still decides what they are and says them.

`PageHeader` stays as `Page`'s implementation and the slot mechanism. This amends ADR-0112's
`PageHeader` bullet only in who renders it: a page renders it through `Page`. The rest of
ADR-0112 stands.

## Consequences

- One small interface replaces the same five steps at every page, and ADR-0112's "the heading is
  the region's name and focus target" is tested once, in `Page.test.tsx`; the pages' tests keep
  only their own content, states and which key they focus by.
- Every way back is exact. The Application page's back link is no longer marked current.
- A paragraph straight inside a page keeps the browser's margins unless the module removes them;
  the pages that removed them keep a `.line` class of their own, so the screenshots don't change.
- Identity's signed-out pages aren't `Page`s: they have no region, header slot or way back, and
  their Frame draws their heading (`AuthGate`'s `frame`).
- Revisit if a page needs something between its header and content that a child can't be, or a
  focus rule other than "once per key".
