# Docs drift: what's stale, why, and how to keep it current

_Investigated 2026-12-02 against `main` at `4293b3f` (#427)._

## Fork verdict: built, and `main`'s docs already say so

**Forks and Comparisons are fully built and deployed.** Phase 4 step 5c went through the factory as
Batch #404 and merged into `main` as #420 on 2026-12-01 22:07, with its retro applied in #426.

| Layer      | What exists                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Table      | `document_forks` in personas (`apps/api/drizzle/20261201231802_document_forks/`, `apps/api/src/modules/personas/schema.ts:160`): one per Application and kind, whole text, `revision`, `version_id`, `sent_at`. ADR-0092.                                                                                                                                                                                          |
| API        | `POST/GET/PUT/DELETE /api/applications/:id/documents/:kind/fork` (`tailorFork`, `getFork`, `putFork`, `discardFork`, `packages/contract/src/applications.ts:817`), `GET /api/applications/:id/documents`, sending marks Forks sent. Errors `ForkNotFound`, `ForkSent`, `ApplicationHasForks`, `ApplicationHasNoPersona`. Tests in `apps/api/src/modules/personas/forks.test.ts` and applications' `forks.test.ts`. |
| Web        | `ForkPage` (`/applications/$id/documents/$kind`), `ForkComparisonPage` (`…/compare`), `DiscardForkDialog`, the application page's Documents section with Tailor and Discard.                                                                                                                                                                                                                                       |
| Comparison | **Built too.** A `Comparison` design-system component (jsdiff), `DraftComparisonPage` (`/personas/$personaId/documents/$kind/compare/$versionId`), `VersionsComparisonPage` (`/versions/$versionId/compare/$otherId`) and the Fork's comparison. PRs #415, #416.                                                                                                                                                   |

PRs: #403 (design), #412 (API), #414 (sending), #415 (Comparisons), #416 (Fork page), #417 (Documents
section), #420 (batch), #426 (retro).

**Why it looked stale.** On `main`, `GLOSSARY.md:23` and `:31` have no _(planned)_ mark: the batch
removed both, and `docs/architecture.md` covers the table, endpoints and routes. The _(planned)_
marks you saw come from the owner's main checkout (`~/Projects/roundtable`). It is on
`docs/run-limits-by-what-is-abnormal` at `0b2bfda` (2026-12-01 15:48), six hours before the batch
merged. Batches also merge into `main` only once the whole batch is done (ADR-0074), so while a
batch is building, `main` really does say _(planned)_.

**For the rename.** The UI already says "tailored" everywhere ("Tailor resume", "Resume, tailored
from v3", "Tailored document not found", "Discard the tailored resume?"). The code says Fork
everywhere: the `document_forks` table, the `/fork` path, `Fork`, `ForkNotFound`, `ForkSent` and
`ApplicationHasForks` in the contract, and `ForkPage`. Renaming the domain term in code means a
table rename, which rule 5 makes an add, copy and post-deploy drop, plus contract and route changes.
A rename that only touches the glossary is cheap, but then the glossary's word and the code's word
differ.

## Mismatches on `main`

The 5c batch got the glossary and `architecture.md` right. The drift is in the docs that **no ticket
owns**.

| #   | Where                                       | What it says                                                                                                                               | What's true                                                                                                                                                   | Severity |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | `docs/roadmap.md:410`                       | `- **5c. Forks and Comparisons** (designed 2026-12-01; …)`: no ✅                                                                          | Built and merged as Batch #420 on 2026-12-01                                                                                                                  | medium   |
| 2   | `docs/roadmap.md:354`                       | `5. **Personas and documents**, in three batches`: no ✅                                                                                   | All three (5a, 5b, 5c) are built                                                                                                                              | low      |
| 3   | `GLOSSARY.md:58` (Persona)                  | "and _(planned)_ its resume and cover letter, which are Documents"                                                                         | Documents were built in 5b (#393, 2026-12-01). The 5b batch removed **Document**'s own mark but missed this inline one, which #119 added on 2026-11-22        | medium   |
| 4   | `CLAUDE.md:13`                              | API `modules/{applications,identity,email}/`                                                                                               | Also `personas` (since #234, 2026-11-25) and `support` (since #105, 2026-11-20)                                                                               | medium   |
| 5   | `CLAUDE.md:29`                              | web `modules/{identity,applications}/`: "each exports one root component from `index.ts`"                                                  | Also `personas` and `support`. Since routing (ADR-0049), modules export several pages (applications exports 5, personas 8 pages plus hooks)                   | medium   |
| 6   | `CLAUDE.md:44`                              | `tools/conductor`: "being built"                                                                                                           | On since 2026-11-28 (ADR-0077). `FACTORY_CONDUCTOR=on`, `FACTORY_BATCHES=on`                                                                                  | low      |
| 7   | `tools/conductor/README.md:9`               | "**Status:** wired, and off until the Owner sets the `FACTORY_CONDUCTOR` repository variable to `on`"                                      | It's on (repository variable set 2026-11-29)                                                                                                                  | low      |
| 8   | `docs/factory/GLOSSARY.md:33`, `:41`, `:81` | **Conductor**, **Executor**, **Work item** marked _(planned, ADR-0075)_                                                                    | All three are running. (`:16`, "Builds get two as well _(planned)_", is correct: `tools/conductor/policy.ts:59` counts only `ciFix`, `rework` and `conflict`) | medium   |
| 9   | `docs/roadmap.md:298`                       | `- **Batch branches** (designed 2026-11-28, …)`: no ✅, though every sub-step is ✅ and "then Phase 4 step 5b as the first Batch" happened | Built. 5b and 5c both ran as batches                                                                                                                          | low      |
| 10  | `docs/roadmap.md:14`                        | `## Phase 2: Production on a single VPS 🏗️`                                                                                                | All seven steps are ✅. Either tick it or name what's left                                                                                                    | low      |
| 11  | `docs/roadmap.md:47`                        | `## Next: the API on Effect`                                                                                                               | All six steps are ✅. It's done, not next                                                                                                                     | low      |
| 12  | `docs/architecture.md:104` (personas row)   | Lists the `skills`, `personas`, `persona_skills`, `documents` and `document_versions` tables                                               | Also `document_forks` (the diagram at `:80`, the ER diagram and `:630` have it)                                                                               | nit      |

**Checked and in step:**

- `GLOSSARY.md` **Pass rate** _(planned)_ (`:53`): correctly planned. Step 6 is paused, and there's
  no `passRate` in the code.
- `docs/architecture.md`: "Last updated: 2026-12-02", touched by #420 and #427. It covers Forks,
  Comparisons, every route and the data model.
- `docs/adr/README.md`: no ADR is Proposed. Every row is Accepted, amended or superseded, and no ADR
  file says Proposed.

## Why it's missed

Each doc has an owner. Only some owners are part of the build:

| Doc                                          | Who updates it                                                                                                                                                                               | Result                                            |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `GLOSSARY.md` _(planned)_ marks              | "the pull request that builds one removes the mark" (`GLOSSARY.md:5`). The implementer does this per ticket                                                                                  | Works for term headings, misses inline marks (#3) |
| `docs/architecture.md`                       | CLAUDE.md rule 4, the PR template's docs checklist, implementer step 3 (`implementer.md:92`), reviewer item 3                                                                                | Works                                             |
| ADR statuses                                 | Written Accepted by `/plan-step` before anything is built                                                                                                                                    | Works                                             |
| `docs/roadmap.md` ✅                         | **Nobody at build time.** 5a's ✅ came from 5b's design PR (#323), and 5b's ✅ from 5c's design PR (#403)                                                                                    | Lags a full step (#1, #2, #9)                     |
| `CLAUDE.md` layout                           | **Nobody the factory can reach.** The implementer may not edit `CLAUDE.md` (`implementer.md:15`, Owner path), and rule 11 asks a new module for a line in `architecture.md`, not `CLAUDE.md` | Stale since 2026-11-20 (#4, #5, #6)               |
| `docs/factory/GLOSSARY.md`, Conductor README | Hand-built Owner PRs. The PR that switched the Conductor on was a repository variable, not a diff                                                                                            | Stale (#7, #8)                                    |

Where it falls through, place by place:

1. **Implementer prompt** (`.github/factory/implementer.md:86-93`): it tells the implementer to
   follow CLAUDE.md's rules, which name `architecture.md` and ADRs. It says nothing about the
   roadmap or _(planned)_ marks, and nothing should: one ticket doesn't know whether it finishes a
   step.
2. **Reviewer prompt** (`reviewer.md:60-62`): "docs and ADRs where a change needs them". That is
   generic, so it catches `architecture.md` but has no glossary or roadmap item, and it sees one
   ticket at a time.
3. **Ticket template** (`.github/ISSUE_TEMPLATE/feature.yml:78-81`, "Docs impact"): it names "The
   roadmap?", but `/plan-step` writes the tickets and no ticket owns finishing a step.
4. **Batch close**: `batch-merge.sh`'s `pr` step opens the Batch PR and starts Retro. This is the
   one point where the step is known to be done, and nothing checks docs there. The Owner merges
   that PR by hand, so a checklist in its body would be seen.
5. **Retro** (`.github/factory/retro.md`): it looks only for friction (owner commits, Rework,
   needs-human). Docs left behind aren't friction, so it never reports them, although it runs at
   exactly the right moment and its findings already go to a human-run session (`/plan-step` §7)
   that may edit `CLAUDE.md` and the roadmap.
6. **`/plan-step`** (`.claude/skills/plan-step/SKILL.md` §3.3): "Update `docs/roadmap.md` where the
   design moved scope". In practice that's where the previous step gets its ✅, implicitly and one
   step late. Nothing says to.
7. **Duplicated lists**: `CLAUDE.md` lists the modules, which `architecture.md` and the folders
   also do. Every copy is a place to forget.

## Proposals, cheapest first

| #   | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Catches                   | Owner path?                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------- |
| 1   | **Fix today's drift** in one docs PR: rows 1–12 above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | now                       | Yes: `CLAUDE.md`, `tools/conductor/README.md`. The rest isn't |
| 2   | **Stop listing modules in `CLAUDE.md`.** Write `modules/<name>/` and point at `architecture.md`'s module table, the one list rule 11 keeps current. Drop "one root component".                                                                                                                                                                                                                                                                                                                                                                                                  | #4, #5 forever            | Yes (`CLAUDE.md`)                                             |
| 3   | **Retro checks docs at batch close.** Add a step to `retro.md`: the Spec's roadmap step has its ✅ with the batch PR; no _(planned)_ mark remains on a term the Spec built (headings and inline); no module folder is missing from `CLAUDE.md` or `architecture.md`. Each is a finding, and `/plan-step` §7 applies it in the retro PR, which already edits Owner paths.                                                                                                                                                                                                        | #1–#3, #8, #9             | Yes (`.github/factory/retro.md`)                              |
| 4   | **`/plan-step` §7 closes the step**: the retro PR ticks the step in `docs/roadmap.md` ("built YYYY-MM-DD, Batch #N"), whatever the retro found. That moves the ✅ from the next step's design PR to the batch's own close.                                                                                                                                                                                                                                                                                                                                                      | #1, #2, #9                | Yes (`.claude/skills/`)                                       |
| 5   | **`pnpm check:glossary`** (in `pnpm check`). (a) _(planned)_ is allowed only right after a bolded term (`**Term** _(planned…)_`), never inline: this would have caught #3. (b) It fails when a planned term's name is exported from `packages/contract/src` or `apps/web/src/design-system`, or is a table name in a migration (Fork → `Fork`, `document_forks`; Comparison → `Comparison`). It runs on both glossaries, with a Conductor-path rule for the factory's (a planned term named in `tools/conductor/state.ts`). This is a heuristic: list exceptions in the script. | #3, #8, and the next Fork | Yes (`scripts/`, `package.json`)                              |
| 6   | **Batch PR body lists docs to confirm**: `batch-merge.sh`'s `pr` step prints the Spec's remaining _(planned)_ terms and the roadmap line naming the Spec, so the Owner sees them when merging.                                                                                                                                                                                                                                                                                                                                                                                  | #1, #3                    | Yes (`.github/`)                                              |
| 7   | **Reviewer line**: "a ticket that builds a term marked _(planned)_ removes the mark, inline ones included". Cheap but per-ticket, so it can't tick the roadmap.                                                                                                                                                                                                                                                                                                                                                                                                                 | #3                        | Yes (`.github/factory/reviewer.md`)                           |
| 8   | **A last docs ticket per batch** (filed by `/plan-step`). It's in the factory's reach only for `GLOSSARY.md` and `docs/`, not `CLAUDE.md`. Proposals 3 and 4 do the same job for no extra build.                                                                                                                                                                                                                                                                                                                                                                                | #1–#3                     | No                                                            |
| 9   | **Conductor step at batch close.** This is too heavy for prose edits: the Conductor decides and starts Executors, and it shouldn't write docs. Proposal 6 is the mechanical part of it.                                                                                                                                                                                                                                                                                                                                                                                         | n/a                       | Yes (`tools/`)                                                |

**Recommendation:** 1, 2, 3 and 4 together. That's one Owner PR plus a retro prompt line, and it
puts every unowned doc at the one moment a step is known to be done. Add 5 if Fork-style drift
recurs after that. Skip 8 and 9.

All but proposal 8 touch Owner paths (`.github/`, `.claude/`, `CLAUDE.md`, `scripts/`, `tools/`,
`package.json`), so the Owner lands them by hand, as with any retro.

**Also for the owner's checkout:** `~/Projects/roundtable` is a day behind `main`. Agents reading
docs there (as the design session did) see pre-batch _(planned)_ marks. Sessions that reason about
what's built should read `origin/main` (`git show origin/main:GLOSSARY.md`) or a fresh worktree.
