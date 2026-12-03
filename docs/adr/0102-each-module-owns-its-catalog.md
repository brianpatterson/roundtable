# 0102. Give each module its own message catalog, and have API errors carry catalog keys

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

[ADR-0100](0100-ui-text-in-message-catalogs.md) puts every user-facing string in i18next catalogs
that the web app owns, and has `client/errors.ts` map each API error to a catalog key so
`@roundtable/contract` never depends on i18next. UX rework step 1 started with one catalog,
`apps/web/src/shared/i18n/en.ts`, holding the shell's text.

Step 3 moves about 370 strings across 45 files, plus the contract's 26 error messages, in five
factory tickets. Two questions are left open:

- **Where the catalogs live.** If every ticket adds to one `en.ts`, each conflicts with the next,
  and the dispatcher has to build them strictly one after another. The modules are meant to be
  what a future service or microfrontend becomes ([ADR-0023](0023-modular-monolith-layout.md)),
  and a module whose words live elsewhere can't leave on its own.
- **How an API error reaches the catalog.** The web app shows `error.message` in 47 places, the
  English that `toApiError` builds. Some messages carry numbers (`MAX_PERSONAS`), and one picks
  its text from a field (`SkillNameTaken`'s `archived`).

## Options considered

1. **One shared catalog in `shared/i18n/`.** Simple, but every ticket touches the same file, and
   the catalog knows every module's words.
2. **Each module owns its catalog; the shell assembles them.** Each module has its `en.ts` under
   its own namespace, exported from its `index.ts`. The shell, which already knows every module,
   starts i18next with all of them and declares the keys' types. Tickets touch different files.
3. **The contract exports its errors' English as a catalog fragment.** The web app merges it in.
   The contract then holds UI text, which ADR-0100 keeps out of it.
4. **API errors carry a key and values.** `ApiError` keeps its English `message` for logs and
   Sentry, and adds `key` (`errors.skillNameTaken.archived`) and `values` (`{ max: 200 }`); the
   web app shows an error only through one helper, `errorText(error)`, which looks the key up.

## Decision

Options 2 and 4.

- **Catalogs:** each module of the web app owns `modules/<name>/en.ts`, one namespace named after
  the module, exported from its `index.ts`. The shell assembles them, with a catalog of its own for
  its own text. The `errors` namespace is the exception: its `en.ts`, `errorText` and their test
  live in `apps/web/src/shared/i18n/`, since every module shows errors and modules never import
  the shell; the shell only adds that namespace to the resources it assembles. A module keeps every word it shows in its own namespace,
  including what it passes to a design-system component (a Snackbar's Dismiss, a Chip's Remove),
  so no module depends on the shell's words. The Fantasy variant (ADR-0100) will be a
  sibling file per module that overrides only what it renames.
- **Errors:** `ApiError` gains `key` and `values`, set by `toApiError` for every error the
  contract knows. `client/errors.ts` keeps that mapping as data: a record keyed by each error's tag,
  holding its key (two for `SkillNameTaken`, archived or not), from which both `toApiError` and an
  exported list of every key are built. The web app never shows `error.message`:
  `errorText(error)` translates the key, and falls back to the generic "Something went wrong" key
  for an error with none. A test in the web app, beside `errorText`, checks that every key in that
  exported list (imported from `@roundtable/contract/client`) exists in the errors catalog: the
  contract ships to the browser and never imports the app, and a key typed by hand into the test
  could miss a new error.
- **Better Auth's errors** reach only identity's pages, through Better Auth's client rather than
  `toApiError`, so they carry Better Auth's English and a `code` (`INVALID_EMAIL_OR_PASSWORD`,
  `EMAIL_NOT_VERIFIED`). Identity never shows that English either: it maps each code its pages
  handle to a key in its own namespace (identity owns Better Auth), and any other code to the
  errors namespace's generic key. A test beside that mapping checks each handled code has a key.
- **The design system** stays language-free: any text a component shows by itself (Snackbar's
  Dismiss, Comparison's Removed and Added, Chip's Remove) becomes a required prop, which its
  callers fill from a catalog.

This amends ADR-0100's "the web app owns the catalogs" to "each module owns its own"; the rest of
ADR-0100 stands. ADR-0100 is marked as amended by this one.

## Consequences

- Step 3's tickets each touch their own module's files and can be built without waiting on one
  another, apart from what they share (`errorText`).
- A module that leaves the monolith takes its words with it; the shell's assembly is the only list
  of namespaces.
- A key can't be checked across namespaces by the compiler alone: the types come from the shell's
  declaration, so a module's component tests start i18next the same way (the Vitest setup does it
  for all of them).
- Logs and Sentry keep English messages, so a report reads the same whatever the user's language.
- Revisit if namespaces start sharing many phrases: a shared namespace for those would be the
  answer, not one catalog.
