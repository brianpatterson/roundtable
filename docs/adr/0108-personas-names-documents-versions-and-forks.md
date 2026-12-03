# 0108. Name every Document, Version and Fork through personas' useDocumentNames()

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Naming a Document, a Version or a Fork was split between two web modules. Personas exported four
hooks (`useDocumentKindName`, `useDocumentKindNameInSentence`, `useVersionName`,
`useVersionTitle`), each returning one function. Applications' own `documents.ts` built a Fork's
name ("Resume, tailored from v3") and its Comparison's title ("Resume v3 → tailored") from a kind
name its caller had already translated through personas' hook, with the words in applications'
catalog. Every caller put a Fork's name together from both modules, and a Theme renaming "Resume"
or "tailored" (UX rework step 5) would touch two catalogs.

Personas stores Forks ([ADR-0092](0092-forks-stored-whole-and-marked-sent-by-personas.md)) and
already named Versions for applications.

## Options considered

1. **Applications keeps the Fork's words, wrapping personas' hooks in its own `useForkNames()`**.
   Smallest change; keeps the split, and the translated kind name still crosses the seam.
2. **Personas names all of them, through one hook**. `useDocumentNames()` returns `kind`,
   `kindInSentence`, `version`, `versionTitle`, `versionsComparisonTitle`,
   `draftComparisonTitle`, `fork` and `forkComparisonTitle`, each taking domain values (a
   `DocumentKind`, numbers, a label), never a translated string. The words move to personas'
   catalog.

## Decision

Option 2. Personas' `documents.ts` is the one module that names Documents, Versions and Forks,
and `useDocumentNames()` is its only export: the functions that take `t` stay private to it
(CLAUDE.md rule 12). Applications has no `documents.ts` and no `documents.*` keys.

## Consequences

Every Document-derived name and its words sit in one file pair, tested through the hook. A
caller learns one entry point and passes what it has. Applications depends on personas for a
Fork's wording too, which is the direction it already depended in; a name that needs words only
applications knows would go back in applications, built around one of these.
