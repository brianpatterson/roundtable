# 0100. Put the UI's text in i18next message catalogs, with Fantasy as a variant of a language

- **Status:** Accepted, amended by [ADR-0102](0102-each-module-owns-its-catalog.md) (each module owns its catalog; API errors carry keys)
- **Date:** 2026-12-02

## Context

The Fantasy Theme (ADR-0099) renames a few terms in the UI: the Agenda becomes the Adventure Log,
an Application a Quest, a Round a Trial, Prep Training. The code, the tests and `GLOSSARY.md` keep
the plain words. Localizing into a few languages is also likely later. Today every string is
written inline in the components.

Tests find elements by role and accessible name ("Add application"), which also proves what a
screen reader announces.

## Options considered

How Fantasy changes words:

1. **No renamed terms**, flavor only in decoration. Cheapest, but less of the personality the
   default Theme is for.
2. **Message catalogs, Fantasy as a partial catalog over a language's own**, looked up label by
   label: Fantasy English → English, and later Fantasy French → French → English. The same
   machinery as localization, so the work is not wasted.

What tests check:

1. **The keys**, by rendering a pseudo-locale that shows them. Independent of wording, but a
   missing or wrong label would pass, and the accessible-name check is lost.
2. **The plain English catalog**, so tests keep asking for the glossary's words, plus a check that
   the catalogs agree.

Library (researched 2026-12-02):

1. **i18next + react-i18next**: per-language fallback chains documented, label by label; switches
   without a reload; keys and parameters typed under plain `tsc` (`CustomTypeOptions`), no build
   plugin; ICU through a plugin. Heavier runtime, and every message ships.
2. **Lingui 6**: the same fallback chains and a ~2 kB runtime, but messages are written through
   macros that need its Vite plugin, plus an extract-and-compile step.
3. **Paraglide 3**: the smallest bundles and the best types, but its fallback behavior isn't
   documented and switching language reloads the page by default.
4. **react-intl**: no fallback chain.
5. **Our own**: an `as const` English catalog and `Partial` variants, merged. No dependency, but
   we'd own plurals, formatting and language fallback once real languages arrive.

## Decision

Every user-facing string in the web app lives in an **i18next** catalog, keyed and typed. The
Fantasy Theme is a **variant of each language** that overrides only the labels it renames and falls
back to that language for the rest. Tests render **plain English** and keep querying by role and
label: component tests render the English catalog, and the browser tests' `signUp` sets each test
account's Theme to Corporate through the account's own endpoint, since a new user starts in
Fantasy (ADR-0099). A test checks that every Fantasy key exists in English with the same placeholders and plural
forms, and the browser tests screenshot and axe-scan Fantasy too.

Fantasy renames only nouns people navigate by: Agenda, Application, Round and Prep. Plurals and
compounds follow their noun (Quests, New quest, Training notes, training tasks), so the Fantasy
catalog overrides every key whose English text contains one of those nouns. Statuses,
Outcomes, Interview types and error messages stay plain everywhere: they are where a misreading
costs most, and analytics compares them. Each renamed term carries its Fantasy label in
`GLOSSARY.md`. The contract's error messages move into the catalogs too: `client/errors.ts` maps
each error to a catalog key, and the web app owns the catalogs, so `@roundtable/contract` never
depends on i18next. Emails stay plain for now, since they leave the app.

The bundle size is measured before the dependency is added, and recorded with it in
`docs/dependencies.md`.

## Consequences

- One pass over every component moves its text into the catalog; adding a language later is then
  translation, not code.
- Two words for one thing: a Fantasy user's "my Quest" is an Application. The glossary's _Fantasy:_
  notes are how support and the factory translate.
- A string written inline in a component is a review finding from then on; revisit with a lint
  rule if they keep slipping in.
- Revisit the library if the runtime size turns out to matter more than the fallback chain.
