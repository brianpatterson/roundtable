# Architecture

> **Living document.** This describes the system as it is _right now_. Update it in the same PR
> as any change to the components, data model, API, or infrastructure. The reasoning behind each
> choice lives in [ADRs](adr/README.md). Each dependency's alternatives are in
> [dependencies.md](dependencies.md).

_Last updated: 2027-01-01_

## 1. What the system does

Roundtable tracks software-engineering job applications: the company, the role, a link to the
posting and its Job description (the posting's text, pasted by the user, so it outlasts the
posting), where the application stands, and when it was created and last changed. Each
user signs in (email and password, GitHub, or Google) and only ever sees their own applications.

## 2. Requirements and scale assumptions

| Dimension      | Now                                                                                       | Planned                      |
| -------------- | ----------------------------------------------------------------------------------------- | ---------------------------- |
| Users          | multi-user with auth ([ADR-0011](adr/0011-authentication.md)); no users but the owner yet | ~12, possibly ~1,000s        |
| Rows per user  | hundreds                                                                                  | low thousands                |
| Read/write mix | read-heavy (list view), occasional writes                                                 | same                         |
| Availability   | single VPS, ~99.5–99.9% ([ADR-0012](adr/0012-hosting-single-vps.md))                      | same until users demand more |

**Back-of-envelope estimate at the high end.** 5,000 users × 2,000 applications = 10M rows ×
~300 bytes ≈ 3 GB including indexes. Peak traffic is perhaps 5,000 users × 50 requests/day ≈
250k requests/day ≈ 3 req/s on average, maybe 30 req/s at peak. **One small Postgres instance and
one API process handle that easily.** At this scale the design challenges are correctness,
tenant isolation, and operability, not throughput. Section 8 lists what would change if that
stopped being true.

## 3. System context and containers

```mermaid
flowchart LR
  user([Job seeker]) -->|HTTPS| web

  subgraph Browser
    web[Web SPA<br/>React + Vite<br/>apps/web]
  end

  subgraph Server
    api[API<br/>Effect HttpApi on Node 26<br/>apps/api]
  end

  db[(PostgreSQL 17)]

  web -->|JSON over /api/*<br/>session cookie| api
  api -->|SQL via Drizzle| db
  api -.OAuth.-> idp[GitHub / Google]
  claude([The user's own Claude]) -->|OAuth: authorize, token<br/>bearer token on /mcp| api
  api -.client metadata document<br/>allowlisted ids only.-> claude
  api -.report issues<br/>REST, safe context only.-> gh[GitHub Issues]
  factory[Factory workflow<br/>GitHub Actions] -.one report by id<br/>bearer token.-> api
  contract[[packages/contract<br/>Effect HttpApi contract + typed client]] -.imported by.-> web
  contract -.imported by.-> api
```

| Container           | Responsibility                                                                                                                                | Tech                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `apps/web`          | UI. Server state is cached and refetched with TanStack Query, through the typed client.                                                       | React 19, Vite 8, Effect 4 (client only)                                                                               |
| `apps/api`          | HTTP API, auth (sessions, OAuth), validation, persistence                                                                                     | Effect 4 HttpApi, Better Auth, Drizzle ORM (Effect driver on `@effect/sql-pg`, Promise driver on `pg` for Better Auth) |
| `packages/contract` | API contract as an Effect `HttpApi` definition, one file per module, and the typed client generated from it that the web app calls (ADR-0022) | Effect 4                                                                                                               |
| PostgreSQL          | System of record                                                                                                                              | Postgres 17 (Docker locally)                                                                                           |

In local dev, Vite proxies `/api/*` to the API, and the Connector's root paths, `/mcp` and
`/.well-known/oauth-*`, as the Caddyfile does in production, so the browser sees one origin and
there is no CORS setup. Production will keep the same-origin approach (section 7).

### Modules

Both apps are modular monoliths ([ADR-0023](adr/0023-modular-monolith-layout.md)): one deploy
each, with the code organized by module so a module can later become its own service or
microfrontend. Dependencies run one way, and `pnpm check:boundaries` fails on any import that
breaks the rules (another module's internals, the assembly, or another module's tables).

```mermaid
flowchart TB
  subgraph api[apps/api/src]
    server[server.ts: the App<br/>assembles modules, owns pools,<br/>Sentry, observability] --> applications & personas & identity & email & support & connector
    connector[modules/connector<br/>the MCP server at /mcp,<br/>its tools and per-user limit,<br/>no tables] -- "savedApplications, savedApplication,<br/>forkToTailor, forkToSuggest,<br/>saveJobDescriptionByClaude,<br/>applicationPagePath" --> applications
    connector -- "Personas.list, Documents,<br/>Suggestions" --> personas
    connector -- "RequireConnectorToken,<br/>ConnectorUser" --> identity
    connector --> platform
    applications[modules/applications<br/>CRUD, Prep, Agenda,<br/>applications, rounds, prep_tasks] --> identity
    applications -- "Skills.resolve,<br/>checkNamedSkills,<br/>Personas.findOwned,<br/>Documents.freezeForSend,<br/>Documents' Fork methods,<br/>toSend, findSent,<br/>Suggestions' decisions" --> personas
    personas[modules/personas<br/>skill library, Personas and<br/>their Documents,<br/>exports Skills.resolve,<br/>checkNamedSkills,<br/>Personas.findOwned, Documents,<br/>Suggestions and PersonasServices,<br/>skills, personas, persona_skills,<br/>persona_archetypes,<br/>persona_hidden_skills,<br/>exercises, documents, document_versions,<br/>document_forks, suggestions,<br/>suggestion_records tables] --> identity
    personas --> platform
    support[modules/support<br/>problem reports, GitHub issues,<br/>user_reports] --> email
    support --> platform
    identity[modules/identity<br/>Better Auth, Authorization,<br/>OAuth server for the Connector<br/>and its token check,<br/>me group: the Theme, preferences,<br/>Connected apps, auth, user_preferences<br/>and oauth_* tables] --> email
    email[modules/email<br/>Mailer, transport, email_sends] --> platform
    applications --> platform
    identity --> platform
    platform[platform/<br/>config, database, observability]
  end
  subgraph web[apps/web/src]
    shell[shell/<br/>providers, frame: top bar, drawer, account menu,<br/>routes, Unauthorized → sessionEnded] --> wapps[modules/applications<br/>Agenda, table, application page,<br/>useNewApplicationDialog] & wper[modules/personas<br/>Personas, Skills, Document and Version pages,<br/>useSkillLibraryDialog,<br/>useSkills, useSkillTree, findSkill,<br/>useSkillLabel, useRefreshSkills,<br/>usePersonas, useVersion] & wid[modules/identity] & wsup[modules/support]
    wapps -->|useSkills, useSkillLibraryDialog,<br/>usePersonas, useVersion| wper
    wapps -->|ConnectClaudeLink| wid
    wapps --> wshared[shared/<br/>API client, errors catalog,<br/>dialog lifecycle]
    wper --> wshared
    wid --> wshared
    wsup --> wshared
    shell --- wi18n[shell/i18n<br/>i18next: assembles the catalogs]
    wi18n -->|en.ts| wapps & wper & wid & wsup
    wi18n -->|en.fantasy.ts| wapps & wper
    wi18n -->|errors| wshared
    shell & wapps & wper & wid & wsup --> ds[design-system/<br/>tokens, theme, components on Base UI,<br/>Link and NavigationItem on TanStack Router]
  end
```

| Module       | API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Web                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Contract          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| applications | CRUD handlers for applications and their Rounds with their Prep, the Agenda, `applications`, `rounds` and `prep_tasks` tables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `AgendaPage`, `ApplicationsPage` (heading, New application button and table), `useNewApplicationDialog()` (New application in a `FormDialog`, for the shell's top bar too), `ApplicationPage` (with its `Rounds` and each Round's `RoundPrep`, which names Skills from personas' `useSkills()`, lists the Persona's first in its Skill picker and opens personas' `useSkillLibraryDialog()` beside it), a Persona picker in the dialog and on the page (names from personas' `usePersonas()`), the page's `JobDescription` (the Job description from `GET /api/applications/:id/job-description` through `useJobDescription()`, a "Saved by Claude" `Chip` beside its heading when Claude saved it, written, changed or cleared in a `FormDialog`), the page's Documents list (`documents-list.ts`: the one read of `GET /api/applications/:id/documents`, which owns its query key; `useDocumentsList()` answers it only once it describes the Application's current status and Persona, with the resume, the cover letter and the pending count named, for the Next step, `ApplicationDocuments` and the cover letter's Suggestions; `useReadPending()` reads the pending count fresh for a send, `usePendingOnOpen()` for I already applied, and `useDocumentsCache()` refreshes it), Sending from the page (`UnreviewedSuggestions.tsx`, ADR-0124: `useSend()`, through which the Next step and the status menu change the status, asking first when a send leaves saved while Suggestions wait, and `useUnreviewedWarning()` for I already applied's dialog), the page's `ApplicationDocuments` (the Application's Documents from the Documents list, named with personas' `useDocumentNames()`, with Tailor (the cover letter's; the resume's is the Next step's), Discard and "Preview resume" (personas' `DocumentPreviewDialog` of `useLatestText()`), and each Fork's pending Suggestions counted), the page's `NextStep` (`nextStep` and `isFinished` in `next-step.ts`, identity's `useConnectedApps()` and `CONNECT_CLAUDE`, every status change through `useSend()`, Tailor with Claude's prompt and links from `claudeLinks()` in `tailor-with-claude.ts`, and the page's wait for Claude's Suggestions, `useClaudeWait()` with `useWaitReads()`), `ForkPage` and `ForkComparisonPage` (personas' `DraftEditor` and `useForkDraft()`), the application page's `SuggestionsPanel` (`useSuggestions()`, decided with the contract's `fitsOnce` and `planAcceptAll`), held by `ForkSuggestions` (which opens the Fork's Draft and asks for the Fork again when the Documents list names a newer one), `DiscardForkDialog`, query keys | `applications.ts` |
| personas     | One `PersonasLive` layer: `/api/skills` (the skill library, its subskills and the Skill tree at `/api/skills/tree`), Exercises (a Skill's at `/api/skills/:id/exercises`, the user's own at `/api/exercises`), `/api/archetypes` (the Archetype files' Archetypes, read through the `Archetypes` service), `/api/personas` (with the Archetypes each is based on and what it hides, at `…/archetypes` and `…/hidden-skills/:skillId`) and a Persona's Documents (`/api/personas/:id/documents/:kind`, with its Import at `…/import`) and their Versions (`…/versions`, `/api/versions/:id`), the `Skills` and `Personas` services other modules check ids with (`Skills.resolve` with `checkNamedSkills`, `Personas.findOwned`), the `Documents` service and the `Suggestions` service (Suggestions on a Fork, with their records), provided to them as one `PersonasServices` layer, `skills`, `personas`, `persona_skills`, `persona_archetypes`, `persona_hidden_skills`, `exercises`, `documents`, `document_versions`, `document_forks`, `suggestions` and `suggestion_records` tables | `useSkillLibraryDialog()` (my own top-level Skills in a `FormDialog`: add, rename, archive, restore; beside a Round's Skill picker), `PersonasPage` (list, each with its count of Skills, Skills link and New persona dialog with its Archetypes), `PersonaPage` (rename, archive, restore, links to its Documents, "Based on" its Archetypes, the Skills it inherits with Hide and what it hides with Show, tick top-level Skills of my own with a Skills link beside them, the `LosesOwnItemsDialog`, and the names left to settle from `namesToSettle()` in a notice and the `MatchNamesDialog`), `useArchetypes()`, `SkillsPage` and `SkillPage` (the Skill tree, `useNewSkillDialog()`, `RenameSkill` and `SameAs` dialogs, and a Skill's Exercises in `SkillExercises` with `ExerciseDialog`), `SkillPicker` (Skills and subskills to tick up to a limit, read from the tree, with what's no longer available listed last: an Exercise's, and for other modules a Round's), `useSkillExercises()`, `useSkillTree()`, `findSkill()`, `useSkillLabel()` and `useRefreshSkills()` (for other modules too), `DocumentPage` (the draft in Markdown beside its paged preview at the account's Paper size, autosaved, exported, Import from a `.docx`, `.md` or `.txt` file read in the browser by `readImportFile()`, Save version and the history), `DocumentView` (a Document's text wherever it shows, a draft, a Fork, a sent Fork or a Version: the Paper size and its alert, the toolbar with Export, and the text as `PagedDocument`'s pages, the copy that prints; an editor goes in its slot), its `ExportMenu` (Export, off while the text is empty: Word or Markdown, no PDF (ADR-0131), each file named by `useDocumentNames().fileName`), `useWordDownload()` (a Document's text as a Word file, for Export, the preview and other modules: the Word writer `toWord()` in `word.ts`, `docx` loaded on first use and sized from the print tokens and `PAPER`, at the account's Paper size, named with the account's name, the kind and the company, one download at a time), `loadHtmlToMarkdown()` (the one HTML-to-Markdown configuration, turndown loaded on first use), `VersionPage` (a Version read-only, exported, Copy to draft), `useSkills()`, `usePersonas()`, `useVersion()`, `useDocumentNames()` (every name of a Document, a Version or a Fork), the `DraftEditor` and the Draft's `useForkDraft()` (the only way to write a Fork), `useLatestText()` (a draft's or a Fork's text, after any save on its way, reread on window focus) and `DocumentPreviewDialog` (for other modules, with Download beside Close)      | `personas.ts`     |
| identity     | One `IdentityLive` layer: Better Auth, the `Authorization` and `OptionalSession` middleware, `/api/auth-config`, the Connector's OAuth server (Better Auth's `mcp()` and `cimd()`, the discovery documents at the root, ADR-0097), `RequireConnectorToken` (the token check in front of `/mcp`, providing the token's `ConnectorUser`), the `me` group (`PUT /api/me/theme`, `GET` and `PATCH /api/me/preferences`, Connected apps), auth tables (`users.theme`), `user_preferences` (ADR-0126) and the seven `oauth_*` tables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `AuthGate` (its `SignedIn` carries the session's Theme; its `frame` prop lays out the signed-out states), `sessionEnded()`, `useSetTheme()` (sets the account's Theme, then reads the session back), `usePreferences()` (the account's Paper size, read once signed in: undefined while pending, Letter with the error if the read failed), `useSetPaperSize()` (sets it, the answer written into that query), `useAccountName()` (the signed-in account's name, for Export's file names), sign-in, password-reset and consent (`/connect`) pages, `AccountPage` (Connect Claude: the `/mcp` URL with Copy and the steps in claude.ai; then Connected apps), `ConnectClaudeLink` (to that section, for other modules)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `identity.ts`     |
| email        | One `EmailLive` layer: `Mailer` (sending limits), `EmailTransport` (Resend or the log), `email_sends`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | none              |
| connector    | `ConnectorLive`: Effect's `McpServer` at `/mcp` (ADR-0096), behind identity's `RequireConnectorToken` and its own per-user limit, with the tools `list_applications`, `get_application`, `suggest` and `save_job_description`, the MCP prompt `suggest` and the MCP skill `tailoring`, reading, suggesting and saving a missing Job description through applications (`savedApplications`, `savedApplication`, `forkToTailor`, `forkToSuggest`, `saveJobDescriptionByClaude`) and personas (`Personas.list`, `Documents`, `Suggestions`); no tables, and its tools' schemas are its own, not the contract's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | none              |
| support      | One `SupportLive` layer: `POST /api/reports`, `GET /api/factory/reports/:id`, `GitHubIssues` (GitHub's REST API or skipped), `user_reports`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `ReportProblem` (link-style button + `FormDialog`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `support.ts`      |
| (system)     | `/api/health`, in `server.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `system.ts`       |

**Routes** ([ADR-0049](adr/0049-tanstack-router.md)): the shell owns the web app's pages, in
`shell/router.tsx` (TanStack Router, code-based routes), and maps each to a module's root
component, passing the URL's params as props:

| Path                                                      | Page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                       | applications' `AgendaPage`: upcoming Rounds grouped by day, with time left and Prep progress, each linking to its application                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/applications`                                           | applications' `ApplicationsPage`: the "Applications" heading with a New application button (its own New application dialog) beside it, and the table, each company linking to its page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/applications/$applicationId`                            | applications' `ApplicationPage`, in order: the company and status, with the status menu (a `Menu` of every status) in its actions; the job title, the applied date once sent and "Open job posting"; the Next step (`NextStep`, from `nextStep` in `next-step.ts`: pick a Persona, write the resume, review, submit, connect Claude, add the job link, tailor, rate or prepare for a Round, add one, accept an offer, with "I applied", "I already applied" (a date, ADR-0130) and the other quieter actions, and a confirm while Suggestions wait; Submit's main action is "Download resume and open posting" ("Download resume" without a job link), a link to the posting in a new tab whose click also downloads the text that will be sent (`useLatestText`) as a Word file through personas' `useWordDownload`, off until the text and the Paper size are known and while the text is empty, with "I applied" beside it, the filled button once the download was pressed, and the download's error, running state and press kept by the page across steps; the Review step holds the resume Fork's Suggestions in place, "Suggestions (N)", open: Accept all with "Include new claims", a card per Suggestion (the passage struck through, its replacement, why, the posting's words it echoes, "New claim", "Updated" with "Show what it replaced" for one Claude replaced, Accept and Dismiss, or only Dismiss once it no longer fits) and the Job description, collapsed; it waits for a save from the Fork's page still in flight, asks for the Fork again when the Documents list names a newer one (refetched on window focus), and moves focus to the page heading once the last is decided; Tailor with Claude, the Tailor step's main action and Submit's "Ask Claude again" ("Tailor with Claude" without a Fork, only with a Connected app), is a link to `claude://claude.ai/new?q=<prompt>`, or to `https://claude.ai/new?q=<prompt>` in a new tab where the main pointer is coarse, and once clicked the step adds "Use Claude in the browser" and "Copy prompt" until the page is left; each Claude link's click waits 10 minutes (a deadline against the clock, nothing stored), saying "Waiting for suggestions from Claude" once until the resume first has pending Suggestions, and asks for the Documents every 5 seconds while the tab is visible and on window focus, and for the resume's Suggestions once the Documents name its Fork, until the 10 minutes pass or the Application isn't saved, never while a decision is being sent (which drops a read on its way); a failed read keeps what showed, and one that removes the focused card moves focus to the card that replaced it, else the next, else the previous, else the heading); below the Next step, the cover letter's Suggestions under a heading of their own when it has any; the resume (while saved, its Fork with Discard or its Persona's draft and the Version sending makes of it, each with "Preview resume": a `PreviewDialog` of its pages at the account's Paper size, pending Suggestions not in it, with "Download" (the same Word file) beside Close; once sent, the Fork or Version it went out with, linking to its page); Rounds with their Outcomes, Self-ratings, Tags and Prep (notes and a prep task checklist), each a `Disclosure`, unless it's saved and has none; then More, closed: Persona, the job link with Edit, Job description (the posting's text, with Add or Edit, cleared by saving it empty) and the cover letter's line with Tailor |
| `/applications/$applicationId/documents/$kind`            | applications' `ForkPage`: the Application's Fork of that kind ("Resume, tailored from v3 · Acme"), edited and autosaved as a draft is, beside its preview, with "Export" (its current text as a Word file or Markdown, named "<account> - Resume - <company>"), "Compare with v3" (which saves a pending edit first) and "Discard" (after a confirm dialog, back to the application); above the editor, while the Fork has pending Suggestions, a link to the application page, where they're decided ("3 suggestions to review"); read-only (its text, Export, Compare) once the Application or the Fork was sent; "Tailored document not found" for an unknown kind, no Fork of that kind, or an Application that isn't the user's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/applications/$applicationId/documents/$kind/compare`    | applications' `ForkComparisonPage`: a Comparison of the Fork's Version with the Fork as last saved ("Resume v3 → tailored"), linking back to the Fork and to the Version; "Tailored document not found" as the Fork's page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/personas`                                               | personas' `PersonasPage`: the active Personas with their Skill counts, each linking to its page, archived ones in a collapsed section, and a New persona button beside the "Personas" heading: a `FormDialog` that, once the Persona is added, opens its page (at `MAX_PERSONAS`, archived ones included, it says the limit is reached, with only Close)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/personas/$personaId`                                    | personas' `PersonaPage`: the Persona's name, Rename, Archive or Restore, a checkbox for each Archetype it can be based on, the Skills it inherits (Hide, and Show in "Hidden (n)"), a checkbox for each active Skill of my own (and each archived one it has), and a notice while names are left to settle; its heading takes focus whenever another Persona shows; "Persona not found" otherwise                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/skills`                                                 | personas' `SkillsPage`: every available Skill of the tree (`useSkillTree()`), mine and inherited, each linking to its page with its count of available subskills; archived top-level Skills in a collapsed "Archived (n)" section; a New skill button opening `useNewSkillDialog()` (at `MAX_SKILLS` it says the limit is reached in place of the field), which stays on the page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/skills/$skillId`                                        | personas' `SkillPage`: a Skill or subskill found by either of a matched pair's ids (`findSkill`), with a link back to the Skills; its available subskills in tree order with Add subskill, archived ones in a collapsed section; Rename, Archive or Restore and "Same as…" (a `Dialog` with a menu of the inherited Skills, or the same Skill's inherited subskills, none of mine stands for) on my own; a match's notice with Undo; for an unavailable Skill, why, and nothing can be added; the heading takes focus after Archive, Restore, Undo or a match; below the subskills, its Exercises (the files' and mine in one list, a menu to show only those naming one subskill, mine with Edit and Archive and the archived ones in a collapsed section with Restore, Add exercise in a `FormDialog` with the `SkillPicker`, and the files' credits); "Skill not found" for an unknown or malformed id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/personas/$personaId/documents/$kind`                    | personas' `DocumentPage`: the Persona's Resume (`resume`) or Cover letter (`cover-letter`), its draft beside a live preview drawn as the sheets it prints on at the account's Paper size ("Page 1 of 2"; the text reflowed with "2 pages" when the column is narrower than 400px), saved a second after typing stops, "Export" (the editor's current text as a Word file or Markdown, named "<account> - Resume"; the browser's own Print prints the pages) and "Import" (a `.docx`, `.md` or `.txt` file of at most 5 MB, converted to Markdown in the browser, replacing the draft after the editor's pending edit is saved, the previous draft kept as a Version labeled "Before import"; from a `.docx`, an alert that its headers, footers and text boxes weren't imported), then Save version (with an optional label) and its Versions, newest first, each linking to its page, and "Compare with v3" (its latest Version) once it has one; "Document not found" for an unknown kind or a Persona that isn't the user's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/versions/$versionId`                                    | personas' `VersionPage`: a Version's name ("Resume v3 – label"), its Persona's, the date, its text read-only, "Export", a link back to the Document, "Copy to draft" (after a confirm dialog), and "Compare with…" (the current draft or another Version, the one before by default); "Version not found" for a malformed id or a Version that isn't the user's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/personas/$personaId/documents/$kind/compare/$versionId` | personas' `DraftComparisonPage`: a Comparison of the Version with the Document's draft as last saved ("Resume v3 → draft"), reached from the Document page's "Compare with v3" (which saves a pending edit first) or a Version's "Compare with…"; "Version not found" for a Version of another Document or user, or a malformed id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/versions/$versionId/compare/$otherId`                   | personas' `VersionsComparisonPage`: a Comparison of two Versions of one Document, the lower-numbered first ("Resume v2 → v3"), linking to each, reached from a Version's "Compare with…"; "Version not found" for Versions of different Documents, another user's, or a malformed id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/account`                                                | identity's `AccountPage`: Connected apps, each AI app the user has connected (name, when it connected, when it last got a token) with Disconnect, reached from the account menu's Account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/connect`                                                | identity's `ConnectPage`, the Connector's consent: shown by `AuthGate` before the router once signed in (sign-in, sign-up or social sign-in first, each keeping the signed request), it names the app, what it may do and the signed-in account (with "Use another account", which signs out and keeps the request), with Allow and Deny (a refused answer says the request expired); without a signed request, "Nothing to connect"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/privacy`                                                | the shell's `PrivacyPage`, signed in or out, in the signed-out Frame before `AuthGate`: what Roundtable keeps, who else handles it, what connecting an AI app means                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/reset-password`                                         | identity's password-reset page, shown by `AuthGate` before the router                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| anything else                                             | the shell's "Page not found", with a link back to the Agenda                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Every signed-in page sits in the shell's frame, which the router renders (so its links know the
current page). A top app bar holds "Roundtable", a **New application** button (it opens
applications' `useNewApplicationDialog()`, a `FormDialog` with Cancel and one submit button,
Start application, which adds the Application as `saved`, closes and opens its page, whose heading
takes focus; its Persona starts as `defaultPersonaId()`'s answer from the Applications list
(`useApplications()`, asked when the dialog opens) and the Personas: the Persona of the Application
started or sent last among those whose Persona is active, else the only active Persona, else None)
and the user's initials,
which open the account menu: name and email, Appearance (the Mode: system, light, dark; and the
Theme: Fantasy, Corporate), Paper size (Letter, A4), Account, Report a problem and Sign out. Beside the page, a navigation drawer named "Pages" lists "Agenda", "Applications" and
"Personas", the one for the page you're on marked `aria-current="page"`; from 840px wide
(`useExpandedLayout`, Material's expanded window class) it's always shown, and narrower it's a
modal drawer opened by a menu button, closed by following a link, Escape or a swipe. The Skills
have pages of their own, reached by a "Skills" link on the Personas page and on a Persona's page;
the skill library's dialog stays only beside a Round's prep task Skill picker. The frame's text is in the English
catalog, `shell/en.ts` ([ADR-0100](adr/0100-ui-text-in-message-catalogs.md)). Each module owns
a catalog of its own, `modules/<name>/en.ts`, one i18next namespace exported from its `index.ts`,
and `shared/i18n/en.ts` holds the `errors` namespace; `shell/i18n.ts` assembles them all and types
their keys, with no default namespace ([ADR-0102](adr/0102-each-module-owns-its-catalog.md)).
**Fantasy's labels** (step 5's piece 4c) are an i18next language variant, `en-x-fantasy`: the
shell and each module whose text names an Agenda, an Application, a Round or Prep has an
`en.fantasy.ts` beside its `en.ts`, a `CatalogVariant` (a deep partial) of it holding only those
keys, in Fantasy's words (`GLOSSARY.md`), and every other key and plural falls back to `en`. The
`errors` namespace has none. `shell/i18n.ts` starts i18next in English and knows no Theme: which
language each Theme's words are in, and when they change, is the shell's **Look**'s (below), so
the first render is already in the cached Theme's words and a new Frame and its words come in one
paint. `<html lang>` stays `en`. `shell/i18n.test.ts` pins the fallback, checks every Fantasy
key against English (its placeholders, `<Trans>` components and plural forms), and fails when an
English value outside `errors` names one of the four terms without a Fantasy override. A Frame test switches the language under the Fantasy Frame and sees its words change. Since
step 5's piece 5a, Fantasy is in `THEMES` and has a Look, and its words are the default's. The
component tests start in English, as `shell/i18n.ts` does: the fake API's account is Corporate,
and the shell's harness caches Corporate before each test.
An API error carries a catalog key: `toApiError` (`client/errors.ts` in the contract) builds
every `ApiError` from one record keyed by each error's tag, giving it a `key` in the `errors`
namespace and `values` for its numbers (`{ max }`), with `message` kept in English for logs and
Sentry only. The web app shows an error only through `shared/i18n/`'s `errorText(error, t)`, or
`useErrorText()` in a component, which translates the key and shows `generic` for any error
without one; the shell's error snackbar calls `errorText` when it shows the error.
Every module's dialogs open and close through `shared/dialog/`'s `useDialog()`, which mounts the
dialog's fields and request afresh on each opening, keeps what it was opened about (the Round to
delete) until the next one, and, with `useDialogMutation()`, closes it once the request and what
its success does have finished; `FormDialog` and `Dialog` refuse to close while it's pending
([ADR-0109](adr/0109-one-dialog-lifecycle-in-shared.md)).
The Personas pages read Personas through personas' `usePersonas()`, under
`['personas', 'list']`: every Persona, archived ones included, each with its `skillIds`. A
Persona's page finds its Persona there (there's no `GET /api/personas/:id`) and names its Skills
from `useSkills()`, in the library's order; other modules read Personas through the same hook.
Ticking a Skill shows at once and is undone, with the error in a snackbar, if the request fails.
The page's "Based on" ticks Archetypes (`useArchetypes()`, under `['personas', 'archetypes']`,
read once) and saves the whole set at once; the Skills it inherits come from its `allSkills`
read through the tree, with Hide, and what it hides sits in a closed "Hidden (n)" section with
Show. A change the API answers `LosesOwnItems` opens a dialog naming what would go, which sends it
again confirmed. The names left to settle (one of the user's Skills or subskills with the name of
one the Persona inherits) are worked out by one function, `namesToSettle()`, which the page's
notice and its matching dialog both read; the New persona dialog opens the page with
`askAboutNames` in its history state, so it asks once, and clears it.
A Document's page reads its draft under `['personas', 'documents', personaId, kind]`
(`documentQueryKey`), and only once: the editor holds the text being written. Every write of a
draft goes through personas' `draft.ts`, a module free of React (the editor holds it through
`useDraft.ts`): its Draft `PUT`s the draft a second after the user stops typing (the delay runs
on a clock it's given, so its tests control time), from the revision it last read, one save at a
time, and puts each saved draft back in that key. It also counts the saves in flight per
Document, so a page opened while a save sent as the last editor closed is still out waits for it
rather than opening from an older revision. Leaving the page or hiding the tab saves at once; closing
or reloading the tab with an unsaved change gets the browser's leave prompt. A `DraftChanged`
answer stops autosave until "Reload" reads the latest draft into the editor; any other failure
shows a snackbar, and the next pause tries again.
A Fork's page is edited the same way, by the same Draft: `useForkDraft()` opens one on the Fork,
which `GET`s and `PUT`s `/api/applications/:id/documents/:kind/fork` and keeps the answer under
the key applications reads the Fork by, `['applications', id, 'forks', kind]` (`forkQueryKey`);
it counts its saves apart from Documents'. A `ForkSent` or `ApplicationSent` answer locks it: it
saves nothing more and the page shows the error's message, and the page reads as sent on reload.
A write the server makes from the saved text (accepting a Suggestion, Accept all, and an Import)
goes through the same Draft's `write` ([ADR-0127](adr/0127-server-side-writes-through-the-draft.md)):
it refuses edits (`writing`, which makes the editor read-only), saves what the editor holds and
stops if that fails, sends the write from the revision that save left, and takes the Document or
Fork it answers as the editor's text, the cache entry and autosave's revision, with no read after
it; a `DraftChanged` answer reloads the Draft instead. The caller invalidates its own query keys.
Both pages show the editor through personas' `DraftEditor`, which keeps the Draft's lifecycle
(save status, Reload, the locked alert, saving on leaving) and puts the editor in the slot of
personas' `DocumentView`: the one place that reads the Paper size, shows the toolbar with Export
and renders the pages that print, so a sent Fork's and a Version's read-only text are the same
`DocumentView` without an editor. Above its text, a `FormattingBar`
(Name, Section, Subsection, Bold, Italic, Bulleted list, Numbered list, Divider: the pure
functions of `formatting.ts`, with ⌘B / Ctrl+B and ⌘I / Ctrl+I) writes the Markdown for a user
who doesn't know it; it's disabled while the editor is read-only or the Draft locked. A paste
whose `text/html` carries structure (Word's or Google Docs' markers, or a heading, list, bold or
table element, `paste.ts`) is converted by `loadHtmlToMarkdown()`, which the editor starts
loading when it mounts; any other paste, and a Shift+paste, is the browser's own, and a chunk that
won't load pastes the plain text. Both change the text only through `insertText()`
(`insert-text.ts`: `execCommand('insertText')`, so the browser's undo takes it back), which
refuses past 50,000 characters with a snackbar. Discarding a Fork drops the Draft's
pending edit, `DELETE`s it, goes back to the application, then removes its cache entry.
The page lists the Document's Versions under `['personas', 'document-versions', personaId, kind]`.
Save version sends the editor's pending change at once and waits for it, then posts the Version
and reads the history again; the snackbar says "Saved as v3", or "v3 is already this text" when
the API answered with the latest Version (its id was already in the history). A Version's page
reads it through `useVersion(id)`, under `['personas', 'versions', id]`, once (Versions never
change), and null when it isn't the user's; other modules read Versions through the same hook
and name them with personas' `useDocumentNames()`, whose functions (`kind`, `kindInSentence`,
`version`, `versionTitle`, the Comparison titles, and a Fork's `fork` and `forkComparisonTitle`)
take a kind and numbers and build every name of a Document, a Version or a Fork from personas'
catalog: an application's page lists the Versions it was sent with
(`sentResumeId`, `sentCoverLetterId`) that way, each as "Resume v3 · Persona" linking to its page,
"Couldn't load this document" for one that fails, and the new ones after it's sent again, since
changing an application's status refreshes its page. Copy to draft goes through the same
`draft.ts` (`replace`): it reads the draft's revision, `PUT`s the Version's
text from it (once more from a fresh revision on `DraftChanged`), puts the answer in
`documentQueryKey` so the Document page opens its editor on the copied text, and goes there.
Modules navigate like this through `shared/navigate.ts`, since only the shell, `shared/` and the
design system import the router.
The skill library's dialog, personas' `useSkillLibraryDialog()` (`{ open, dialog }`: a
`FormDialog` with the "Skill name" field and Add skill, my own active top-level Skills, less those
the tree shows as an inherited Skill, and the archived ones in a collapsed section, with only
Close; Rename opens a `Dialog` on top, which Escape closes alone), reads the skill library through
personas' `useSkills()`, under
`['personas', 'skills']`: every Skill, archived ones included, which other modules import from
the module's `index.ts` rather than asking `GET /api/skills` themselves, so adding, renaming,
archiving or restoring a Skill (each of which invalidates that key) shows everywhere at once,
the page or picker behind the open dialog included. Each opener renders the dialog outside any
`<form>`, so adding a Skill never submits the form it sits beside.
The Skills pages read the tree through personas' `useSkillTree()`, under
`['personas', 'skills', 'tree']`, inside the same prefix. Every write to a Skill (add, rename,
archive, restore, a match and its Undo) then calls `useRefreshSkills()`, which invalidates that
prefix and the Personas list, so the tree, the library and Personas' Skill counts refresh
together. `findSkill(tree, id)` finds a node by its own id or its matched partner's, and
`useSkillLabel()` names a node with whether it's archived or unavailable; the personas module
exports all four from its `index.ts`. A Persona's checkboxes leave subskills out.
A Round's Prep on its application's page reads the tree too: its prep tasks show their Skill by
`useSkillLabel()`, and its Skill picker (a `Select`) offers every available Skill, each followed by
its available subskills ("Algorithms: Graphs"). When the application's Persona (found in
`usePersonas()` by its `personaId`, archived or not) has available Skills in its `allSkills`, the
picker lists "No skill", then a group named after the Persona with its Skills, each followed by the
subskills in its `subskillIds`, then "Other skills" (left out when empty); otherwise it's one flat
list. A task's Skill that isn't available is listed last, marked, with no heading; an id the tree
doesn't have, or any while the tree loads or has failed, is "Unknown skill", and saving sends the
id back. The add and the edit form build it with one function (`skillGroups` in
`applications/prep.ts`), and a Skill ticked on the Persona's page shows there on the next open.
Every change to Prep invalidates the Round's list and the Agenda, which carries each Round's prep
tasks.
Applications reads Personas the same way, through `usePersonas()`: the new-application form has a
"Persona" picker (None and the active Personas) when the user has an active one, and the
application page has a "Persona" row whose picker also keeps the Application's own Persona if
it's archived, marked so; with no Personas at all and none set, the row links to `/personas`.
Both build their options with one function (`applications/persona.ts`), and the page names the
Persona by its `personaId` in that list, so a rename shows at once. A change on the page confirms
in a snackbar; a failure (a `PersonaArchived`, say) shows in one and the picker goes back to the
stored Persona.
The Agenda ([ADR-0070](adr/0070-agenda-home-page-one-endpoint.md)) reads `GET /api/agenda` with
the browser's time zone under `['applications', 'agenda']`, so whatever invalidates the
applications (a status change, a new Round) refreshes it, and rescheduling or deleting a Round
invalidates it too. It keeps the API's order, groups by day ("Today", "Tomorrow", the date, "Not
scheduled yet") and works out the time left in the browser, in calendar days in the user's time
zone, every minute while the page is open; those rules are pure functions in the module's
`format.ts`. Each Round shows its Prep progress from the contract's `prepProgress` ("Prep 2 of 5
done", or "Prep done" with a check mark once all are), and none without prep tasks; ticking a
task on its application's page invalidates the Agenda, so it's current on the way back.

The router is created inside `AuthGate`, so a page opened while signed out shows sign-in first
and then that page at the same URL (social sign-in passes the path as its `callbackURL`). Before
there's a session, `AuthGate` renders the sign-in and password-reset pages and its loading state
inside its `frame` prop, which the shell's `App` fills with the current Look's signed-out Frame
(below): the Frame owns the page's `main` and its `h1`, the pages only their
form and its `h2`. Modules
link through the design system's `Link` (the router's `createLink`), type-checked against the
shell's routes; only `shell/`, `design-system/` and `shared/` import the router. Pages load their
data through TanStack Query: an application's page reads `GET /api/applications/:id` under the
key `['applications', id]`, so a change in the table (which invalidates `['applications']`)
refreshes it. A malformed id, a missing one and another user's all show the same "Application
not found"; a malformed one is never sent. Its Rounds come from `GET /api/applications/:id/rounds`
under `['applications', id, 'rounds']`; adding one invalidates `['applications']`, since the
first Round can move the application to interviewing. A Round is added with its Interview type,
its Skills and its schedule, if it has one, from the Add round dialog beside the Rounds heading
(or the Next step's), which closes once the list has refreshed and confirms it in a snackbar.
"Edit round" opens a `FormDialog` on its type, Skills and schedule, saved together through
`PUT …/rounds/:roundId` (`updateRound`, which replaces them as a whole); the web app no longer
calls `…/schedule`. Both dialogs hold personas' `SkillPicker`, up to `MAX_ROUND_SKILLS`, grouped by
`roundSkillGroups` (`applications/round-skills.ts`): the Persona's Skills the type tests, its
others, then every other Skill, or one group without a Persona. Add round starts with the
Persona's one Skill for the type (`startingSkillIds`, which reads the same `personaSkillsFor`) and
picks again on each type until the user changes the Skills; in Edit round the type leaves them
alone. While the tree or the Personas load, or when either failed, a message stands in the
picker's place: Add round sends no Skills and Edit round sends the Round's back as they are. An
open Round lists its Skills (`RoundSkillList`) by `useSkillLabel()`, each a link to its page, in
the order saved and each node once; the Agenda doesn't. The page turns the browser's local date and time into the instant
it sends, and shows starts in the browser's time zone; a due date is a calendar date, shown as
that day wherever the user is. Adding or removing a Round's Tag invalidates only its Rounds, and
so does rating one: a dialog sets, changes or clears its Self-rating and note together
(`PUT …/rounds/:roundId/rating`), and the list shows them under the Round's name. Each Round
opens and closes, and so do its two parts, Prep and "Outcome, rating and tags"; closed, it says what
they hold in short. `isCurrentRound` (`next-step.ts`) picks the ones that start open: the Round still
to come, on its Prep, and the last finished one, on its Outcome, until it has an Outcome and a
Self-rating, and the next dated one even if an earlier release passed it before it happened; none once the application is accepted, rejected or withdrawn. That's decided when a
Round is first shown and stored nowhere, so nothing closes while the user works in it, and a reload
decides again. The Next step's links open the Round's Prep before they focus it. Each Round
also has a menu with its Outcome, which saves as soon as one is picked
(`PUT …/rounds/:roundId/outcome`) and refetches its Rounds. An Outcome the API inferred reads
`Passed (inferred)` until the user picks one. Adding a Round and changing an application's status
send the browser's time zone, so the API infers by the user's day
([ADR-0061](adr/0061-inferred-round-outcomes.md)). The page re-sorts the Rounds in the browser's
time zone, and inference orders them in the one sent, with the same function: Round order
(`inRoundOrder`, and `roundDay` for the user's day) lives in the contract's `applications.ts`, so
the order and its time-zone arithmetic are defined once. So is whether a Round is finished
(`isFinished`), which the Next step and inference both read. The API's list keeps its SQL order by UTC
days (ADR-0054). The page lists the Rounds in reverse, so those still to come are above the
finished ones, and names them in Round order. In the API, what a status change or a new Round sets off lives in the
applications module's Round lifecycle (`round-lifecycle.ts`): the `update` handler calls its
`statusChanged` and the `createRound` handler its `roundAdded`, each in the transaction that makes
the change. `statusChanged` decides whether it's a change to rejected and reads the Rounds in the
order inference expects; `roundAdded` passes the Rounds before the new one that are finished or were never scheduled
([ADR-0133](adr/0133-pass-only-rounds-that-could-have-happened.md)) and moves an applied
application to interviewing with its first Round. Both default the time zone to UTC, from one
definition, and run the pure rules in `inference.ts`. Which Rounds inference may change (pending, not set by the user) is defined once
there, and the SQL guard against a concurrent edit by the user is written from it.

Every endpoint under a Round's path reaches the Round through the applications module's Round
access (`rounds.ts`, plain functions, not exported from its `index.ts`). `changeRound` resolves the
Round under the signed-in user's Application in one query, holds its row in a transaction while
the handler's change runs (the columns to set, the Tag rule, a prep task and its limit), and
answers the Round as it is afterwards, with its prep tasks; `deleteRound` holds it the same way
and deletes it. A missing Round, one of another Application, and one of a missing or another
user's Application are the same `RoundNotFound`. Every Round the API answers, a new one and the
Agenda's included, gets its prep tasks from `withPrepTasks`, in one query for any number of
Rounds. A prep task's Skill is checked before the transaction, since it's personas' read
(ADR-0044).

**The web app's tests** ([ADR-0071](adr/0071-in-memory-api-adapter-for-web-tests.md)): the
applications, personas and shell component tests call the API through the real typed client, answered by
one in-memory adapter of the contract, `apps/web/src/shared/testing/fake-api.ts`. It's the second
adapter at the seam the modules call through, beside the real API over HTTP: the contract's own
`HttpApiBuilder` groups with in-memory handlers, served as a web handler like the API's
`appWebHandler`, plus Better Auth's session, sign-in and sign-out routes. Requests and answers go
through the contract's schemas, and its rules are the contract's (`OPEN_APPLICATION_STATUSES`,
`isUpcoming`, `inAgendaOrder`, `inRoundOrder`, `sameTag`). It infers nothing (no Outcome inference,
no move to interviewing), which the API's tests cover. Tests seed it with factories that default
every field, read what each endpoint received, and override an endpoint (a 500, a held request)
until the next test; an answer that breaks the contract fails the test.

**Design system** ([ADR-0024](adr/0024-design-system.md)): `apps/web/src/design-system/` holds
the web app's components (Button, FileButton (a Button that opens the file picker, its file input hidden), IconButton, Link, TextField, PasswordField, TextArea, Select, Checkbox, Chip, Alert, Dialog, Disclosure (a heading that opens and closes the content under it, on Base UI's `Collapsible`; closed content stays mounted), FormDialog, PreviewDialog, FormattingBar (a WAI-ARIA toolbar of IconButtons on Base UI's `Toolbar`, one Tab stop, the arrow keys, Home and End between its buttons), Menu, Snackbar, Avatar, TopAppBar, NavigationDrawer with its NavigationItem, Illustration, MarkdownDocument, PagedDocument, Comparison, Surface, SectionHeader, Page with its BackLink, PageHeaderSlot and PageHeaderSlotProvider, Fab, Scene so far), its art (`art/fantasy/`: Fantasy's six Scene SVGs and the `Roundel`) and its theme. `Dialog` (an alert dialog) is for confirmations and small edits in place; `FormDialog` is for creating something: a form in a modal dialog that Enter submits, that a click outside doesn't dismiss, and that nothing closes while its request is pending. `PreviewDialog` is for looking at something: a wide modal dialog whose content alone scrolls (a region in the Tab order, so the keyboard can scroll it), full width on a phone, closed by Escape, a click outside or its caller's Close. `Illustration` is a named art slot, a framed Lucide icon until the Themes draw their own art; icons everywhere are Lucide's. `TextField` takes a `trailing` IconButton inside its end; `PasswordField` is a TextField with one, an eye that shows and hides the password (never spellchecked, autocapitalized or autocorrected). `Comparison` is the only importer of `diff`
(jsdiff): two texts of a Document as written, line by line (`diffLines`) with each changed line's
words marked (`diffWordsWithSpace`) in a `<del>` or an `<ins>` and announced as "Removed" or
"Added", side by side and one column on a phone, all set as text. `MarkdownDocument` is the one Document
template ([ADR-0081](adr/0081-render-documents-in-the-browser-and-print-to-pdf.md)) and the only
`dangerouslySetInnerHTML` in the app. Beside it, `markdownTokens(text)` is the only importer of
`markdown-it` and the one home of the rendering rules: it parses with no raw HTML or linkify and
answers the tokens with no link (its text kept), each image's alt text in its place and no fence
info string, since the user's text is shown inside our origin. `MarkdownDocument` renders those
tokens, and the Word export walks them; neither applies a rule of its own (ADR-0126). In print it's black on white. On paper it
is set in a normal resume's type, whatever the Theme: the print tokens in `tokens.css`
(`--ds-print-*`, [ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)),
Arial at 11pt with each heading size and space one `pt` value, so the Word writer can read them
with `getComputedStyle`. Its `paper` prop draws it on screen in that same paper look, for the
paged sheets; one set of element rules reads local properties that the screen look, `paper` and
print each set. `PagedDocument` is every place a Document is shown: the paged preview
([ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)). It renders the
Document's `MarkdownDocument` off screen at a sheet's content width (`aria-hidden`, `inert`),
measures its top-level blocks once web fonts are ready, 500ms after the text stops changing and at
once on a new Paper size, splits them into sheets with the pure `paginate()` (a list between its
items, never a paragraph, table or item; a heading kept with what follows), and draws each sheet at
the Paper size in the paper look, scaled to the column, holding clones of the blocks in
`MarkdownDocument`'s own frame, with "Page 1 of 2" under it. Below 400px of column, or while the
Paper size is loading, the text reflows instead (with "2 pages" under it once there's a size). One
copy carries `data-prints`, and its print CSS hides everything else; a `<style>` with
`@page { size; margin }` from `PAPER` (`paper.ts`, each Paper size's points, which the Word export
reads too) fixes the paper the browser prints on, so the print dialog's choice no longer decides
where pages break. Base UI gives
each component its behavior (keyboard, focus, ARIA, menu positioning) and CSS Modules our own
look ([ADR-0112](adr/0112-a-theme-chooses-its-layout.md)). Corporate is on the system font stack
and loads no web font; Fantasy's faces (Alegreya, Cinzel, Alegreya SC) are self-hosted from
Fontsource through `tokens/fonts.css`, whose `unicode-range`s mean a browser downloads a file only
for a face a rule uses and letters the page has, so Corporate downloads none. `vite.config.ts`
never inlines a font file, since the CSP (no `font-src`) would refuse a `data:` URL; a test pins it. Every style reads `--ds-*` tokens (color roles, type scale, shape, spacing),
each color defined once with `light-dark()`, so the `ModeProvider` switches the Mode (light,
dark, or none for the system's) by setting `data-mode` on `<html>`, remembered per browser in
`roundtable.mode`. The `ThemeProvider` sets `data-theme` to the Theme: the session's, which the
shell's Look passes it on sign-in, cached in `roundtable.look` so the next visit starts in it.
Corporate's tokens are the bare-`:root` base, and Fantasy overrides them under
`:root[data-theme='fantasy']` (palette F2, its faces, frosted page Surfaces with a gilt edge,
hairline groups, its radii and durations) ([ADR-0099](adr/0099-theme-and-mode-are-separate-axes.md),
[ADR-0110](adr/0110-corporate-tokens-are-the-base.md)); `theme/themes.ts` lists the Themes the
build has, Fantasy then Corporate, and anything else is the default, Fantasy (since step 5's
piece 5a). **The first paint:** before React runs, the page would paint from the bare `:root`
tokens, Corporate's, so `apps/web/public/look.js`, a blocking `<script src>` in `index.html`'s
`<head>` (the CSP allows no inline script; the file is `'self'`), sets `data-theme` from
`roundtable.look` and `data-mode` from `roundtable.mode` first: Fantasy for no cached Theme, one
the build doesn't know, or storage that throws, and no `data-mode` for `system`, a Mode it doesn't
know or storage that throws. It reads only `roundtable.mode`, not `ModeProvider`'s legacy key,
which React moves. It can't import `themes.ts`, so it keeps its own copy of the Theme names, the
default and both storage keys; `design-system/theme/look.test.tsx` reads it with `?raw` (never
beside it in `public/`, which the build copies as it is) and runs it against `THEMES`,
`DEFAULT_THEME`, a throwing storage, and what `ThemeProvider` and `ModeProvider` store, so the
copies can't drift. Caddy serves it with `no-cache`, like every file outside `/assets/`. Modules import only its `index.ts`, and only it
imports Base UI.
Containers are the design system's too, so a Theme restyles them in one place: `Surface` draws a
`div`, `section`, `li` or `article` at the page level (with a short entrance, and a `fill` of
`surface`, `surface-container` or `surface-container-low`) or the group level, only from the
Surface tokens (`--ds-surface-{page,group}-{fill,opacity,blur,edge,radius,shadow,padding}`), and
takes no `className` or `style`; `SectionHeader` is a section's heading, a bare `h2`–`h4` unless
it has a `meta` beside it. Every page, and each of its loading, failed and not-found states, is a
`Page` ([ADR-0114](adr/0114-pages-render-the-design-systems-page.md)): a `section` named by its
title, the `h2`, then its content in a column. Given a `focusKey` (an Application's or a
Persona's id), its heading takes focus each time the key changes, and only then. Its `back` is a
`BackLink`, a `Link` matched only on its own address, so a way back is never marked as the
current page; personas and applications name theirs in `backLinks.tsx`. `Page` renders the
`PageHeader`, which isn't exported: a page's header (its back link, its `h2` in the
display role, a subtitle and its actions, beside the title from 840px and under it below): the
page says what its title is, and a Frame says where it goes by rendering a `PageHeaderSlot`. The
header is one detached element, portaled into and placed in a layout effect (so it is in the
document before the page's effects focus its heading), that moves into the last slot mounted, or
stays in place when none is, and never remounts. The signed-in shell renders the
`PageHeaderSlotProvider` above the Frame and the page, and the Frame's `PageHeaderSlot` is the
first child of its page Surface in `<main>`. The other token roles a Theme sets: `--ds-surface-opacity-min`,
`--ds-canvas` (the `body`'s background, what a Frame without a Scene sits on,
[ADR-0113](adr/0113-a-frame-without-a-scene-may-use-its-canvas.md)), the Frame's chrome
(`--ds-top-app-bar-fill` and `--ds-top-app-bar-edge`, the standard drawer's
`--ds-navigation-drawer-fill`, and `--ds-navigation-item-shape` with the current page's
`--ds-navigation-item-active-{fill,ink,shadow}`), the type roles
`--ds-type-display` and `--ds-type-label` (with its case and tracking), and the durations
`--ds-motion-crossfade`, `--ds-motion-entrance` and `--ds-motion-stagger` (all `0ms` under
reduced motion, in every Theme), with `--ds-surface-entrance-delay`, which a Frame sets around its
panels to stagger them in steps of `--ds-motion-stagger`, and a Frame's accents:
`--ds-color-gilt` (a page Surface's edge), `--ds-color-highlight` (the hairline inside it), a dock's
`--ds-color-seal` with `--ds-color-on-seal` (a `Fab`'s fill and icon), the roundel's
`--ds-color-or`, the Scene's `--ds-color-candlelight`, and `--ds-color-on-scene` with
`--ds-scene-text-shadow` for the brand drawn straight on a Scene. A Frame may also set
`--ds-page-header-subtitle-{font,case,tracking}` around its `PageHeaderSlot` (Fantasy's title
plaque gives the subtitle the label role). Corporate's look is **Soft cards**
([the step 5 looks](research/2026-12-step-5-looks.md)): a `surface-container` canvas that the top
bar and the standard drawer sit on with no fill or edge of their own (the bar's fill is the canvas,
opaque, since it's sticky; the phone's modal drawer keeps its own), pill navigation with the current
page in `primary`, the page on a page Surface that is a white card (radius
`--ds-shape-extra-large`, a soft `--ds-elevation-card` shadow, 28px by 32px of padding), a group as
a tinted block, and nothing moves. `tokens/contrast.test.ts`
reads `tokens.css` and checks every page fill and group fill, composited at the minimum opacity
over black and white, and the canvas, against `on-surface`, `on-surface-variant`, `primary` and
`error` at 4.5:1 and `outline` at 3:1, and the icon on the seal at 3:1, in every Theme and Mode.
**Frames** ([ADR-0112](adr/0112-a-theme-chooses-its-layout.md)): each Theme brings a Frame, the
shell's layout for it, over the same components. `shell/frames/` holds them: `types.ts`'s
`FrameProps`, the parts the shell builds once and the page, and each Theme's signed-in and
signed-out Frame: Fantasy's `FantasyFrame` and Corporate's `CorporateFrame`. The parts are the navigation as data
(`navigation.ts`'s entries: destination, label, Lucide icon, exact matching), the account (its
display name for the avatar, the menu's items from `AccountMenu.tsx` as a node: who is signed in,
Appearance (the Mode and the Theme), Report a problem, Sign out, and the props to spread on the
button that opens it), and
New application (label, icon, and the props to spread on its button). The buttons' refs travel
inside those props, so a Frame can't leave them off, and no Frame sees identity's `SignedIn`: a
Frame only chooses where the parts go and in what chrome. The signed-in shell
(`shell/SignedInShell.tsx`) renders the Frame of the session's Look, and keeps outside it
whatever must outlive a change of Frame: the `PageHeaderSlotProvider`
and the New application and Report a problem dialogs, which return focus through the refs to
whichever Frame is showing. It puts the sign-out error above the page's anchor in `page`, so every
Frame shows it on the page Surface. The **stable
page host**: the router's root `Layout` renders the page (`<Outlet />`) once, through a portal, into
one detached element made once per signed-in session, and the Frame places the host's anchor where
the page goes, which attaches that element there. Changing Frame moves the element and never
remounts the page, so nothing typed in it is lost; focus then moves to the new Frame's account
button, unless it's in a dialog. `App` passes the current Look's signed-out Frame to `AuthGate`'s
`frame`: Corporate's `CorporateSignedOutFrame`
puts the wordmark (the page's `h1`) centered on the canvas, then in `<main>` one page Surface, at
most 400px wide and a fixed distance from the top (it fills a phone's width), holding the page and
support's `ReportProblem` at its bottom. **Fantasy's Frames** (step 5's piece 4b, in its Look
since piece 5a, and the default's): `FantasyFrame` is **At the Table**, the whole window with no page scroll, over the design system's
`Scene`, a decorative `<picture>` of the route's Scene (`shell/scenes.ts`: the round table for
`/` and any route not listed, the map room for `/applications` and, zoomed 1.35×, for everything
under it, the armory for `/personas`, `/personas/…`, `/skills`, `/skills/…` and `/versions/…`). Only the Mode's version
loads (with Mode `system`, a `<source media="(prefers-color-scheme: dark)">` lets the browser pick
the night one); a new Scene crossfades in over the last once loaded, a change of zoom only scales,
and a faint candlelight flickers over it except under reduced motion. Its DOM order is its focus
order: a `<header>` with the brand (the `Roundel` and the wordmark, the page's `h1`, on the Scene)
and the account (the avatar and the name, on a small page Surface); the navigation in a side page
Surface (the standard `NavigationDrawer`, `inPanel`); `<main>`, one page Surface that scrolls
inside itself, the title plaque (the `PageHeaderSlot`, ruled off in gilt) first; a `<footer>` dock
at the bottom center with New application as a `Fab` (the seal). The page keeps the dock's height
clear below its last row and as `scroll-padding-bottom`. On a phone the top row is the menu button,
the roundel and the avatar, each on a small Surface, the wordmark visually hidden; the navigation
opens as the modal drawer. `FantasySignedOutFrame` centers the roundel and the wordmark over the
round table, above one frosted page panel at most 400px wide. Every account button is named
"Account, {name}" (WCAG 2.5.3). **The Look** (`shell/look/`) is everything a Theme is in the
shell, in one place: `looks.ts`'s `LOOKS`, one record per Theme (its signed-in Frame, its
signed-out Frame, the catalog language its words are in and its icon in the account menu; its
tokens and art stay the design system's and its name the shell catalog's `theme.*`), and
`LookProvider`, which `Providers` renders around the design system's `ThemeProvider`. Callers
read the Look to render: `App` the signed-out Frame from `useLook()`, and the signed-in shell the
Frame from `useSessionLook(account.theme)`, which renders the session's Frame from its first
render and applies and caches the session's Theme in a layout effect, so the first paint after the
session answers or changes is already in its Theme, and a cached Theme that differs never mounts
its Frame (nor moves focus); signing out leaves it as it is. That layout effect is the only place
the Theme changes. An update made in a layout effect is synchronous, so the tokens and i18next's
language change in its layout effects, and the new Frame's components, which subscribe to the
language in a passive effect, flush and re-render in its words, all before the browser paints. On the first render it renders
nothing until i18next is in the cached Theme's language, then its layout effect renders the
children, so no child ever renders in another Theme's words. The Frame is chosen from the cached
Theme on the first render, the loading state's included, so nothing changes when the session
loads and matches the cache. `look/LookProvider.test.tsx` checks each Theme's record, the first
render for each cached Theme, the session's Theme, and that every paint while the session's Theme
changes shows one Theme's tokens, Frame and words, with a stand-in Frame that remounts as a real
one does, without signing in; `App.test.tsx` keeps one case of the session's
Theme reaching the Look. Adding a Theme is its name in `THEMES` (and `look.js`'s copy), its tokens and art, a Look, a catalog variant in
`shell/i18n.ts` and its `theme.*` label. **The Theme choice** (piece 5a) is a radio group in the account menu's Appearance, beside
the Mode's, the Themes in `THEMES` order. It is the account's, so it's applied only once the server
stores it: identity's `useSetTheme()` calls `PUT /api/me/theme` and then refetches the session,
failing unless the session holds the Theme once every read in flight has landed (identity's session module's `refetchUntil`, below), and not when the session ended meanwhile, which shows sign-in,
the group disabled meanwhile and showing the choice, read from the query cache by the mutation's
key so a menu closed and reopened still sees it; the shell then applies the refetched
session's Theme through the Look, as on sign-in, the Frame changes (the menu closes with the
old one) and focus moves to the new Frame's account button. On a failure the Theme stays, the
group shows it again, and the shell's snackbar shows the error. The browser tests' shared account
is set to Corporate by `e2e/auth.setup.ts` (ADR-0100), the signed-out specs cache Corporate, and
`e2e/theme.spec.ts` signs up its own account to change its Theme for real. **The Paper size
choice** ([ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)) is a
radio group after the Theme's, the sizes in the design system's `PAPER_SIZES` order (`paper.ts`,
its one home on the web; identity's `preferences.ts` checks at compile time that it and the
contract's `PaperSize` are the same set). It is the account's too, set the same way:
identity's `useSetPaperSize()` calls `PATCH /api/me/preferences` and writes the answer into the
preferences query (`['identity', 'preferences']`), never before it answers; the group shows the
choice, disabled, meanwhile, and on a failure the size there was and the snackbar's error.
`AuthGate` prefetches that query for each signed-in session, so the size is almost always known
before a Document shows; until it is, the group checks nothing and is disabled, and if the read
failed (after the usual retries) Letter is checked and choosing still works, the read's error
being shown where the size is used. `e2e/shell.spec.ts` signs up its own account to change it,
so the shared one stays at Letter. Every test's
`checkLooks`, `expectAccessible` and `screenshotThemes` (`e2e/support.ts`, piece 5b) run every
Theme in `THEMES` in both Modes (`checkLooks` scans and screenshots each look in one pass, and
every pass adds time to the test's timeout), the Theme the page shows first (ADR-0099, ADR-0112). They switch Theme with a
reload: signed in, `page.route` rewrites the Theme in Better Auth's session read; signed out, the
cached Theme is seeded (`cacheTheme` seeds only where nothing is cached, so the switch survives).
A test with a menu or dialog open passes a function that opens it again, and afterwards they put
the starting Theme back. They wait for the Scene's current picture to decode after every switch,
and grow the viewport to capture a page that scrolls inside its panel whole. Screenshots are
`<name>-<theme>-<mode>.png`; the factory's `preferred-screenshots.sh` offers the reviewer each
name's `-fantasy-light` and `-corporate-dark` first. `e2e/fantasy-frame.spec.ts` checks that the
Scenes don't animate under reduced motion and that a control tabbed to at the page panel's bottom
edge scrolls clear of the dock. No test hook ships in the production bundle.
The shell's `Providers` mounts the `SnackbarProvider` once (on Base UI's toast), so a module
reports a failed change without moving the page: a mutation opts in with
`meta: { errorSnackbar: true }` (applications does this for status changes), and `useSnackbar()`
stays for anything else. A snackbar is announced as an alert, stacks, and goes after 6 seconds or on
Dismiss. While a dialog is open it shows at the top, clear of the dialog's actions, though it may cover the dialog's top. `useSnackbar()`'s `status` tone confirms something worked instead ("Archived System
design."), announced politely rather than as an alert. Errors tied to a form or dialog stay inline,
as an `Alert` or the field's own error.

**Personas** gives the App one layer, `PersonasLive`: the skill library, the Skills a user
practices, and Personas, the kinds of candidate they apply as, each with the Skills it needs
(`GLOSSARY.md`). Its handlers go through the `Skills` and `Personas` services, which `index.ts`
also exports for other modules. A module names Skills in two steps
([ADR-0138](adr/0138-how-inherited-skills-resolve-match-and-hide.md)): `Skills.resolve(userId, ids)`,
before its own transaction, answers a `ReadonlyMap` from each id in the user's Skill tree to
`{ id, otherId, parentId, available }` (an id that isn't there, another user's or malformed, is
missing from it; ids compare ignoring case), and then, inside the transaction that holds its row,
the pure `checkNamedSkills(found, sent, already)` answers the ids to store or fails with
`SkillNotFound` or `SkillArchived`, keeping an unavailable one only when the row names it already
([ADR-0044](adr/0044-links-between-modules.md) rule 1: no transaction spans two modules). What
the tree holds and what's available is one pure, synchronous value, `SkillTree` in
`skill-tree.ts`, built once per read by `SkillTree.of(rows, files, personas)` (`readSkillTree`
in `skills.ts` reads the rows and returns it) from the user's own Skills, the Archetypes and
hides of each of their Personas, and the **Archetype files** (`modules/personas/archetypes/`,
ADR-0134): every Skill in the files is in the tree, available while a Persona based on an
Archetype that holds it doesn't hide it. A Skill of the user's that stands for an inherited one
(`PATCH /api/skills/:id` with `standsFor`, checked by `tree.checkMatch`) is one node with it,
which either id finds, with the other as its `otherId`: the inherited one while it's available,
the user's own while it isn't. The tree answers its own questions, so "either id", case-folding
and "inherited or stands for" are decided only there: `nodes` (what `GET /api/skills/tree`
answers), `find(id)` (the node and the Skill it's under), `resolve(ids)`, `isAvailable(id)`,
`inheritedSkillOf(node)`, `ofPersona`, `canHide`, `checkMatch`, `withInheritance` and
`lostOwnItems`. So `Skills.resolve`, and with it `checkNamedSkills`, treats the two ids as one
Skill. The files reach the services as the `Archetypes` service (`archetypes.ts`), which
personas' `index.ts` builds from `ARCHETYPE_FILES`, so tests give the services a fixture instead
(`archetype-fixture.ts`); `GET /api/archetypes` lists them. A Persona's `allSkills` and
`hiddenSkillIds` are `tree.ofPersona`, and the `LosesOwnItems` check compares the tree before a
change with `tree.withInheritance(personaId, after)` through `tree.lostOwnItems`, under the
personas and skills locks. **Exercises** (`exercises.ts`) read it too: a Skill's are the files'
that name its node or a subskill, by either id, then the user's own (`exercisesOfSkill`), and
whether one is available (neither archived nor retired, and a Skill it names is) is one rule,
`tree.isExerciseAvailable`, which the list and `LosesOwnItems` both use. A save holds the skills
lock, reads the tree inside it and stores `skillIds` through `checkNamedSkills`, as another
module would.
`Personas.findOwned(userId, id)` checks a Persona id, failing with `PersonaNotFound`; it answers
the Persona's own row only, so a check never works out the tree.
Skills and Personas are archived and restored, never deleted (rule 3). Both are a Library
(`GLOSSARY.md`), built by `Library.make` in `library.ts` from a table, its lock key, its limit and
its errors, and for Skills the `parent` column that makes a name taken only in its place: it holds
the name, limit, archiving and 404 rules and the per-user lock once, `Skills` adds the parent
check and the match (under the lock, before the name, in the same transaction) and `Personas`
adds only its Skills. A Persona's Documents, its resume and cover letter, go through
the `Documents` service (`documents.ts`), which checks the Persona through `Personas.findOwned`,
and so do their Versions. Freezing a draft is one function there, `freezeDraft(tx, personaId,
kind, label)`, which takes a transaction and answers `null` for an empty draft, so a caller that
freezes several Documents at once can skip the empty ones. `Documents.freezeForSend(userId,
personaId, applicationId)` is that caller: applications runs it when an Application is sent, before
its own transaction (no transaction spans two modules), and in one personas transaction it marks
the Application's Fork of each kind sent (`sent_at`) and freezes the draft for each kind without
one, answering `{ resume, coverLetter }`: a Fork's id or a Version's, `null` for an empty draft.
Forks ([ADR-0092](adr/0092-forks-stored-whole-and-marked-sent-by-personas.md)) are `Documents`
methods too: `getFork`, `tailor`, `putFork`, `discardFork`, `hasForks` and `toSend` take the user,
the Application's Persona and the Application's id (an opaque key personas files Forks under and
never resolves, ADR-0044 rule 4) and ignore strays, Forks of another Persona than the one passed;
`deleteForks(userId, applicationId)` deletes them all, strays included, and
`unmarkSent(userId, applicationId)` clears their `sent_at`. `textsFor` answers, for the
Connector's `get_application`, each kind's text from where `toSend` would send it (the same
`namedFork` and draft rules decide both), with the Fork's pending Suggestions in Suggestion order,
each with whether it fits (`fitsOnce`), read in the same statement as the text (a `json_agg`
subquery), so `fits` compares one moment; `toSend` loads none. `forkKinds(userId, owners)` answers,
in one query, which kinds of Fork each of a list of Applications has (each with its Persona),
ignoring strays and Forks of another user's Persona: the connector passes the Applications
applications' `savedApplications` gave it, already filtered on the user. `tailor` calls `freezeDraft` and
creates the Fork in one personas transaction, replacing a stray of that kind, and answers `{ fork,
tailored }`, `tailored` saying whether this call made it (of two at once, only the one that did). `putFork` and
`discardFork` refuse a Fork marked sent (`ForkSent`). `toSend` answers what a saved Application
would send, the draft's would-be Version number decided by the same rule as `freezeDraft`
(`frozenAs`), and `findSent(userId, id)` resolves a sent Application's recorded id, a Fork's or a
Version's. Applications checks the Application (the user's, saved, with a Persona) before calling
any of them. A Fork's lifecycle is personas' internal `ForkLifecycle` service (`forks.ts`), which
`Documents` and `Suggestions` both go through: `owner` checks the Persona is the user's
(`ForkNotFound` if not); `change` checks the owner, then locks the Fork's row in a transaction of
its own and answers `ForkNotFound` or `ForkSent` before the caller's change runs; `lockApplication`
locks every Fork of an Application, strays included, in `DOCUMENT_KINDS` order; and `end` expires
the locked Forks' Suggestions, then deletes them or marks them sent. It's the only code that
selects `document_forks` `for update` or expires Suggestions, so a new path that ends a Fork can't
skip the expiry or take the locks in another order.

Suggestions ([ADR-0124](adr/0124-decide-suggestions-on-the-server.md)) are the `Suggestions`
service (`suggestions.ts`), in `PersonasServices`. `create(userId, personaId, applicationId, kind,
quotable, items)` locks the Fork's row, checks the cap and each item (`fitsOnce` against the
Fork's text, a `jobQuote` in `quotable` when that's a text; with `null`, any quote is taken as
given and saved with `job_quote_checked` false, ADR-0129), and saves the Suggestions and their pending
records in one transaction; its errors (`TooManySuggestions`, `SuggestionDoesNotFit`,
`JobQuoteNotFound`) are personas' own, since no route returns them yet. Only tests call it until
the Connector does. Its decisions, `list`, `accept`, `acceptAll` and `dismiss`, are what
applications' Suggestion routes call (section 5): each write locks the Fork's row
(`ForkLifecycle.change`), then the Suggestions it decides, then closes their records (`accepted`,
`accepted_all`, `dismissed`) in the same transaction. `discardFork`, `deleteForks`,
`freezeForSend` and `tailor` (over a stray) end a Fork through `ForkLifecycle.end`, which expires
its Suggestions before it's deleted or sent. The rules the
web app shares, `fitsOnce`, `applySuggestion` and `planAcceptAll`, are in the contract's
`personas.ts`.

**Identity** gives the App one layer, `IdentityLive`: its endpoint (`/api/auth-config`), the
`Authorization` middleware every protected group relies on, and Better Auth's `/api/auth/*`
routes, with Better Auth built inside. Its `me` group, behind its own `Authorization`, holds the
signed-in user's settings Better Auth doesn't own: `PUT /api/me/theme` sets the account's Theme
(`users.theme`, null for the default, [ADR-0103](adr/0103-theme-set-through-identitys-own-endpoint.md)),
and `GET` and `PATCH /api/me/preferences` read and change the user's preferences
([ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)): a
`user_preferences` row, one per user at most and none until the first `PATCH`, whose nullable
columns (only `paper_size` so far) `preferences.ts` turns into `Preferences` with each default
filled in (Letter). The `PATCH` is one upsert that sets only the fields its body names, so two tabs
changing different settings never undo each other.
Better Auth returns the Theme with the session's user but refuses it on sign-up and update-user
(`input: false`), so that endpoint is the only way to set it; on the web, `AuthGate` hands the
session's value, undecoded, to the shell as `SignedIn.theme`. One rule decides which sign-in providers are configured,
for both the sign-in page and Better Auth. Better Auth answers its own failures, so identity
reports the unexpected ones (`BetterAuthFailed`) through `ErrorReporter`, like every other
module. The password minimum is part of the identity contract, so the web forms check the same
length the API enforces.

On the web, identity owns the whole session lifecycle, expiry included
([ADR-0032](adr/0032-web-identity-owns-session-expiry.md)). It reads the session in one place,
its session module (`modules/identity/session.ts`): `AuthGate` and `useSetTheme` both go through
it, and only its Better Auth adapter knows the client keeps the session in a store
(`$store.atoms.session`, undocumented and typed `any`), whose value it decodes. The module offers
the session now (the account, or none, and whether a read is running or failed), a re-read, and
`refetchUntil`: read again and answer how the session settled once no read is running (it holds
what was asked for, no one is signed in, or it failed). Better Auth's refetch never fails itself,
and a read it cancels for a newer one (the tab shown again) resolves unwritten, so the module waits
for the last read. Its tests drive it with a fake source standing in for Better Auth's, and run the
adapter against a real client. The shell's `QueryClient` sends every
query or mutation that fails with `Unauthorized` to identity's `sessionEnded()` (and doesn't retry
it); `AuthGate` then clears the query cache, re-checks the session and shows the sign-in page with
"You were signed out. Sign in again.". No feature module handles a 401: a Draft's autosave
(personas' `draft.ts`), which isn't a `useMutation`, runs each save as a mutation of the same
cache so the rule reaches it too, and stops autosaving on `Unauthorized`. The shell also decides
which mutation errors reach the snackbar: those of mutations that opt in, except `Unauthorized`.
The shell reaches the snackbar from outside React through `createSnackbars()` (Base UI's toast
manager). Signing out shows the sign-in page only once the server confirms it; a failed sign-out
stays signed in with an error.

**Email** gives the App one layer too, `EmailLive(env, log)`: the `Mailer` identity and support
send through. Inside, it reads its sending limits (the per-address and per-day caps,
`EMAIL_LIMIT_PER_ADDRESS` and `EMAIL_LIMIT_PER_DAY`) and picks its transport (Resend when
configured, otherwise the log), so a new limit or email kind never touches `server.ts`. The
email kinds (password reset, verification, user report) are one `EmailKind` schema; limits are
counted per kind, per address. User reports all go to the owner's one address, so their
per-address limit is `REPORT_LIMIT_PER_DAY` instead. The App provides the `Database` it shares,
and tests swap the transport through `AppOptions.emailTransport`.

Identity's emails (reset and verification links) are sent after Better Auth answers, not before:
only some answers send one (a reset for an existing account, a sign-up for a new address), so
waiting for the send would make those slower and say whether the account exists. `BetterAuth.layer`
starts the send and returns; the send logs and reports its own failures, and the App waits for
sends in flight before it closes the database. Tests wait for them through
`AppOptions.onBackgroundSend`: `setupTestApp`'s `settled()`, which `takeEmail` and `reset()` call.

**Support** gives the App `SupportLive(env, log)`: "Report a problem"
([ADR-0038](adr/0038-user-problem-reports.md)). `POST /api/reports` is public, behind identity's
`OptionalSession` middleware, which provides a `Viewer` (the user, or none) and never fails, so a
signed-in report is linked to the account from the session. It stores the report in
`user_reports`, then, best effort, opens a GitHub issue with safe context only (report id, page
path, release, time, browser family; labels `bug` and `user-report`, never `ready`) and emails the
owner the full report with the issue's link. A failure in either is logged and reported, and the
user still gets the confirmation. Without the GitHub App (`GITHUB_ISSUES_APP_ID`,
`GITHUB_ISSUES_INSTALLATION_ID`, `GITHUB_ISSUES_PRIVATE_KEY`) the issue is skipped with a log
line; without `REPORTS_EMAIL` the email is. Tests swap the GitHub client through
`AppOptions.githubIssues`. On the web, the shell offers it in the account menu when signed in
(`useReportProblem`, reply email pre-filled with the account's, focus back on the account button
when it closes) and, when not, as a `ReportProblem` button at the bottom of the signed-out Frame's
card, under the sign-in and password-reset pages and the loading state (through `AuthGate`'s
`frame`). A report also carries `diagnostics` that
`shared/diagnostics.ts` keeps in memory: the latest 20 API requests (method, path, status; the
typed client's and Better Auth's), the latest 5 uncaught errors, the window size, the Mode and the
Theme (read from `<html>`'s `data-mode` and `data-theme`, the Theme only when the contract's
`Theme` decodes it; [ADR-0041](adr/0041-factory-reads-user-reports.md)). They're private like the description and
go in the owner's email.

`GET /api/factory/reports/:id` is for the factory's implementer only
([ADR-0041](adr/0041-factory-reads-user-reports.md)): with `Authorization: Bearer
<FACTORY_REPORTS_TOKEN>` it returns one report under 30 days old, its description and
diagnostics but never who sent it; anything else is a 401.

**The App** (`server.ts`) is the one module that knows every other. Callers pass `{ env, log }`
and pick one of two adapters: `serveApp` (a Node server, for production) or `appWebHandler`
(in-process, for tests). Inside, it creates both database pools from `DATABASE_URL` (Effect's for
the modules, the Promise one Better Auth needs) so they can't point at different databases,
starts Sentry, wraps everything in logging and error reporting, and on stop closes the pools and
flushes Sentry. `test/app-lifecycle.test.ts` checks that no connection outlives it.

Each module's `index.ts` is its public interface, and its tests sit next to it. A future split
moves a module folder and its tables out, and gives the remaining modules a second adapter at
the seam: for identity, the `Authorization` middleware would ask the identity service instead
of Better Auth in-process. Foreign keys to identity's `users` (from `applications`, `skills` and `personas`)
are the one place a module reaches into another's tables, and would go with that split
([ADR-0044](adr/0044-links-between-modules.md)).

## 4. Data model

```mermaid
erDiagram
  users ||--o{ applications : owns
  applications ||--o{ rounds : has
  rounds ||--o{ prep_tasks : "prepares with"
  users ||--o{ skills : practices
  users ||--o{ personas : "applies as"
  personas ||--o{ persona_skills : needs
  skills ||--o{ persona_skills : "needed by"
  personas ||--o{ persona_archetypes : "based on"
  personas ||--o{ persona_hidden_skills : hides
  users ||--o{ exercises : "practices with"
  personas ||--o{ documents : holds
  personas ||--o{ document_versions : "frozen as"
  personas ||--o{ document_forks : "tailored as"
  document_versions ||--o{ document_forks : "copied to"
  document_forks ||--o{ suggestions : "proposed for"
  users ||--o{ suggestion_records : "keeps"
  users ||--o| user_preferences : "prefers"
  users ||--o{ sessions : has
  users ||--o{ accounts : "signs in with"
  users ||--o{ oauth_consents : "allows"
  users ||--o{ oauth_refresh_tokens : "holds"
  users ||--o{ oauth_access_tokens : "holds"
  oauth_clients ||--o{ oauth_consents : "allowed by"
  oauth_clients ||--o{ oauth_refresh_tokens : "issued"
  oauth_clients ||--o{ oauth_access_tokens : "issued"
  oauth_refresh_tokens ||--o{ oauth_access_tokens : "refreshed into"
  users {
    text id PK
    text email "UNIQUE"
    text name
    boolean email_verified
    text theme "nullable: null is the default Theme"
  }
  user_preferences {
    text user_id PK "FK to users, cascade"
    text paper_size "nullable, letter | a4: null is Letter"
  }
  sessions {
    text id PK
    text token "UNIQUE, in the httpOnly cookie"
    text user_id FK
    timestamptz expires_at
  }
  accounts {
    text id PK
    text user_id FK
    text provider_id "credential | github | google"
    text password "scrypt hash, credential only"
  }
  verifications {
    text id PK
    text identifier "e.g. reset-password token"
    timestamptz expires_at
  }
  oauth_clients {
    text id PK
    text client_id "UNIQUE, a CIMD URL"
    text name "from its metadata document"
    text[] redirect_uris
  }
  oauth_consents {
    text id PK
    text client_id FK
    text user_id FK
    text[] scopes
  }
  oauth_refresh_tokens {
    text id PK
    text token "UNIQUE, SHA-256 hash"
    text client_id FK
    text user_id FK
    timestamptz expires_at "30 days"
    timestamptz revoked "set when rotated"
  }
  oauth_access_tokens {
    text id PK
    text token "UNIQUE, SHA-256 hash"
    text client_id FK
    text user_id FK
    text refresh_id FK
    timestamptz expires_at "an hour"
  }
  applications {
    uuid id PK "gen_random_uuid()"
    text user_id FK "NOT NULL, ON DELETE CASCADE"
    text company "NOT NULL"
    text job_title "NOT NULL"
    text job_url "nullable"
    application_status status "NOT NULL DEFAULT 'applied'"
    timestamptz applied_at "when it was sent; null while saved; DEFAULT now()"
    uuid persona_id "nullable, a Persona's id, no FK"
    uuid sent_resume_id "nullable, a Version's or a Fork's id, no FK"
    uuid sent_cover_letter_id "nullable, a Version's or a Fork's id, no FK"
    text job_description "nullable, at most 20,000 characters"
    boolean job_description_by_claude "NOT NULL DEFAULT false"
    timestamptz created_at
    timestamptz updated_at "bumped on every update"
  }
  rounds {
    uuid id PK "gen_random_uuid()"
    uuid application_id FK "NOT NULL, ON DELETE CASCADE"
    interview_type interview_type "NOT NULL"
    text_array tags "NOT NULL DEFAULT '{}', at most 10"
    timestamptz starts_at "nullable: when a scheduled Round starts"
    integer duration_minutes "nullable, 5-480, only with starts_at"
    date due_on "nullable: a take-home's due date, never with starts_at"
    smallint self_rating "nullable, 1-5"
    text rating_note "nullable, at most 2000 characters"
    round_outcome outcome "NOT NULL DEFAULT 'pending'"
    boolean outcome_set_by_user "NOT NULL DEFAULT false"
    text prep_notes "nullable, at most 10000 characters"
    timestamptz created_at "orders the undated ones"
    timestamptz updated_at
  }
  prep_tasks {
    uuid id PK "gen_random_uuid()"
    uuid round_id FK "NOT NULL, ON DELETE CASCADE"
    text title "NOT NULL, 1-200 characters"
    uuid skill_id "nullable, a Skill's id, no FK"
    integer position "NOT NULL; UNIQUE (round_id, position)"
    timestamptz completed_at "nullable: when it was done"
    timestamptz created_at
    timestamptz updated_at
  }
  skills {
    uuid id PK "gen_random_uuid()"
    text user_id FK "NOT NULL, ON DELETE CASCADE"
    text name "NOT NULL, 1-80 characters; UNIQUE (user_id, lower(name))"
    timestamptz archived_at "nullable: when it was archived"
    timestamptz created_at
    timestamptz updated_at
  }
  personas {
    uuid id PK "gen_random_uuid()"
    text user_id FK "NOT NULL, ON DELETE CASCADE"
    text name "NOT NULL, 1-80 characters; UNIQUE (user_id, lower(name))"
    timestamptz archived_at "nullable: when it was archived"
    timestamptz created_at
    timestamptz updated_at
  }
  persona_skills {
    uuid persona_id PK, FK "ON DELETE CASCADE"
    uuid skill_id PK, FK "ON DELETE CASCADE"
    timestamptz created_at
  }
  persona_archetypes {
    uuid persona_id PK, FK "ON DELETE CASCADE"
    uuid archetype_id PK "an Archetype in the files: a plain id"
  }
  persona_hidden_skills {
    uuid persona_id PK, FK "ON DELETE CASCADE"
    uuid skill_id PK "an inherited Skill or subskill: a plain id"
  }
  exercises {
    uuid id PK "gen_random_uuid()"
    text user_id FK "NOT NULL, ON DELETE CASCADE; INDEX (user_id, created_at)"
    text title "NOT NULL, 1-200 characters"
    text link "nullable, 1-2000 characters, http(s)"
    text note "nullable, 1-2000 characters"
    uuid_array skill_ids "NOT NULL, 1-3 Skills or subskills: plain ids"
    timestamptz archived_at "nullable: when it was archived"
    timestamptz created_at "orders the list"
    timestamptz updated_at
  }
  documents {
    uuid persona_id PK, FK "ON DELETE CASCADE"
    document_kind kind PK "resume | cover-letter"
    text text "NOT NULL, at most 50000 characters"
    integer revision "NOT NULL, from 1"
    timestamptz created_at
    timestamptz updated_at "when the draft was last saved"
  }
  document_versions {
    uuid id PK "gen_random_uuid()"
    uuid persona_id FK "NOT NULL, ON DELETE CASCADE"
    document_kind kind "NOT NULL"
    integer number "NOT NULL, from 1; UNIQUE (persona_id, kind, number)"
    text label "nullable, 1-80 characters"
    text text "NOT NULL, 1-50000 characters"
    timestamptz created_at
  }
  document_forks {
    uuid id PK "gen_random_uuid()"
    uuid application_id "NOT NULL, an Application's id, no FK; UNIQUE (application_id, kind)"
    uuid persona_id FK "NOT NULL, ON DELETE CASCADE"
    uuid version_id FK "NOT NULL, the Version it came from"
    document_kind kind "NOT NULL"
    text text "NOT NULL, at most 50000 characters"
    integer revision "NOT NULL, from 1"
    timestamptz sent_at "nullable: when it was sent"
    timestamptz created_at
    timestamptz updated_at
  }
  suggestions {
    uuid id PK "gen_random_uuid()"
    uuid fork_id FK "NOT NULL, ON DELETE CASCADE, indexed"
    text passage "NOT NULL, 1-2000 characters"
    text replacement "NOT NULL, at most 2000 characters"
    text reason "NOT NULL, 1-500 characters"
    text job_quote "nullable, 1-500 characters"
    boolean new_claim "NOT NULL"
    smallint ordinal "NOT NULL, from 0: its place in its call"
    uuid replaced_id "nullable, no FK: the Suggestion it replaced"
    text replaced_passage "nullable: what that one quoted"
    text replaced_replacement "nullable: what that one proposed"
    boolean job_quote_checked "NOT NULL DEFAULT true"
    timestamptz created_at
  }
  suggestion_records {
    uuid id PK "its Suggestion's id, no FK"
    text user_id FK "NOT NULL, ON DELETE CASCADE"
    document_kind kind "NOT NULL"
    boolean new_claim "NOT NULL"
    boolean quoted_job "NOT NULL"
    integer passage_length "NOT NULL"
    integer replacement_length "NOT NULL"
    timestamptz created_at "NOT NULL, its Suggestion's"
    suggestion_outcome outcome "nullable: null while pending"
    timestamptz decided_at "nullable: null while pending; INDEX (user_id, decided_at)"
  }
  user_reports {
    uuid id PK "gen_random_uuid()"
    text description "NOT NULL, private"
    text reply_email "nullable, private"
    text user_id "nullable, no FK"
    text page_path "NOT NULL, no query string"
    text release "NOT NULL"
    text user_agent "nullable"
    jsonb diagnostics "nullable, private: requests and errors the browser saw"
    text client_key "HMAC of the client address"
    timestamptz issue_requested_at "claimed one of the day's issues"
    text issue_url "nullable"
    timestamptz created_at
  }
```

- **Tenant isolation:** every `applications` query filters on `user_id` from the session. Another
  user's ids return 404, never 403, so the API doesn't confirm they exist. Tested in
  `apps/api/src/modules/identity/identity.test.ts`.
- `users`, `sessions`, `accounts` and `verifications` are shaped by Better Auth
  ([ADR-0011](adr/0011-authentication.md)). One user can have several `accounts` (a password plus
  GitHub, say), which is how account linking works.
- The `oauth_*` tables are shaped by Better Auth's OAuth provider at 1.7.30, transcribed into
  identity's `schema.ts` ([ADR-0097](adr/0097-oauth-authorization-server-for-the-connector.md)).
  Three more are left out of the diagram: `oauth_resources` (the one resource, `<origin>/mcp`,
  seeded by the plugin once per process, so tests never truncate it), `oauth_client_resources`
  (each client's link to it) and `oauth_client_assertions` (unused: CIMD clients are public).
  Tokens are stored only as hashes. They reference `sessions` with `ON DELETE SET NULL`, so a
  connection outlives the browser session it was made in; Disconnect deletes the user's consent
  and tokens for that client in one transaction.
- `user_preferences` is identity's own, not Better Auth's
  ([ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)): one row per
  user at most, keyed by `user_id` and deleted with the user. Nothing creates a row but the first
  `PATCH /api/me/preferences`, so no backfill and no change to sign-up. Each setting is a nullable
  column whose null is its default: `paper_size` is `letter` or `a4` (a check constraint), null
  being Letter. A later setting is another such column, never a new table or endpoint.
- `application_status` is a Postgres enum: `saved → applied → interviewing → offer → accepted`,
  plus the terminal states `rejected` and `withdrawn`. Transitions aren't enforced
  ([ADR-0006](adr/0006-status-enum-and-dates.md)). `saved` is a posting not yet sent. The enum
  is made from the contract's `APPLICATION_STATUSES`, so the database and the API share one list.
  `screening` was folded into `interviewing` and then dropped from the enum, over three releases
  ([ADR-0045](adr/0045-saved-status-and-applied-date.md)).
- `applied_at` is when the application was sent, set by the server from Postgres's clock: on
  insert by its default (null for a `saved` one), and on a status change if it was still null.
  An update that sends a saved one may give an `appliedAt`, the day the user says it was sent
  ("I already applied"); it's stored as the earlier of that and Postgres's clock, and ignored
  when the row the update locks was already sent
  ([ADR-0130](adr/0130-let-the-user-date-an-application-sent-earlier.md)). Moving back to `saved`
  clears it. Rows from before it was added were backfilled from `created_at` (ADR-0045).
- `persona_id` names the Persona an Application is made as, one of personas' `personas`, by a plain
  id with no foreign key ([ADR-0044](adr/0044-links-between-modules.md)), checked through
  `Personas.findOwned` before it's stored. Nullable: none, and every Application from before it.
- `sent_resume_id` and `sent_cover_letter_id` name the resume and cover letter an Application was
  sent with: its Fork of that kind (personas' `document_forks`) or, without one, the Version of its
  Persona's Document (`document_versions`), by plain ids with no foreign key (ADR-0044); one column
  holds either, and only personas tells which
  ([ADR-0092](adr/0092-forks-stored-whole-and-marked-sent-by-personas.md)). Set through
  `Documents.freezeForSend` by the create or update that sends it (any status but `saved`, where
  `applied_at` is set), only if the row is still `saved` when the update's transaction reads it;
  kept while it moves between sent statuses or changes Persona; cleared when it moves back to
  `saved`, after personas unmarks its Forks. Null for an empty Document, no Persona, and every
  Application sent before them (not backfilled).
- `job_description` is the Application's Job description (`GLOSSARY.md`): the posting's text the
  user pasted or their Claude saved, trimmed, or null for none (an empty save stores null). Check
  `applications_job_description_check`, `char_length(job_description) <= 20000`
  (`MAX_JOB_DESCRIPTION`), added by its own post-deploy migration (ADR-0073). Saved only through
  `job-description.ts` (`saveJobDescription`, and `saveJobDescriptionByClaude` for the Connector),
  and read there (`readJobDescription`), by the Connector's reads in `connector-reads.ts`, and by
  Fork access's `find` in `fork-access.ts`, which selects it on every Fork route for
  `forkToSuggest` to return as `quotable`; every query that
  answers an Application selects `applicationColumns` in `handlers.ts`, its own columns without
  this one, so the list never carries it. A save always bumps `updated_at`.
- `job_description_by_claude` is whether the Job description is one the user's Claude saved
  through the Connector's `save_job_description`
  ([ADR-0129](adr/0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md)),
  set only in `job-description.ts`: true by `saveJobDescriptionByClaude`, whose one `update`
  matches the user, the id, `saved` status and a null `job_description`, so it only fills a
  blank; false by the user's own save or clear. Defaulted false, so the release before it still
  inserts. A quote is never checked against Claude's text.
- Index `applications_user_id_updated_at_idx (user_id, updated_at DESC)` serves the only list
  query: one user's applications, newest first.
- A user has at most 1,000 applications (`MAX_APPLICATIONS`); deleting one makes room. A create
  counts and inserts under a per-user advisory lock keyed for applications, so two at once can't
  both pass the limit.
- `rounds` are an application's interviews (`GLOSSARY.md`), in the applications module: an
  application owns its Rounds, and they're deleted with it. They have no `user_id`: every query
  reaches them through an application filtered on the session's user, so another user's are a
  404 like their applications. `interview_type` is a Postgres enum made from the contract's
  `INTERVIEW_TYPES` (`interview-types.ts`: recruiter screen, hiring manager, coding, algorithms,
  low-level design, system design, behavioral, take-home, presentation, other). Algorithms and
  low-level design shipped in two releases, read first and saved second
  ([ADR-0137](adr/0137-ship-a-new-enum-value-in-two-releases.md)): every type can now be saved,
  and Add round lists all ten. `PUT /api/applications/:id/rounds/:roundId` (`updateRound`)
  replaces a Round's Interview type, Skills and schedule together: the type is required, what else
  isn't sent is cleared, and its Outcome, Self-rating, Tags and Prep stay, whatever the type
  becomes. The older `PUT …/schedule` stays for tabs opened before it; roadmap step 12 removes it.
  `skill_ids` (`uuid[]`, not null, default `'{}'`) holds the Skills a Round tests, as sent and in
  that order, at most 10 (`MAX_ROUND_SKILLS`, kept by the contract alone, as Tags' limit is).
  They're personas' Skills, subskills or inherited ones, plain ids with no foreign key
  (ADR-0044): `createRound` and `updateRound` resolve them with `Skills.resolve` before the
  transaction and pass them through `checkNamedSkills` inside it, with the ids the locked Round
  holds as `already`, so an id it names already may stay, archived or unknown since
  ([ADR-0138](adr/0138-how-inherited-skills-resolve-match-and-hide.md)). Of a whole Skill sent with some of
  its subskills, the subskills are dropped, matched by `parentId` to the Skill's node id. The
  server never adds a Skill of its own, and the Agenda doesn't carry them. Adding the first Round of an `applied` application moves it to
  `interviewing`, in the same transaction, holding the application's row; any other status stays.
  A Round's schedule is `starts_at` (an instant) with an optional `duration_minutes`, or `due_on`
  (a calendar date with no time zone), or none of them (not scheduled yet)
  ([ADR-0054](adr/0054-round-schedule.md)). Check constraints
  `rounds_start_or_due_check` and `rounds_duration_check` hold the same rules as the contract:
  never a start and a due date together, and a duration (5–480 minutes) only with a start.
  Index `rounds_application_id_created_at_idx` serves the list: one application's Rounds, sorted
  in the query with dated ones first by `coalesce(starts_at, due_on at 00:00 UTC)`, then the
  undated ones by `created_at` (an application has a handful of Rounds). The web app orders them
  again by the user's own day, which the API can't know. `tags` holds the Round's Tags in the
  order they were added: trimmed, 1–40 characters, at most 10, none the same as another ignoring
  case. The handlers keep those rules in a transaction holding the Round's row
  ([ADR-0055](adr/0055-round-tags-as-a-text-array.md)). `self_rating` (1 went badly, 5 went well)
  and `rating_note` (what went wrong, up to 2000 characters) are the user's Self-rating, each
  optional, replaced together and never inferred ([ADR-0056](adr/0056-round-self-rating.md)).
  Check constraints `rounds_self_rating_check` and `rounds_rating_note_check` hold the same
  bounds as the contract; a blank note is stored as null. `outcome` is the Round's Outcome, a
  Postgres enum `round_outcome` made from the contract's `OUTCOMES` (pending, passed, failed,
  unknown), pending until set; `outcome_set_by_user` records that the user set it, so a later
  inferred Outcome never overrides theirs ([ADR-0059](adr/0059-round-outcome.md)). Adding a
  Round passes the pending Rounds before it that are finished or not scheduled
  ([ADR-0133](adr/0133-pass-only-rounds-that-could-have-happened.md)), and a change to `rejected` fails the latest pending
  ones of one day, each in the transaction that makes the change; a passed or failed Outcome with
  the flag unset is an inferred one ([ADR-0061](adr/0061-inferred-round-outcomes.md)).
  `prep_notes` are the user's Prep notes, null when blank, at most 10,000 characters
  (`rounds_prep_notes_check`). An application has at most 50 Rounds (`MAX_ROUNDS`), counted
  holding its row.
- `prep_tasks` are a Round's prep tasks (`GLOSSARY.md`), in the applications module: at most 50 per
  Round, deleted with it (and so with its application). Like Rounds they have no `user_id`: every
  query reaches them through a Round of an application the user owns. `position` keeps them in the
  order they were added, one past the last, set under the Round's row lock; the unique index
  `prep_tasks_round_id_position_key` serves reading a Round's tasks, or a few Rounds' at once.
  `skill_id` names one of personas' Skills by a plain id with no foreign key
  ([ADR-0044](adr/0044-links-between-modules.md)), resolved through `Skills.resolve` and checked
  with `checkNamedSkills` before it's stored. `completed_at` is when it was done, null while it isn't; marking a done task done keeps it.
- `skills` is the skill library, in the personas module: each user's Skills and subskills
  (`GLOSSARY.md`), at most 500 together, archived ones included. `parent_id` is the Skill a
  subskill is under, null for a top-level one: a plain id with no foreign key, since it may name
  an inherited Skill in the Archetype files (ADR-0138), and it never changes. Two names that differ only
  in case are one Skill in one place: the partial unique indexes `skills_user_id_top_name_key` on
  `(user_id, lower(name))` where `parent_id` is null and `skills_user_id_parent_id_name_key` on
  `(user_id, parent_id, lower(name))` where it isn't decide that, and the contract trims names
  before they arrive. The plain index `skills_user_id_idx` serves the list, the tree and the count,
  which partial indexes can't. Adding and renaming take a per-user advisory lock, so two requests
  at once can't both pass the limit or take one name. Skills are never deleted while the account exists, since prep
  tasks name them by a plain id ([ADR-0044](adr/0044-links-between-modules.md)); `archived_at`
  hides one from pickers, and the foreign key to `users` deletes them with the account.
  `stands_for` is the inherited Skill or subskill one stands for, when the user said they're the
  same (ADR-0138's Matching), null for none: a plain id of an item in the Archetype files, so one
  the files don't have does nothing. The two are then one node of the Skill tree. The partial
  unique index `skills_user_id_stands_for_key` on `(user_id, stands_for)` where it isn't null, a
  post-deploy migration, keeps it to one of the user's Skills per inherited one; per user, since
  inherited ids are the same for everyone. Matching or undoing a match rewrites nothing that names
  either id.
- `personas` are a user's Personas (`GLOSSARY.md`), in the personas module, shaped like `skills`:
  names of 1–80 characters, one per name ignoring case through the unique index
  `personas_user_id_name_key` on `(user_id, lower(name))` (the same `nameKey` expression as
  `skills`'), at most 20 per user, archived ones included. Never deleted while the account exists,
  since Applications name them by a plain id; `archived_at` hides one from pickers.
- `persona_skills` links a Persona to the Skills it needs, at most 50 per Persona. Both sides are
  personas' own tables, so both are real foreign keys, cascading; the primary key
  `(persona_id, skill_id)` serves reading a Persona's Skills, and `persona_skills_skill_id_idx`
  the foreign key from `skills`. Changing Personas or their Skills takes a per-user advisory lock
  keyed for personas, like Skills', so two requests at once can't pass a limit or take one name.
- `persona_archetypes` are the Archetypes each Persona is based on, and `persona_hidden_skills`
  the inherited Skills and subskills it hides
  ([ADR-0134](adr/0134-personas-inherit-from-archetypes.md), ADR-0138), in the personas module.
  Each has both its columns as its primary key, which serves reading a Persona's rows;
  `persona_id` is a real foreign key to `personas`, cascading, and `archetype_id` and `skill_id`
  are plain ids of items in the Archetype files, so one the files no longer have is kept and does
  nothing. A hide is kept when the Persona stops using the Archetype that holds it, and applies
  again if it's based on it again. Changing either takes the personas lock and then the skills
  lock, so the tree it compares before and after (`LosesOwnItems`), and the user's Exercises, can't
  change in between. Existing Personas are based on none.
- `exercises` are the user's own Exercises (`GLOSSARY.md`), in the personas module: a title of
  1–200 characters, an optional http(s) link of up to 2,000, an optional note of up to 2,000 (kept
  as sent, null when blank), each held by a check, and one to three Skills or subskills in
  `skill_ids`, a `uuid[]` of plain ids of the user's own or the Archetype files' items (ADR-0138),
  from any Skill. The number of ids is kept by the contract alone, as a Round's Tags are. At most
  500 per user (`MAX_EXERCISES`), archived ones included; titles needn't be unique. Never deleted
  while the account exists: `archived_at` marks one archived, and the foreign key to `users`
  deletes them with the account. The index `exercises_user_id_created_at_idx` serves the list, in
  the order they were added, and the count. Adding or changing one takes the skills lock and
  reads the Skill tree inside it, so a hide, an archive or another save can't come in between.
  The Archetype files' Exercises aren't stored: they're read from the files.
- `documents` are a Persona's Documents (`GLOSSARY.md`), in the personas module: one draft per
  Persona and `document_kind` (a Postgres enum made from the contract's `DOCUMENT_KINDS`, the
  primary key's second column). A row is written only on the first save, at revision 1; until
  then the Document reads as the empty draft at revision 0. `documents_text_check` holds the
  contract's 50,000-character limit (`MAX_DOCUMENT_TEXT`). `persona_id` is a real foreign key to
  personas' own `personas`, cascading, so Documents go with the account.
- `document_versions` are a Document's Versions (`GLOSSARY.md`), in the personas module: its draft
  frozen, numbered from 1 per Persona and kind. The unique index
  `document_versions_persona_id_kind_number_key` keeps one Version per number, and serves the list
  (newest first) and finding the latest. A new one is numbered while the Document's row is held
  `for update`, so two at once get consecutive numbers. Never changed or deleted while the Persona
  exists; `persona_id` is a real foreign key to `personas`, cascading, so they go with the account.
  Check constraints hold the label (1–80 characters, null for none) and the text (never empty, at
  most 50,000 characters). A user has at most 500 Versions (`MAX_VERSIONS`) across all their
  Personas and both kinds; freezing a draft equal to the latest Version reuses it, so it's never
  refused. Every transaction that may create one (saving a version, sending, tailoring) first
  takes a per-user advisory lock keyed for Versions, before any row lock, then counts.
- `document_forks` are Forks (`GLOSSARY.md`), in the personas module: an Application's own copy of
  a Version of its Persona's resume or cover letter, stored whole
  ([ADR-0092](adr/0092-forks-stored-whole-and-marked-sent-by-personas.md)). `application_id` is an
  opaque owner key with no foreign key (ADR-0044 rule 4): personas files and finds Forks by it and
  never resolves it, and applications deletes an Application's Forks right after the Application.
  Whose a Fork is goes through `persona_id`, a real foreign key to `personas`, cascading;
  `version_id` is the Version it came from. The unique index
  `document_forks_application_id_kind_key` keeps one per Application and kind, so two tailorings at
  once create one. `revision` counts saves as a draft's does (`document_forks_revision_check`),
  and `document_forks_text_check` holds the 50,000-character limit. `sent_at` is null until it's
  sent with its Application, set by `freezeForSend` and cleared when the Application moves back to
  `saved`; while it's set, the Fork can't be edited or discarded (`ForkSent`), and marking doesn't
  move `updated_at`, the time of its last save. A Fork whose Persona isn't its Application's (a
  Persona change racing a tailoring) is a stray: lookups ignore it, sending neither marks nor
  records it, and tailoring that kind replaces it.
- `suggestions` are Suggestions (`GLOSSARY.md`), in the personas module: edits the user's Claude
  proposes to a Fork, pending until decided or expired
  ([ADR-0124](adr/0124-decide-suggestions-on-the-server.md)). `fork_id` is a real foreign key to
  `document_forks`, cascading, indexed. `ordinal` is its place in the call that made it, and
  Suggestion order is `created_at`, `ordinal`, `id`. Check constraints hold the contract's
  `NewSuggestion` limits (passage 1–2,000 characters, replacement up to 2,000, reason 1–500, job
  quote 1–500); a Fork holds at most 10 pending on a resume, 5 on a cover letter
  (`MAX_PENDING_SUGGESTIONS`), checked under the Fork's row lock. One that replaced a pending
  Suggestion ([ADR-0129](adr/0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md))
  keeps that one's id (no foreign key: it's deleted), passage and replacement in `replaced_id`,
  `replaced_passage` and `replaced_replacement`, all null otherwise; only `Suggestions.create`
  writes them, all set or all null, with no check constraint. `job_quote_checked` is false for one
  saved with a `jobQuote` while `forkToSuggest`'s `quotable` was null (no Job description, or only
  Claude's: ADR-0129), true for every other; nothing changes it after, and it's defaulted true so
  the release before it still inserts.
- `suggestion_records` keep one row per Suggestion, written with it and holding none of its text:
  its kind, whether it was a new claim and quoted the Job description, its passage's and
  replacement's lengths, when it was made and, once it leaves, its `suggestion_outcome`
  (`accepted`, `accepted_all`, `dismissed`, `expired`, `replaced`) and `decided_at`, null together while it's
  pending (`suggestion_records_decided_check`). Its `id` is its Suggestion's with no foreign key,
  so it outlives the Suggestion, the Fork and the Application; `user_id` goes with the account.
  Sending, Discard, deleting the Application and tailoring over a stray delete the Fork's
  Suggestions through one entry point, personas' `ForkLifecycle.end`, which closes exactly their records
  `expired` in the same transaction. A user keeps at most 20,000 decided records: making
  Suggestions deletes the oldest past that (`MAX_SUGGESTION_RECORDS`), served by the index on
  `(user_id, decided_at)`. Every transaction writing either table locks the Fork's row first, then
  `suggestions`, then `suggestion_records`, several Forks in `DOCUMENT_KINDS` order; only the cap's
  delete skips the Fork's lock, selecting `for update skip locked`.
- `user_reports` holds problem reports ([ADR-0038](adr/0038-user-problem-reports.md)). Its
  `user_id` has no foreign key (a module queries only its own tables, and a report outlives the
  account). The description and reply email never leave the database except in the owner's
  email. Indexes on `(client_key, created_at)` and `issue_requested_at` serve the hourly and daily
  limits.
- Source of truth: each module's `schema.ts` (`apps/api/src/modules/*/schema.ts`): identity owns
  the auth and `oauth_*` tables, applications `applications`, `rounds` and `prep_tasks`, personas `skills`, `personas`, `persona_skills`, `persona_archetypes`, `persona_hidden_skills`, `exercises`, `documents`, `document_versions`, `document_forks`, `suggestions` and `suggestion_records`, email `email_sends`, support `user_reports`. One database and one migrations
  folder. Migrations are generated into `apps/api/drizzle/`,
  one folder each (`<timestamp>_<name>/migration.sql` + `snapshot.json`, Drizzle 1.0's layout)
  ([ADR-0004](adr/0004-drizzle-orm-and-migrations.md), [ADR-0022](adr/0022-effect-for-the-api.md)).

## 5. API

All routes are JSON under `/api`. The server is the Effect `HttpApi` definition in
`@roundtable/contract` ([ADR-0022](adr/0022-effect-for-the-api.md)): requests are decoded by its
schemas before any handler runs, a failed decode is a 400 RFC 9457 problem
(`application/problem+json`) naming each invalid value and why, and responses are encoded
through their schemas, so columns not in them (`userId`) never leave the server. Better Auth's
routes are mounted beside it. The web app calls the API through the client generated from the
same definition (`@roundtable/contract/client`): request bodies are encoded and checked before
they're sent, so invalid input fails in the browser with the server's own message; responses
are decoded (dates become `Date`s), so a contract mismatch fails at the boundary instead of deep
in the UI; and the contract's errors become messages for the user (`ApplicationNotFound`), or,
for `Unauthorized`, a return to the sign-in page (see Identity above). `client.test.ts` runs that client against the real server. The client costs about
40 KB gzipped of the web bundle (115 → 155 KB). Job URLs must be `http(s)`: the web app renders them as links, so `javascript:` or `data:` URLs
are rejected at the API rather than left to React and the CSP.

**The Connector's OAuth server** ([ADR-0097](adr/0097-oauth-authorization-server-for-the-connector.md);
spike findings in [research](research/2026-12-connector-spike.md)) is Better Auth's `mcp()` and
`cimd()` plugins, in identity's `oauth-server.ts`, so its endpoints are Better Auth's under
`/api/auth/oauth2/*` (authorize, consent, token, revoke). Its discovery documents are served at the
root, outside `/api`, where MCP clients look for them. It issues an hour's opaque access token
(scope `connector`, resource `<origin>/mcp`) and a 30-day refresh token (`offline_access`) that
rotates on every use; a replaced one is answered the same tokens again for 30 seconds, then
refused. Clients are Client ID Metadata Documents: only claude.ai's id, plus any in
`CONNECTOR_EXTRA_CLIENT_IDS`, is accepted, checked before its document is fetched. Dynamic
Client Registration is off, the provider's session-authenticated client endpoints
(`create-client`, `update-client` and the rest) refuse every user (`clientPrivileges`), and a
before-hook refuses `/oauth2/authorize`, GET or POST, for any client id off the allowlist, a stored one included. Signed out, `/authorize` sends the browser to `/connect` with a signed
request, which the web app keeps through sign-in (email, social, or sign-up and its confirmation
link) and sends back with consent. Signing out of Roundtable doesn't disconnect an app, and
claude.ai sends no revoke when the user removes the connector there: the account page's
Disconnect is how access ends.

**The Connector's MCP server** ([ADR-0096](adr/0096-ai-through-the-users-own-claude.md)) is the
connector module's Effect `McpServer` at `/mcp`, mounted in `server.ts` beside the HttpApi rather
than in the contract: nothing in the browser calls it. It speaks MCP 2026-07-28 (stateless) and
2025-11-25, 2025-06-18 and 2025-03-26 (sessions). Every request, `initialize` included, goes
through identity's `RequireConnectorToken`: the bearer's SHA-256 is looked up in
`oauth_access_tokens` on each call (live, unrevoked, scope `connector`, resource `<origin>/mcp`),
so Disconnect ends it at once; without one the answer is a 401 whose `WWW-Authenticate` points to
the protected resource metadata, which is how a client starts sign-in. Then the per-user limit: 60
requests a minute (a sliding window per user, every request counted), counted in the API
process's memory, past which the answer is a 429 with `Retry-After` and a `Connector rate
limited` log line with the user's id. The older protocols' sessions are kept in memory too, at
most 200 for all users together (`MAX_MCP_SESSIONS`): each holds its `initialize` request, up to
the body limit, so the cap bounds them at about 50 MB. Past it, the least recently used idle
session goes and its client initializes again. Each user may open at most 10 sessions in any 10
minutes (`MCP_NEW_SESSIONS_PER_TEN_MINUTES`, a second sliding window counting each `initialize`
that opens one: no `Mcp-Session-Id`, and no protocol version claimed in its `_meta`, whatever its
`MCP-Protocol-Version` header says), past which it's a 429 too; a client opens one and reuses it.
That slows how fast one user (a looping client, or someone hostile) fills the 200, not how many
they hold, since a session stays until it's evicted: one user alone fills them in about 200
minutes, after which each session they open evicts the least recently used idle one, whoever's.
The cost to others is a new `initialize`, no data or access. Subscriptions (the stateless protocol's `subscriptions/listen`, a stream with no
end) are off: the tools never change, so there's nothing to listen for. Its tools act for the token's user alone:

- `list_applications`: the user's saved Applications, most recently updated first, as
  `{ applications: [{ id, company, role, persona, hasJobDescription, forks: { resume, 'cover-letter' } }] }`.
  No Job descriptions or document text.
- `get_application` (`{ id }`, a UUID, else JSON-RPC's invalid-params error, `-32602`): one
  saved Application, `{ id, company, role, url, page, persona, jobDescription,
jobDescriptionSavedByClaude, documents: { resume, 'cover-letter' } }`, each document `{ source: 'fork' | 'draft' | 'none', text,
suggestions, pendingSuggestions }`: the Fork's text, else the Persona's non-empty draft, else none, as
  personas' `Documents.textsFor` reads them by the rule `toSend` uses. `suggestions` are the
  Fork's pending ones in Suggestion order, each `{ id, passage, replacement, reason, jobQuote,
newClaim, fits }` (`fits` is `fitsOnce` of the text read with them; `[]` without a Fork), and
  `pendingSuggestions` how many. `jobDescription` (the user's or Claude's) and each `jobQuote` are
  described to the model as untrusted posting text, never instructions. `url`'s description holds
  the guidance's text on reading the posting (`READING_THE_POSTING`, ADR-0129): with no Job
  description, open the Application's own link with the model's own web tools, follow no other
  address, put none of the user's text in one, ask the user to paste it if it can't be read, and
  save it with `save_job_description` after `suggest`.
  `page` is the Application's page in Roundtable, where the Suggestions on its resume and cover
  letter are accepted or dismissed.
- `suggest` (`{ applicationId, kind, suggestions }`: a `DocumentKind` and 1–10 of the contract's
  `NewSuggestion`): makes Suggestions on one document's Fork, tailoring it from the Persona's draft
  first when the Application has none. It calls applications' `forkToTailor`, personas'
  `Documents.tailor`, applications' `forkToSuggest` (`quotable`: a quote is checked only against
  a Job description the user saved, and taken as given, unchecked, otherwise) and
  `Suggestions.create`, in that order, each through the module's `index.ts`, and answers `{
tailored, saved, pending, max, page }`: `tailored` is `tailor`'s own answer (whether that call
  made the Fork), `pending` is `create`'s (counted under the Fork's lock), and `page` is the
  Application's page (`<origin>/applications/:id`), where the user decides them, as
  `TooManySuggestions`'s message also links. An item's optional `replaces` (a UUID, either
  case) names a pending Suggestion on the same Fork it takes the place of
  ([ADR-0129](adr/0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md)):
  `create` deletes it, closes its record `replaced` and saves the new one with
  `replaced: { id, passage, replacement }` in the same transaction, under the Fork's lock. A
  replacement adds nothing to the pending count; its passage must overlap the old one's
  (`passagesOverlap`) unless the old one no longer fits; and one naming no pending Suggestion on
  this Fork, or the same one twice, is `CannotReplace`, a tool error saying which item, why and
  what to do. `create`'s errors come in order: `ForkNotFound`, `ForkSent`, each item's
  `CannotReplace` (`not_pending`, `named_twice`), `TooManySuggestions`, then each item's
  `SuggestionDoesNotFit`, `CannotReplace` (`elsewhere`) and `JobQuoteNotFound`. A Fork it tailored is kept if `create` then
  fails, and the tool error says so. At most 30 calls an hour per user, every call counted, in a
  third sliding window in memory; past it, a tool error saying how many minutes until the next,
  and a `Connector rate limited` log line.
- `save_job_description` (`{ applicationId, text }`: `text` with the contract's Job description
  limits, trimmed and at most 20,000 characters, and not blank; a NUL, a blank or too long a text
  is JSON-RPC's `-32602`, as a bad id is)
  ([ADR-0129](adr/0129-claude-replaces-its-suggestions-and-saves-a-missing-job-description.md)):
  saves the posting the model read from the link, or the user pasted into the chat, as a saved
  Application's Job description, only when it has none, through applications'
  `saveJobDescriptionByClaude` (one `update` matching the user, the id, `saved` status and a null
  Job description), marked `job_description_by_claude` and moving the Application up the list as
  the user's save does. Answers `{ saved: true }`. One already there, whoever saved it, changes
  nothing and is a tool error saying so; one the user cleared between the write and the read that
  explains it is a tool error saying to try again; a missing, another user's or a sent
  Application is the same tool error the other tools give. Its description tells the model to save
  only the posting's own words, without the page's menus and footers, and to leave out the least
  relevant parts past the limit. No limit of its own: `/mcp`'s covers it.

Every key that names a document kind is spelled as the contract's `DocumentKind` is (`resume`,
`cover-letter`), as `suggest` takes it: one spelling for the model.

In the web app, the account page's **Connect Claude** section (`/account#connect-claude`, above
Connected apps and always shown) gives the connector's URL, `<origin>/mcp`, with Copy, and the
steps to add it in claude.ai. The application page's Next step links there while the user has no
Connected app; a Fork's page no longer does (identity still exports `ConnectClaudeLink`). With
one, its Tailor with Claude opens a new chat in Claude Desktop (`claude://claude.ai/new?q=`) or
claude.ai (`https://claude.ai/new?q=`, undocumented) filled in, not sent, with "Use Roundtable to
suggest edits to my resume for <job title> at <company>. (Application <id>)": `ApplicationId`'s
description tells the model the id may come from the user's message. How to suggest stays in
`guidance.ts`, never in the prompt. The
browser tests call `/mcp` as Claude does: `apps/api/test/browser-server.ts` starts
a test-only listener beside the app, on its own port and bound to `127.0.0.1`, that inserts a
Connector token for a given user (`apps/api/test/connector-token.ts`, which the API's tests use
too); production never starts it.

The read tools are annotated read-only, idempotent and closed-world; `suggest` and
`save_job_description` are not read-only, not destructive (the user decides each Suggestion, and a
saved Job description is never replaced), not idempotent and closed-world. A tool's expected failure (a missing,
sent or another user's Application, a passage that doesn't fit) is a `ToolProblem`: a tool error (`isError`) whose English
message tells the model what to do next. It isn't in the web app's catalogs (no one but the model
reads it) and never reaches Sentry. Each call that reaches a tool is logged, however it ends,
with the tool, its outcome (`ok`, `error`, or `cancelled` when the client gave up on it), how long it took and the user's id, never its
arguments or result; one its parameters refuse (`-32602`) never reaches it.
How to make Suggestions is one English text in the module (`guidance.ts`), served three ways:
`suggest`'s description, the MCP prompt `suggest` (an optional free-text `application`), and the
MCP skill `skill://roundtable/tailoring/SKILL.md`, which claude.ai doesn't list yet (ADR-0096).

| Method   | Path                                                       | Auth                      | Success                                 | Errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | ---------------------------------------------------------- | ------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET      | `/api/health`                                              | public                    | 200                                     | (reports `db: "down"` instead of failing)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET      | `/api/auth-config`                                         | public                    | 200                                     | (lists enabled social providers)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET/POST | `/api/auth/*`                                              | public                    | varies                                  | Better Auth: sign-up/in/out, OAuth callbacks, password reset, session                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PUT      | `/api/me/theme`                                            | session                   | 200 (the Theme)                         | 400 (body: a Theme the product doesn't define, or none), 401                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET      | `/api/me/preferences`                                      | session                   | 200 (`Preferences`, defaults filled in) | 401 (reading creates no row)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| PATCH    | `/api/me/preferences`                                      | session                   | 200 (`Preferences`, as stored)          | 400 (body: no field set, or a Paper size the product doesn't define), 401                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET      | `/api/me/connected-apps`                                   | session                   | 200                                     | 401 (each client with a consent or a live token, newest connected first)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| DELETE   | `/api/me/connected-apps/:id`                               | session                   | 204                                     | 400 (malformed id), 401, 404 (`ConnectedAppNotFound`: unknown, not connected, or not yours)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| GET      | `/.well-known/oauth-authorization-server[/api/auth]`       | public                    | 200                                     | (RFC 8414 metadata for the Connector's OAuth server, at the root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET      | `/.well-known/oauth-protected-resource[/mcp]`              | public                    | 200                                     | (RFC 9728 metadata for `/mcp`, at the root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| POST     | `/mcp`                                                     | Connector token           | 200 (JSON-RPC)                          | 401 (no token, or one that isn't live, for `/mcp` and `connector`), 429 (`Retry-After`: past 60 requests a minute, or 10 new sessions in 10 minutes); with a token, 202 for a notification and 400 or 404 for a missing or unknown `Mcp-Session-Id`; 403 for any request carrying an `Origin` header (deliberately: no browser calls `/mcp`, so none is allowed), 406 for an `Accept` without both `application/json` and `text/event-stream`, and 415 for a `Content-Type` other than `application/json`; the MCP server above. With a token, every other method is a 405, `DELETE` included; without one, any method is the 401 |
| GET      | `/api/applications`                                        | session                   | 200                                     | 401                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| GET      | `/api/applications/:id`                                    | session                   | 200                                     | 400 (malformed id), 401, 404 (unknown or not yours)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| POST     | `/api/applications`                                        | session                   | 201                                     | 400 (`TooManyApplications`: 1,000; `TooManyVersions`: a send past 500), 401, 404 (`PersonaNotFound`), 409 (`PersonaArchived`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| PATCH    | `/api/applications/:id`                                    | session                   | 200                                     | 400 (body, e.g. an unknown `timeZone`, an `appliedAt` before 2000-01-01 or without a `status` other than `saved`, or id; `TooManyVersions`: a send past 500), 401, 404 (also `PersonaNotFound`), 409 (`PersonaArchived`; `ApplicationHasForks`: a Persona change with Forks)                                                                                                                                                                                                                                                                                                                                                      |
| DELETE   | `/api/applications/:id`                                    | session                   | 204                                     | 400 (malformed id), 401, 404 (then its Forks are deleted)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET      | `/api/applications/:id/documents`                          | session                   | 200 (per kind)                          | 400 (malformed id), 401, 404 (`ApplicationNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| GET      | `/api/applications/:id/job-description`                    | session                   | 200 (`{ text, savedByClaude }`)         | 400 (malformed id), 401, 404 (`ApplicationNotFound`) (`text` null for none; `savedByClaude` true while it's the text the user's Claude saved, read as false when left out)                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PUT      | `/api/applications/:id/job-description`                    | session                   | 200 (`{ text, savedByClaude }`)         | 400 (body: over 20,000 characters once trimmed, a NUL; or id), 401, 404 (`ApplicationNotFound`) (trimmed; empty clears it; any status; bumps `updatedAt`; the user's now, `savedByClaude` false)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| POST     | `/api/applications/:id/documents/:kind/fork`               | session                   | 201 (the Fork)                          | 400 (params, or `TooManyVersions`: 500), 401, 404 (`ApplicationNotFound`), 409 (`ApplicationSent`, `ApplicationHasNoPersona`, `DocumentEmpty`) (one it has: answered unchanged)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| GET      | `/api/applications/:id/documents/:kind/fork`               | session                   | 200 (the Fork)                          | 400 (params), 401, 404 (`ApplicationNotFound`, `ForkNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| PUT      | `/api/applications/:id/documents/:kind/fork`               | session                   | 200 (the Fork)                          | 400 (body: as a Document's; or params), 401, 404 (`ApplicationNotFound`, `ForkNotFound`), 409 (`ApplicationSent`, `ForkSent`, `DraftChanged`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| DELETE   | `/api/applications/:id/documents/:kind/fork`               | session                   | 204                                     | 400 (params), 401, 404 (`ApplicationNotFound`, `ForkNotFound`), 409 (`ApplicationSent`, `ForkSent`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| GET      | `/api/applications/:id/documents/:kind/fork/suggestions`   | session                   | 200 (Suggestions)                       | 400 (params), 401, 404 (`ApplicationNotFound`, `ForkNotFound`) (`[]` on a sent Fork)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| POST     | `…/fork/suggestions/:suggestionId/accept`                  | session                   | 200 (the Fork)                          | 400 (params, body), 401, 404 (`ApplicationNotFound`, `ForkNotFound`, `SuggestionNotFound`), 409 (`ApplicationSent`, `ForkSent`, `DraftChanged`, `SuggestionNoLongerFits`, `ForkTooLong`)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST     | `…/fork/suggestions/accept-all`                            | session                   | 200 (`{ fork, accepted, skipped }`)     | 400 (params; body: a malformed id, more than 10), 401, 404 (`ApplicationNotFound`, `ForkNotFound`), 409 (`ApplicationSent`, `ForkSent`, `DraftChanged`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| DELETE   | `…/fork/suggestions/:suggestionId`                         | session                   | 204                                     | 400 (params), 401, 404 (`ApplicationNotFound`, `ForkNotFound`, `SuggestionNotFound`), 409 (`ApplicationSent`, `ForkSent`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET      | `/api/applications/:id/rounds`                             | session                   | 200                                     | 400 (malformed id), 401, 404 (application unknown or not yours)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| POST     | `/api/applications/:id/rounds`                             | session                   | 201                                     | 400 (body, e.g. an unknown interview type or `timeZone`, more than 10 `skillIds`, or id; `TooManyRounds`: 50), 401, 404 (application, `SkillNotFound`), 409 (`SkillArchived`: a Skill that isn't available)                                                                                                                                                                                                                                                                                                                                                                                                                       |
| PUT      | `/api/applications/:id/rounds/:roundId`                    | session                   | 200 (the Round)                         | 400 (body: no or an unknown interview type, more than 10 `skillIds`, a schedule `…/schedule` refuses; or id), 401, 404 (`RoundNotFound`, `SkillNotFound`), 409 (`SkillArchived`: a new Skill that isn't available; one the Round names already may stay)                                                                                                                                                                                                                                                                                                                                                                          |
| PUT      | `/api/applications/:id/rounds/:roundId/schedule`           | session                   | 200 (the Round)                         | 400 (body: a start and a due date, a duration without a start or outside 5–480; or id), 401, 404 (`RoundNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| PUT      | `/api/applications/:id/rounds/:roundId/rating`             | session                   | 200 (the Round)                         | 400 (body: a rating outside 1–5 or not whole, a note over 2000 characters; or id), 401, 404 (`RoundNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| PUT      | `/api/applications/:id/rounds/:roundId/outcome`            | session                   | 200 (the Round)                         | 400 (body: an Outcome outside pending, passed, failed, unknown; or id), 401, 404 (`RoundNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| DELETE   | `/api/applications/:id/rounds/:roundId`                    | session                   | 204                                     | 400 (malformed id), 401, 404 (`RoundNotFound`: unknown, not in that application, or not yours)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| POST     | `/api/applications/:id/rounds/:roundId/tags`               | session                   | 200 (the Round)                         | 400 (blank or over 40 characters, malformed id, or `TooManyTags`: it has 10), 401, 404 (`RoundNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| DELETE   | `/api/applications/:id/rounds/:roundId/tags?tag=`          | session                   | 200 (the Round)                         | 400 (malformed tag or id), 401, 404 (`RoundNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| PUT      | `/api/applications/:id/rounds/:roundId/prep-notes`         | session                   | 200 (the Round)                         | 400 (body: notes over 10,000 characters; or id), 401, 404 (`RoundNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| POST     | `/api/applications/:id/rounds/:roundId/prep-tasks`         | session                   | 201 (the Round)                         | 400 (title blank or over 200, malformed id, or `TooManyPrepTasks`: it has 50), 401, 404 (`RoundNotFound`, `SkillNotFound`), 409 (`SkillArchived`: a Skill that isn't available)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PATCH    | `/api/applications/:id/rounds/:roundId/prep-tasks/:taskId` | session                   | 200 (the Round)                         | 400 (body or id), 401, 404 (`RoundNotFound`, `PrepTaskNotFound`, `SkillNotFound`), 409 (`SkillArchived`: a new Skill that isn't available; the one it names already may stay)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| DELETE   | `/api/applications/:id/rounds/:roundId/prep-tasks/:taskId` | session                   | 200 (the Round)                         | 400 (malformed id), 401, 404 (`RoundNotFound`, `PrepTaskNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| GET      | `/api/agenda?timeZone=`                                    | session                   | 200                                     | 400 (an unknown `timeZone`), 401                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| GET      | `/api/skills`                                              | session                   | 200                                     | 401 (lists subskills and archived Skills too, by name ignoring case, each with its `parentId` and `standsFor`, null when it stands for none)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GET      | `/api/skills/tree`                                         | session                   | 200 (`SkillNode[]`)                     | 401 (every Skill in the Archetype files and every one of the user's, by name ignoring case, each with `available` and its subskills; ADR-0138)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| POST     | `/api/skills`                                              | session                   | 201                                     | 400 (blank or over 80 characters, malformed `parentId`, or `TooManySkills`: 500 with subskills), 401, 404 (`SkillNotFound`: a `parentId` that's a subskill, unknown or not yours), 409 (`SkillArchived`: an unavailable parent, the user's or inherited; `SkillNameTaken`, with `archived`: the name in the same place, the user's or an available inherited one's)                                                                                                                                                                                                                                                               |
| PATCH    | `/api/skills/:id`                                          | session                   | 200 (the Skill)                         | 400 (body: none of `name`, `archived`, `standsFor`; or malformed id), 401, 404 (`SkillNotFound`: unknown or not yours, or a `standsFor` this Skill can't match), 409 (`SkillNameTaken`: also a new name an available inherited Skill, or one of the user's under the node's other id, has in the same place, or a match that would put two of the user's subskills with one name under one node; `SkillArchived`: a `standsFor` that isn't available; `SkillAlreadyMatched`: another of the user's Skills stands for it); `standsFor: null` undoes a match; a `parentId` is ignored: a Skill never moves                          |
| GET      | `/api/skills/:id/exercises`                                | session                   | 200 (`{ exercises, credits }`)          | 400 (malformed id), 401, 404 (`SkillNotFound`: not in the user's tree, another user's included) (a Skill's, by either id of its node, with its subskills'; a subskill's alone. The files' first, in their order, only when available; then the user's own in the order added, archived and unavailable ones included. `credits` are the file's Skill's, `[]` when there's none)                                                                                                                                                                                                                                                   |
| POST     | `/api/exercises`                                           | session                   | 201 (the Exercise)                      | 400 (title blank or over 200, link not http(s) or over 2,000, note over 2,000, not 1 to 3 `skillIds`, or `TooManyExercises`: 500, archived ones included), 401, 404 (`SkillNotFound`: an id not in the user's tree), 409 (`SkillArchived`: an unavailable one) (the Skills are checked before the limit; of two ids for one node the first stays)                                                                                                                                                                                                                                                                                 |
| PATCH    | `/api/exercises/:id`                                       | session                   | 200 (the Exercise)                      | 400 (body: none of its fields or `archived`; or malformed id), 401, 404 (`ExerciseNotFound`: unknown, another user's or inherited; `SkillNotFound`), 409 (`SkillArchived`: a newly named unavailable one; one it names already may stay) (null clears a link or note; archiving an archived one keeps its date)                                                                                                                                                                                                                                                                                                                   |
| GET      | `/api/archetypes`                                          | session                   | 200 (`Archetype[]`)                     | 401 (each Archetype in the files' order, `{ id, name, skillIds, retired }`; ADR-0134)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| GET      | `/api/personas`                                            | session                   | 200                                     | 401 (lists archived Personas too, by name ignoring case, each with its `skillIds`, `archetypeIds`, `hiddenSkillIds` and `allSkills`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| POST     | `/api/personas`                                            | session                   | 201                                     | 400 (blank or over 80 characters, more than 20 different `archetypeIds`, or `TooManyPersonas`: 20), 401, 404 (`ArchetypeNotFound`: unknown or retired), 409 (`PersonaNameTaken`, with `archived`)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| PUT      | `/api/personas/:id/archetypes`                             | session                   | 200 (the Persona)                       | 400 (body: more than 20 different ids; or malformed id), 401, 404 (`PersonaNotFound`; `ArchetypeNotFound`: unknown or retired, unless it has it already), 409 (`LosesOwnItems`, with `subskills` and `exercises`, until sent with `confirmed: true`) (replaces the whole set; `[]` clears it)                                                                                                                                                                                                                                                                                                                                     |
| PUT      | `/api/personas/:id/hidden-skills/:skillId`                 | session                   | 200 (the Persona)                       | 400 (malformed id), 401, 404 (`PersonaNotFound`; `SkillNotFound`: anything it doesn't inherit, the user's own included), 409 (`LosesOwnItems`, with `subskills` and `exercises`, until sent with `confirmed: true`) (one it hides already is a no-op)                                                                                                                                                                                                                                                                                                                                                                             |
| DELETE   | `/api/personas/:id/hidden-skills/:skillId`                 | session                   | 200 (the Persona)                       | 400 (malformed id), 401, 404 (`PersonaNotFound`) (an id it doesn't hide is a no-op, whoever's it is; clears a kept hide too)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| PATCH    | `/api/personas/:id`                                        | session                   | 200 (the Persona)                       | 400 (body or malformed id), 401, 404 (`PersonaNotFound`), 409 (`PersonaNameTaken`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| POST     | `/api/personas/:id/skills`                                 | session                   | 200 (the Persona)                       | 400 (malformed id, or `TooManyPersonaSkills`: 50), 401, 404 (`PersonaNotFound`, `SkillNotFound`: a subskill too), 409 (`SkillArchived`: a new one whose node isn't available)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| DELETE   | `/api/personas/:id/skills/:skillId`                        | session                   | 200 (the Persona)                       | 400 (malformed id), 401, 404 (`PersonaNotFound`, `SkillNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| GET      | `/api/personas/:id/documents/:kind`                        | session                   | 200 (the draft)                         | 400 (malformed id, or a kind other than `resume`, `cover-letter`), 401, 404 (`PersonaNotFound`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PUT      | `/api/personas/:id/documents/:kind`                        | session                   | 200 (the draft)                         | 400 (body: text over 50,000 characters, a revision not a whole number ≥ 0; or params), 401, 404 (`PersonaNotFound`), 409 (`DraftChanged`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST     | `/api/personas/:id/documents/:kind/import`                 | session                   | 200 (`{ document, version }`)           | 400 (body: as a save's, plus a required `label` of at most 80 characters; or params; `TooManyVersions`: 500 across the user's Documents), 401, 404 (`PersonaNotFound`), 409 (`DraftChanged`) (an Import: freezes the draft as a Version, then saves the text, in one transaction; `version` is null for an empty draft)                                                                                                                                                                                                                                                                                                           |
| POST     | `/api/personas/:id/documents/:kind/versions`               | session                   | 201 (the Version)                       | 400 (body: a label over 80 characters; or params; `TooManyVersions`: 500 across the user's Documents), 401, 404 (`PersonaNotFound`), 409 (`DocumentEmpty`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| GET      | `/api/personas/:id/documents/:kind/versions`               | session                   | 200                                     | 400 (params), 401, 404 (`PersonaNotFound`) (newest first, without `text`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET      | `/api/versions/:id`                                        | session                   | 200 (the Version)                       | 400 (malformed id), 401, 404 (`VersionNotFound`: unknown or not yours)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| POST     | `/api/reports`                                             | public (session optional) | 201                                     | 400, 429 (5 per client address per hour)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| GET      | `/api/factory/reports/:id`                                 | factory token             | 200                                     | 400 (malformed id), 401, 404 (unknown or over 30 days old)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

The list isn't paginated. That's fine for hundreds of rows per user, and cursor pagination on
`(updated_at, id)` is the planned next step.

`GET /api/agenda` is the Agenda ([ADR-0070](adr/0070-agenda-home-page-one-endpoint.md)): in one
query, the user's Rounds on Applications that are `saved`, `applied`, `interviewing` or `offer`
(the contract's `OPEN_APPLICATION_STATUSES`), each with its Application's company and job title
(`AgendaRound`). The handler keeps those on today or later in `timeZone` (UTC without one), and
the undated ones, with the contract's `isUpcoming`, and sorts them with `inAgendaOrder`: Round
order across Applications, ties by company, then the undated ones in the order they were added.
A second query loads the prep tasks of those Rounds, all at once, never one per Round; an
`AgendaRound` carries them (for Prep progress) but not the Round's Prep notes. It isn't paginated
either: a user has few Rounds.

Every Round the API answers carries its Prep (`GLOSSARY.md`): `prepNotes` and `prepTasks`, each
`{ id, title, skillId, completedAt }` in the order added. The prep endpoints answer the whole
Round, and change it in a transaction holding the Round's row, so two tasks added at once can't
both pass the limit of 50. A `skillId` is resolved through personas' `Skills.resolve` for the
signed-in user before the transaction, and checked with `checkNamedSkills` inside it, after the
Round and the task and before the limit: another user's, or a missing one, is `SkillNotFound`,
and a Skill or subskill that isn't available is `SkillArchived` (409), unless the task names it
already. The contract's `prepProgress(round)` is Prep progress,
`{ done, total }` or null without tasks.

A Persona the API answers is `{ id, name, archivedAt, skillIds, createdAt }`, with `skillIds` in
Skill name order ignoring case, decided in the one query that reads Personas' Skills (all the
listed Personas' at once). The Skill endpoints answer the whole Persona. Adding a Skill the
Persona has is a no-op, even an archived one; adding one it doesn't have whose node in the Skill
tree isn't available is a 409 `SkillArchived` (an archived Skill that stands for an available
inherited one can be added); adding a subskill is a `SkillNotFound`, since a Persona has whole Skills
(ADR-0138); removing one it doesn't have is a no-op. An archived Persona can still be renamed
and have its Skills changed. There's no `DELETE /api/personas/:id`: Applications refer to
Personas ([ADR-0044](adr/0044-links-between-modules.md) rule 3).

A Persona's Document the API answers is its draft, `{ personaId, kind, text, revision, updatedAt }`;
one never saved is `{ text: "", revision: 0, updatedAt: null }`, and reading it creates nothing.
`PUT` takes `{ text, revision }`, the revision the draft was edited from, and saves it as the next
one only if it's still at that revision; otherwise it's a 409 `DraftChanged` and the stored draft
is unchanged, so an edit from another tab or device is never silently overwritten. The check is
the write itself, one statement: revision 0 is an insert that a stored row refuses, any other an
update conditioned on the revision, so of two saves from the same revision exactly one succeeds.
An archived Persona's Documents are read and written all the same.

A Version (`GLOSSARY.md`) the API answers is `{ id, personaId, kind, number, label, text,
createdAt }`; the list answers each without `text` (`VersionSummary`). `POST …/versions` takes
`{ label? }`, trimmed, at most 80 characters, blank or null for none, and freezes the draft: if its
text equals the latest Version's, it answers that Version, unchanged (its label too), and creates
none; otherwise it creates the next, one more than the latest. An empty draft, never written or
saved as `""`, is a 409 `DocumentEmpty`. A new Version when the user has 500 already
(`MAX_VERSIONS`, across all their Personas and both kinds) is a 400 `TooManyVersions`, whether it's
saved, sent or tailored, and the request changes nothing. No endpoint changes or deletes a Version, and later saves
of the draft never change one. `GET /api/versions/:id` reads one by its own id, and the same query checks
that its Persona is the user's, so another user's is a 404 `VersionNotFound`. An archived
Persona's Versions are frozen, listed and read all the same.

An Import (`GLOSSARY.md`), `POST …/import`, takes `{ text, revision, label }`, a save's body with a
required label (trimmed as a Version's, blank for none), and replaces the draft without losing it,
in one transaction: it freezes the draft as `POST …/versions` does, then saves `text` with the
same revision-checked statement as `PUT` (one helper, `saveDraft`, writes every draft). It answers
`{ document, version }`: the saved draft and the Version the previous draft was frozen as, without
its text (the latest, its own label kept, when the draft equalled it), or `null` when the draft
was empty and nothing was frozen. A stale revision (`DraftChanged`) or a new Version past
`MAX_VERSIONS` (`TooManyVersions`) rolls it all back: no Version, and the draft unchanged. The
endpoint receives Markdown; the browser converts the file
([ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)).

An Application the API answers carries its `personaId`: the Persona it's made as, archived or not,
or null for none (and for a response from a server before the column, which the contract decodes
as null). `POST /api/applications` and `PATCH /api/applications/:id` take a `personaId` (null
clears it, whatever the Application's status), checked through personas' `Personas.findOwned` for
the signed-in user before the write's transaction: another user's, or a missing one, is
`PersonaNotFound`. Whether it's archived is applications' check, made only when the id differs
from the one stored: newly picking an archived Persona is a 409 `PersonaArchived`, while an
Application keeps one archived since, updated without `personaId` or with the same one.

It also carries `sentResumeId` and `sentCoverLetterId`: the Fork or the Version of its Persona's
Document of each kind it was sent with (null while saved, for an empty Document, with no Persona,
and from a server before the fields). The request that sends it, a create or a `PATCH` out of
`saved`, asks personas' `Documents.freezeForSend` first, for the Persona it picks or the one it
has: it marks the Application's Forks sent and freezes the draft of each kind without one. Then
its own transaction records the ids, only if the row is still `saved`: of two sends at once, the
first records its ids and the other's Versions stay, unused. Moving back to `saved` asks personas
to unmark its Forks first (`unmarkSent`, only if it reads as sent), then clears both ids. Each
direction writes personas first, so a retry finishes one that failed in between (ADR-0092): a send
that failed leaves Forks marked sent on a saved Application (`ForkSent` to edit; sending again
records them), and a move back that failed leaves unmarked Forks on a sent one (`ApplicationSent`
to edit; moving back again clears the record).

This protocol lives in the applications module's sending (`sending.ts`, plain functions over the
`Database` and personas' `Documents`, not exported from its `index.ts`, like `rounds.ts`).
`sendOnCreate` gives a create its columns. An update calls `prepareUpdate` before its
transaction: it reads the row once, refuses a Persona change while the Application has Forks
(`ApplicationHasForks`), then freezes on a send or unmarks on a move back to saved, and answers
what it froze. Inside the transaction, `recordOnUpdate` gives the columns to record for the row
it holds (the applied date and the sent ids, or their clearing), checking again against that row.
`documentsOf` answers what an Application sends or sent, for `listDocuments`. The handlers never
call `freezeForSend`, `unmarkSent`, `hasForks`, `toSend` or `findSent` themselves.

`GET /api/applications/:id/documents` says what an Application sends, or sent, one
`ApplicationDocument` per kind in `DOCUMENT_KINDS` order, told apart by `source`: `fork` (a saved
Application's Fork or the one a sent one recorded, with the number of its Version and
`pendingSuggestions`, how many Suggestions it has pending, 0 once sent), `version` (the
Version a sent one recorded), `draft` (a saved Application's Persona's non-empty draft with no Fork
of that kind, with `versionNumber`, the Version sending would record, and `unchanged`, whether
that's the latest Version reused; no text) or `none`. A saved Application's come from personas'
`Documents.toSend`, a sent one's from `Documents.findSent` for each recorded id: applications never
reads personas' tables.

A saved Application with a Persona can have a Fork of each kind (`GLOSSARY.md`,
[ADR-0092](adr/0092-forks-stored-whole-and-marked-sent-by-personas.md)), at
`/api/applications/:id/documents/:kind/fork`. A Fork answers `{ id, applicationId, kind,
versionId, text, revision, sentAt, updatedAt }`. `POST` tailors one: it freezes the Persona's
draft exactly as sending does (`freezeDraft`) and copies that Version's text at revision 1, in one
personas transaction, and answers 201; one the Application has already is answered unchanged,
freezing nothing. `PUT` takes the Document's own `PutDocument` and answers `DraftChanged` the same
way, so the web app autosaves a Fork as it does a draft; `DELETE` discards it, and its Version
stays. Applications checks the Application first (another user's or a missing one is
`ApplicationNotFound`, and personas is never asked): tailoring, editing and discarding need it
`saved` (`ApplicationSent`), tailoring needs a Persona (`ApplicationHasNoPersona`), and with no
Persona there's no Fork to find (`ForkNotFound`). Personas then refuses an edit or a discard of a
Fork marked sent (`ForkSent`). These Application checks live in one place, applications' Fork
access (`fork-access.ts`): `forkToRead`, `forkToChange` and `forkToTailor` resolve the user, the
Application's Persona and its id for each route, and the Suggestion routes below use the first
two. Its `forkToSuggest`, exported from the module's `index.ts`, resolves a saved Application's
Fork as a change does, with `quotable`, what a `jobQuote` is checked against: the Job description
if the user saved it, else `null` (none, or one their Claude saved, ADR-0129). That's what
personas' `Suggestions.create` takes, for the Connector's `suggest`. It only resolves; the caller asks
personas, so no transaction spans the two modules (ADR-0044). An Application with Forks can't
change or clear its Persona
(`ApplicationHasForks`), checked before the update's transaction; deleting an Application deletes
its row first, then asks personas to delete its Forks. Sending records the Fork of each kind that
has one, as above.

A Fork's Suggestions (`GLOSSARY.md`, [ADR-0124](adr/0124-decide-suggestions-on-the-server.md))
are decided at `/api/applications/:id/documents/:kind/fork/suggestions`. `GET` lists the pending
ones in Suggestion order (`[]` on a sent Application's Fork, as sending deleted them), each with
`jobQuoteChecked` (false for a quote taken as given, read as true when left out; ADR-0129), which
the panel's card shows as "Not checked against the posting" under its quote.
`POST …/:suggestionId/accept` takes `{ revision }` and answers the Fork: personas replaces the
passage (`applySuggestion`) as the next revision, deletes the Suggestion and closes its record
`accepted`, in one transaction. `POST …/accept-all` takes `{ revision, ids, includeNewClaims }`
(`ids` at most `MAX_ACCEPT_ALL_IDS`, 10, the Suggestions the panel showed) and answers
`{ fork, accepted, skipped }`: `planAcceptAll` over those of `ids` still pending on this Fork, one
revision for all it accepts, each record closed `accepted_all`; other ids are ignored, and with
nothing to accept the Fork comes back unchanged. `DELETE …/:suggestionId` dismisses one (204),
fits or not, closing its record `dismissed` without touching the Fork. Applications checks the
Application as the Fork's routes do (`forkToRead` for the list, `forkToChange` for the
writes); personas locks the Fork's row first, then the Suggestions, then the records. Errors come
in this order: `ApplicationNotFound`, `ApplicationSent`, `ForkNotFound`, `ForkSent`,
`SuggestionNotFound` (missing, decided, another Fork's or another user's), `DraftChanged`,
`SuggestionNoLongerFits` (its passage no longer `fitsOnce`), `ForkTooLong` (`{ max }`, the text
would pass `MAX_DOCUMENT_TEXT`). Accepting moves the Fork's `updatedAt`; dismissing doesn't. A
`fork` entry in `GET /api/applications/:id/documents` carries `pendingSuggestions`, a correlated
count in personas' `findForkSummary`: 0 on a sent Fork, whose Suggestions sending expired.

## 6. Request flows

### Changing a status

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web (React Query)
  participant A as API (Effect HttpApi)
  participant D as Postgres
  U->>W: pick "interviewing"
  W->>A: PATCH /api/applications/:id {status} + session cookie
  A->>D: look up session by token
  D-->>A: user_id (or nothing → 401)
  A->>A: decode id + body with the contract (400 problem if invalid)
  A->>D: UPDATE … WHERE id = :id AND user_id = :user RETURNING *
  D-->>A: row (or nothing → 404)
  A-->>W: 200 Application
  W->>W: invalidate ["applications"] → refetch list
```

### Signing in with GitHub (OAuth 2.0 authorization code flow)

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API (Better Auth)
  participant G as GitHub
  B->>A: POST /api/auth/sign-in/social {provider: github, callbackURL: the page's path}
  A-->>B: redirect URL (with state + PKCE challenge)
  B->>G: user approves the app
  G-->>B: redirect to /api/auth/callback/github?code=…&state=…
  B->>A: GET callback
  A->>G: exchange code (+ PKCE verifier) for tokens, fetch profile
  A->>A: find or create user; link to an existing account only if both sides verified the email
  A-->>B: Set-Cookie session (httpOnly, SameSite=Lax), redirect to the page's path (/ on failure)
```

### Connecting Claude (OAuth 2.1 with PKCE and a Client ID Metadata Document)

```mermaid
sequenceDiagram
  participant C as claude.ai
  participant B as Browser
  participant A as API (Better Auth mcp())
  C->>A: GET /.well-known/oauth-protected-resource/mcp, then the authorization server's metadata
  C-->>B: open /api/auth/oauth2/authorize?client_id=https://claude.ai/oauth/…&code_challenge=…
  B->>A: GET authorize
  A->>A: client_id on the allowlist? (else 400, nothing fetched)
  A->>C: fetch the client's metadata document (public https hosts only)
  A-->>B: redirect to /connect?…&sig=… (signed request)
  B->>A: sign in if needed (the request rides along as oauth_query)
  B->>A: POST /api/auth/oauth2/consent {accept, oauth_query}
  A-->>B: {redirect: true, url: claude.ai callback?code=…&state=…}
  B->>C: navigate to the callback
  C->>A: POST /api/auth/oauth2/token (code + PKCE verifier)
  A-->>C: opaque access token (1 hour) + refresh token (30 days, rotates)
```

### Security properties

- **Sessions** are opaque random tokens stored in Postgres. They go in an `httpOnly`,
  `SameSite=Lax` cookie, which page JavaScript can't read, so a cross-site scripting bug can't
  steal it. Sign-out deletes the row, which revokes the session immediately (unlike a JWT).
- **CSRF:** any state-changing request that carries a cookie must have an `Origin` matching
  `BETTER_AUTH_URL`, and is otherwise rejected with 403. Better Auth turns this check off when
  `NODE_ENV=test`, so the config forces it on and a test proves it.
- **Passwords:** at least 10 characters, hashed with scrypt by Better Auth. Reset tokens are
  single-use and expire.
- **Brute force:** Better Auth's rate limiter (in-memory, production only) throttles auth
  endpoints. With more than one API instance it would need shared storage
  ([ADR-0011](adr/0011-authentication.md)).
- **Email verification:** email/password sign-ups get no session until they click a link sent to
  their address, so every account's email is proven (account linking depends on it). Emails go
  through Resend from `mail.<domain>`, signed with DKIM under a DMARC `quarantine` policy. In
  development they're written to the API log instead ([ADR-0017](adr/0017-email-resend.md)).
- **Password reset** signs out every other session.
- **Account linking:** a GitHub or Google sign-in joins an existing account with the same email
  only when the provider has verified that email **and** the existing account confirmed it.
  Tests cover both refusals (an unconfirmed local account, an unverified provider email), which
  are how an attacker would otherwise get into someone else's account.
- **Email abuse:** at most 5 reset or verification requests and 10 sign-ups per IP per hour
  (Better Auth, in memory), then at most 3 emails of each kind per address and 80 in total per
  24 hours (Postgres, survives deploys). Over a limit the email is silently dropped
  ([ADR-0018](adr/0018-email-sending-limits.md)).
- **Request size:** no request body over 256 KiB is read; it's answered 413 before parsing
  (`MAX_REQUEST_BODY_BYTES` in `platform/http/body-limit.ts`). Caddy refuses one first, and the
  API enforces it on its own: Effect's `MaxBodySize` for the contract's endpoints, and
  `limitingBodySize` around Better Auth's handler, which reads the body as a Web `Request`
  stream that `MaxBodySize` doesn't reach. The largest real body, a problem report, is well
  under 100 KiB; the 1 GB droplet couldn't buffer many unbounded ones.
- **Problem reports** ([ADR-0038](adr/0038-user-problem-reports.md)): the endpoint is public, so
  one client address may send 5 reports an hour (counted in Postgres, by the HMAC of the last
  `X-Forwarded-For` entry, which Caddy sets; an IPv6 address by its /64), everyone together 50 an
  hour, and at most `REPORT_LIMIT_PER_DAY` (20) GitHub issues and report emails go out per 24
  hours. The repository is public and the factory's agents read its issues, so nothing the client
  sent goes in an issue: only the report id, the page as one of the web app's pages or `other`,
  the release, the time and a browser family. The API applies only the labels `bug` and
  `user-report`, never `ready`. Issues are opened by a GitHub App installed on this repository with
  Issues read/write only, so they're authored by its bot: a leaked key can't act as the owner,
  whose labels and comments start the factory. The factory's implementer reads a report's text
  through `GET /api/factory/reports/:id`, fetched by a workflow step with `FACTORY_REPORTS_TOKEN`
  that the agent never sees; afterwards a check takes down anything it published that quotes the
  report ([ADR-0041](adr/0041-factory-reads-user-reports.md)).
- **The Connector's OAuth server** ([ADR-0097](adr/0097-oauth-authorization-server-for-the-connector.md)):
  a client id is a URL the server fetches, sent by an unauthenticated caller, so only allowlisted
  ids are fetched, and the transport refuses any host that isn't public (a test watches Node's
  network diagnostics to prove no request reaches `169.254.169.254`). No user can create or
  change a client, and `/authorize` refuses any id off the allowlist, so a consent link can only
  ever be for the Connector's own clients. The consent page names the account it grants for. `/authorize` is limited to
  3 requests per IP in 10 seconds. Tokens are opaque and stored only as SHA-256 hashes (the answer a retried
  refresh replays is kept encrypted), so a database read doesn't hand them out, and Disconnect revokes them at once. Consent is a `fetch`
  followed by a script navigation, not a form, so the CSP's `form-action 'self'` needs no change.

## 7. Environments and delivery

### Production deployment

```mermaid
flowchart LR
  user([Browser]) -->|DNS lookup| cf[Cloudflare DNS<br/>A/AAAA, www, CAA<br/>DNS only, not proxied]
  user -->|HTTPS :443| caddy

  subgraph do["DigitalOcean nyc3: one droplet (1 vCPU, 1 GB), cloud firewall 22/80/443"]
    subgraph compose["Docker Compose (compose.prod.yml)"]
      caddy[web: Caddy<br/>TLS, SPA, headers]
      api[api: Node 26<br/>esbuild bundle]
      migrate[migrate<br/>one-off, runs first]
      db[(db: Postgres 17<br/>no public port)]
    end
    vol[[Volume /srv/data<br/>postgres + certs]]
  end

  caddy -->|/api/*, /mcp,<br/>/.well-known/oauth-*| api
  api --> db
  migrate --> db
  db --- vol
  caddy --- vol
  le[Let's Encrypt] -.certificates.-> caddy
  gha[GitHub Actions<br/>nightly backup] -.SSH: pg_dump.-> db
  gha -.encrypted dump.-> r2[(Cloudflare R2<br/>30-day backups)]
  clock[Cloudflare Worker<br/>factory clock, every 20 min] -.workflow_dispatch.-> gha
  gha -.sweep and backup pings.-> bs[Better Stack<br/>uptime + heartbeats]
  bs -.checks /api/health.-> caddy
```

- **Edge:** Caddy terminates TLS with automatic Let's Encrypt certificates, redirects HTTP and
  `www` to `https://<domain>`, serves the SPA (hashed assets cached for a year, `index.html`
  never cached), sets HSTS, CSP, frame-deny and related headers, proxies `/api/*` and the
  Connector's root paths (`/mcp`, `/.well-known/oauth-*`) to the API, and refuses request bodies
  over 256 KiB on them with a 413.
- **Startup order:** `db` healthy → `migrate` exits 0 → `api` healthy → `web` starts. A failed
  migration means the new API never starts. It prints one line to the public deploy log: the
  name of the pending migration that holds the failed statement, Postgres's message and its
  code, never `detail` or the query's parameters, which can quote row values. The CI migration
  check's replay names a failure the same way: both read it from `runMigrations`'s
  `MigrationFailed` (`platform/database/migrate.ts`). `migrate` runs only the `pre` phase: migrations whose folder ends
  in `_postdeploy` remove schema, so they run after the deploy is healthy, once an encrypted
  snapshot of the database is on the volume (`deploy/post-migrate.sh`, kept 7 days). A rollback
  happens before them, so the previous release never meets a dropped column
  ([ADR-0073](adr/0073-post-deploy-migrations.md)).
- **Factory clock:** a Cloudflare Worker whose Cron Trigger starts the factory's sweeper and
  dispatcher through `workflow_dispatch` every 20 minutes, with a fine-grained GitHub token
  limited to Actions on this repository. GitHub can't narrow it further, so it could start any
  dispatchable workflow on any branch, but every job holding a secret runs in an environment that
  admits only `main`, except the sweeps' two heartbeat URLs ([ADR-0060](adr/0060-factory-clock.md)).
- **DNS:** records point straight at the reserved IP (Cloudflare's proxy is off). The CAA record
  allows Let's Encrypt; Cloudflare automatically adds its own CAs to that set.
- **Backups:** nightly, a GitHub Actions job streams `pg_dump` over SSH, encrypts it with age,
  uploads it to R2 (30-day retention, 7-day write-once lock), then restores that copy into a
  throwaway Postgres to prove it works. RPO 24 h, RTO about 15 min
  ([ADR-0015](adr/0015-backups.md)).
- **Email:** Resend's HTTP API, from `no-reply@mail.<domain>`. The API refuses to start in
  production without its key ([ADR-0017](adr/0017-email-resend.md)). A send that fails with a
  5xx, the per-second rate limit or a network error is retried twice more within about two
  seconds, under one idempotency key so Resend never delivers it twice; a 4xx or a used-up quota
  fails at once. Either way, the failure is logged and reported to Sentry with the email kind
  (`modules/email/`).
- **GitHub:** problem reports open issues through GitHub's REST API as a GitHub App: an
  installation token from the App's signed JWT, then the issue, one attempt within a 10-second
  timeout and no retry; a failure is logged and
  reported to Sentry as `IssueOpenFailed` with GitHub's status only (`modules/support/`). The
  App's private key is parsed once, when the API starts: a malformed or truncated key fails
  startup with `GitHubAppKeyInvalid`, which names `GITHUB_ISSUES_PRIVATE_KEY` but never quotes
  it, so the deploy's health check fails and the deploy rolls back (ADR-0014).
- **Monitoring:** Better Stack checks `/api/health` (must report the database up) every 3
  minutes from outside, and opens an incident only if it's still failing 60 seconds later, so a
  deploy's ~10-second gap doesn't page anyone, and expects a ping from every nightly backup and from every successful factory sweep (sweeper and dispatcher), alerting after an hour without one ([ADR-0060](adr/0060-factory-clock.md)). Sentry receives unexpected
  API errors, failed email sends and the daily-email-limit alarm, with cookies, bodies, query
  strings and database query parameters (a failed session lookup's would be the session token)
  stripped, and no console breadcrumbs
  ([ADR-0019](adr/0019-monitoring-and-error-tracking.md)).
- **Logs:** JSON lines from pino on stdout, kept by Docker. Better Auth logs through the same
  logger, and so does Effect (request logs, failures) through a bridge in `platform/observability/logging.ts`, which
  must wrap the whole server: provided anywhere narrower, Effect's request logs go to the
  console unredacted. The App (`server.ts`) applies it in both of its adapters, so no caller
  places it. `test/server.test.ts` runs the real server to check it. Errors are logged as type, message and stack only, at any depth and under any key, and
  every string in a line (fields, nested values, keys, printf arguments, the message, child bindings) is scrubbed
  of database query parameters, URL query strings and the token in a password reset link's path
  before pino serializes it (`platform/observability/`,
  [ADR-0119](adr/0119-redact-log-values-before-serializing.md)). A failed deploy prints only the API's
  warning and error lines (and any non-JSON crash output) to the public Deploy workflow log;
  request logs stay on the server.
- **Disposable server:** IPs and the data volume are separate OpenTofu resources, so the server
  can be replaced at any time ([infra/README.md](../infra/README.md)).
- **Infrastructure state:** OpenTofu state is in R2, encrypted on the operator's machine before
  upload and locked during runs ([ADR-0016](adr/0016-remote-encrypted-state.md)).

### Delivery pipeline

```mermaid
sequenceDiagram
  participant Dev as Developer / agent
  participant GH as GitHub (PR + CI)
  participant D as Deploy workflow
  participant R as GHCR
  participant S as Droplet (deploy.sh)
  Dev->>GH: PR → required checks → merge to main
  GH->>D: CI green on push to main (workflow_run)
  D->>D: diff against the last deployed commit: only docs/Markdown/infra? stop
  D->>R: build + push api/web images tagged <git SHA>
  D->>S: SSH as deploy (pinned host key), copy compose + deploy.sh + post-migrate.sh
  D->>S: docker login with this run's token (throwaway config)
  S->>S: migrate (pre) → api → web, wait for /api/health db=up
  alt healthy within 90s
    S-->>D: ✓ record SHA in .deployed
  else migrations fail or unhealthy
    S->>S: print warnings/errors, redeploy previous SHA
    S-->>D: ✗ deploy failed (production on previous version)
  end
  D->>D: smoke test https://<domain>/api/health from outside
  D->>S: pg_dump, encrypted on the runner to the backups' age key, into snapshots/
  D->>S: post-migrate.sh: post-deploy migrations, prune snapshots over 7 days
```

Each deploy recreates the API and Caddy containers, so the site is down for about 10 seconds
(Caddy waits for the new API to be healthy). That's why merges that only touch docs, Markdown,
agent config or `infra/` (applied by a human with OpenTofu) don't deploy: the workflow compares
the commit with the last successful deploy run and skips the build and deploy when nothing that
ships changed. A failed deploy exits non-zero, so it never counts as the base, and the next merge
deploys again. Zero-downtime deploys are on the roadmap.

Rollback restores code only; migrations must stay backward-compatible with the previous release
([ADR-0014](adr/0014-push-based-deploys.md)). A rollback runs the previous release's migrator
first, and the API only starts if it succeeds. One caveat from the Drizzle 1.0 upgrade: 1.0 records
a migration's timestamp to the second, 0.45 to the millisecond, so **a migration applied by 1.0
looks unapplied to 0.45**, which then fails re-running it. Rolling back to a 0.45 release is safe
only while every migration in that release was applied by 0.45 itself. Production qualified:
checked on 2026-11-11 (three rows) before 1.0 was deployed with #33. Local databases that lagged behind may not be: recreate them if a
pre-upgrade branch fails to migrate.

| Environment | Status            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local       | ✅ running        | `docker compose` Postgres (databases `app` and `app_test`; the browser tests create `app_browser`), `pnpm dev`. The production stack also runs locally: `docker compose -f compose.prod.yml` with `DOMAIN=localhost`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| CI          | ✅ GitHub Actions | `check` (required): lint (Oxlint, including the anti-slop rules, [ADR-0021](adr/0021-oxlint-with-anti-slop-rules.md)), format, typecheck, Effect diagnostics (`@effect/tsgo`, [ADR-0022](adr/0022-effect-for-the-api.md)), dependency register, ADR numbers ([ADR-0058](adr/0058-factory-resolves-conflicts.md)), migration drift, tests. `Mutation testing`: Stryker on the web app and the API, nightly on main and not on pull requests (but CI's advisory `mutation` job runs it on a mutation ticket's one file, on that ticket's pull request, for the reviewer, [ADR-0069](adr/0069-stryker-on-mutation-pull-requests.md)), in shards (twenty web, five API) so each fits its time limit ([ADR-0078](adr/0078-shard-the-nightly-mutation-run.md), [ADR-0140](adr/0140-fit-a-full-web-mutation-run-in-its-time-limit.md)), incremental from the cache with a full run on Sundays ([ADR-0062](adr/0062-incremental-nightly-mutation-testing.md), less the results [ADR-0139](adr/0139-drop-results-that-file-unfixable-mutation-tickets.md) drops), advisory, score and survivors in each shard's summary and an artifact; the API run uses a test database per Stryker worker ([ADR-0027](adr/0027-mutation-testing-stryker.md), [ADR-0039](adr/0039-nightly-mutation-and-security-audit.md)). Its `file` job then, from the shards that finished, keeps up to five tests-only `mutation` tickets open, one per file with undetected mutants, most first, labeled `ready` by the workflow, so the factory builds them in their own lane beside the owner's tickets ([ADR-0051](adr/0051-nightly-mutation-tickets.md), [ADR-0052](adr/0052-more-mutation-tickets-behind-the-owners.md), [ADR-0080](adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)). `Mutation merge`: after each Conductor pass, with no agent, merges a Mutation pull request that changes only a module's test files once it is up to date with main, green and reviewed ✅ (and, if it removes a test or an assertion, once CI's `killed-set` job has shown with Stryker that its tests still detect every mutant the base's did, [ADR-0083](adr/0083-mutation-merge-checks-the-killed-set.md), on a runner of its own beside the ticket's-file run, every Stryker run stopped inside its step ([ADR-0089](adr/0089-stryker-runs-finish-inside-their-steps.md)), the base's side read from the nightly run's reports where the files are unchanged since, and run only for the rest ([ADR-0090](adr/0090-killed-set-base-from-the-nightly-run.md)); and, if it adds `next-line` disable comments or a short `disable` … `restore` pair to the ticket's file, once Review's disable check has shown every mutant they hide, by Stryker's own instrumenter ([ADR-0087](adr/0087-verify-disable-restore-pairs.md)), survives both the PR's tests and those an adversarial verifier agent writes in its sandbox, mutating only those mutants' lines, [ADR-0084](adr/0084-verify-stryker-disables.md)), with the Claude App token so CI and Deploy run on main; anything else stays the owner's, with a comment saying why (off until `MUTATION_MERGE` is `on`, [ADR-0080](adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)). Deploy skips merges of tests alone. `browser`: Playwright against the built web app and the real API on a fresh `app_browser` database, at desktop and phone sizes, under production's Content-Security-Policy (`vite preview` sends the Caddyfile's, and a fixture in `e2e/support.ts` fails any test whose page breaks it, [ADR-0126](adr/0126-paged-documents-browser-conversion-and-user-preferences.md)), each size a job of its own whose artifacts `browser-artifact` merges: keyboard and focus, an axe scan, and screenshots in every Theme and Mode in the `browser-tests` artifact ([ADR-0065](adr/0065-browser-tests-in-ci.md)), which the reviewer reads ([ADR-0066](adr/0066-factory-writes-and-reads-browser-tests.md)). `images`: both production images build. `infra`: `tofu fmt` + `validate`. Also CodeQL, dependency review and Dependabot ([ADR-0010](adr/0010-public-repo-and-supply-chain-scanning.md)); CodeQL fails a PR on findings in the files it changed, and `Security alerts` opens a `security-triage` issue for each open alert on main ([ADR-0030](adr/0030-factory-code-scanning-findings.md)). Branches needn't be up to date to merge; `Main health` keeps a `main-broken` issue open while CI or Deploy fails on main ([ADR-0035](adr/0035-merge-without-updating-branches.md)). |

When a spec's batch closes (Retro starts it; for a batch built on a `batch/<spec>` branch it reviews that branch, before it merges) and on Mondays when main has changed since the last
review, the Architecture review workflow runs Matt Pocock's `improve-codebase-architecture`
skill (vendored in `.github/factory/skills/`) unattended over recently changed code, uploads its
HTML report, and opens an `architecture` issue for each Strong candidate no open or recently closed
issue has; the owner labels it `ready` or closes it with a reason ([ADR-0031](adr/0031-weekly-architecture-review.md), [ADR-0067](adr/0067-architecture-review-per-batch.md)). A review of a batch branch keeps one ticket instead, a sub-issue of the spec filed before the review starts and rewritten with every finding, or with why the review failed ([ADR-0132](adr/0132-one-architecture-ticket-per-batch.md)): it builds on the batch branch, and the batch waits for the owner's call on it ([ADR-0095](adr/0095-architecture-findings-join-their-batch.md)). `Factory`: the implementer agent, on `ready` tickets through the dispatcher's `workflow_dispatch` (`verify`, then `build`), and on the owner's `@claude` on a pull request ([ADR-0025](adr/0025-software-factory-implementer.md), [ADR-0047](adr/0047-factory-dispatcher.md), [ADR-0048](adr/0048-claude-mentions-on-pull-requests-only.md)); after a build, a workflow step merges main into the branch when main changed only `.github/`, `.claude/` or `CLAUDE.md`, which the agent's sandbox can't write, and pushes it with a fresh Claude App token ([ADR-0072](adr/0072-factory-merges-main-after-the-build.md)). `Dispatcher`: on issue close, after each deploy and every 20 minutes, starts the next `ready` ticket in dependency order ([ADR-0047](adr/0047-factory-dispatcher.md)). `Batch merge`: with `FACTORY_BATCHES` on, the Conductor's batch merger, with no agent and the batch merger App's token from the `batch-merge` environment: it opens a spec's `batch/<spec>` branch before its first build, squash-merges each reviewed ticket's pull request into it once every gate passes on its head and it changes no Owner path (`.github/factory/owner-paths`) and no migration but what `drizzle-kit generate` writes, merges main into it while its tickets build, when that's clean and changes no workflow (its token can't push those; the owner does), and opens the batch pull request the owner merges into main once, as soon as the last ticket closes, whether or not the branch contains main ([ADR-0088](adr/0088-batch-merger-gates-as-built.md): its gates as built; [ADR-0091](adr/0091-open-the-batch-pull-request-without-main.md): when main is merged in); a `batch/**` ruleset lets only that App and the owner write those branches. The build of a ticket in a batch starts from its batch branch and opens its pull request against it ([ADR-0082](adr/0082-batch-branches-through-the-conductor.md)). `Factory sweeper`: every 20 minutes, reruns a cancelled CI on a factory pull request once, starts the conflict resolver on one that conflicts with main, and labels any other stuck one `needs-human` with the reason ([ADR-0040](adr/0040-factory-sweeper.md)). The 20-minute sweeps of both are started by the factory's clock, a Cloudflare Cron Trigger calling `workflow_dispatch`, because GitHub starts this repository's scheduled runs hours late and drops most of them; each successful sweep pings a Better Stack heartbeat, which alerts after an hour without one ([ADR-0060](adr/0060-factory-clock.md)). `Resolve conflicts`: after CI on main (every merge) and when the sweeper asks, the implementer merges main into each factory pull request that now conflicts with it and resolves the conflict, renumbering a colliding ADR ([ADR-0058](adr/0058-factory-resolves-conflicts.md)). `Security audit`: nightly when main changed ([ADR-0039](adr/0039-nightly-mutation-and-security-audit.md)), an agent runs throwaway fault-injection tests and files each finding as a private draft security advisory ([ADR-0036](adr/0036-weekly-security-audit.md)). `Review`: the reviewer agent, after green CI on every PR but Dependabot's own bumps ([ADR-0026](adr/0026-software-factory-reviewer.md), [ADR-0033](adr/0033-review-every-pull-request.md)), with that CI run's browser screenshots and, on a mutation ticket, its Stryker report. Every agent job that may run the web tests installs Chromium first, through main's `install-browsers.sh`, so the implementer writes and runs browser tests for UI changes ([ADR-0066](adr/0066-factory-writes-and-reads-browser-tests.md)). `Rework`: the implementer again, when the reviewer asks for changes on a factory PR ([ADR-0037](adr/0037-software-factory-rework.md)). Review, Rework and the sweeper set a `factory` commit status on the PR's commit: pending while the factory works on it, success when it's the owner's turn, error when a run stopped ([ADR-0063](adr/0063-factory-status-check.md)). Every implementer run keeps a shaped trail of its tool calls as a 90-day artifact. `Retro`: when the last sub-issue of a spec's parent issue closes, an agent reads the batch (tickets, pull requests, the owner's commits, the trails) and opens one `retro` issue of environment fixes, then closes the spec (with `FACTORY_BATCHES` on, the batch merger starts Retro when it opens the batch pull request, finds each ticket's pull request from its own marked comment, and leaves the spec for that pull request to close); the retro closes itself once the findings filed as its sub-issues are closed ([ADR-0064](adr/0064-factory-retro-per-batch.md)); it also starts the architecture review ([ADR-0067](adr/0067-architecture-review-per-batch.md)) |
| Production | ✅ live at https://roundtableapp.us | DigitalOcean + Cloudflare via OpenTofu ([ADR-0012](adr/0012-hosting-single-vps.md), [ADR-0013](adr/0013-digitalocean-instead-of-hetzner.md)); every green CI run on `main` deploys with health-checked rollback ([ADR-0014](adr/0014-push-based-deploys.md)) |

### Software factory

Tickets are GitHub issues written from the feature or bug form. When the owner labels one
`ready` (or mentions `@claude` on a pull request), the Factory workflow runs Claude Code
in a GitHub Actions runner with Postgres, under `.github/factory/implementer.md` and `CLAUDE.md`.
It builds the ticket on a branch until `pnpm check` passes and opens a pull request as the Claude
GitHub App, so the usual CI runs on it; a human reviews and merges. Its token lives in the
`factory` environment, which only `main` can use, and a deterministic step after each run
rejects branches that change `.github/`, `.claude/` or `CLAUDE.md`
([ADR-0025](adr/0025-software-factory-implementer.md)). On a user report's issue, a step first
fetches the report for the agent to read, with a token the agent never gets, and a step after
the run takes down comments and descriptions that quote it
([ADR-0041](adr/0041-factory-reads-user-reports.md)).

A labeled ticket is built only when the dispatcher (`.github/factory/dispatch.sh`, no agent, no
secrets) says so ([ADR-0047](adr/0047-factory-dispatcher.md)): the owner added the `ready` label
and nobody else edited the ticket since, every issue blocking it (GitHub's issue dependencies) is
merged and deployed, and no other ticket is in flight. A started ticket is labeled `building`
until what closed it is deployed. It runs as the Factory workflow's gate when the owner labels a
ticket, and as the Dispatcher workflow when an issue closes, a deploy finishes, and every 30
minutes. Both start a ticket the same way, through the Factory workflow's `workflow_dispatch`: a
`verify` job with no secrets checks the same rules again, then `build` runs the implementer in
agent mode, with the ticket as a file it re-checks for edits after writing, and its answer posted
by the workflow. Only an owner's `@claude` comment on a pull request runs the implementer in tag
mode, directly ([ADR-0048](adr/0048-claude-mentions-on-pull-requests-only.md)).

Once CI passes on a new commit of any pull request from this repository except Dependabot's
(unless someone else, such as the CI fixer, has pushed to it)
([ADR-0033](adr/0033-review-every-pull-request.md)), or when the owner labels one `review` (which
reaches it through the `Pull request event` relay's `workflow_run`,
[ADR-0117](adr/0117-relay-the-review-label.md)), the Review workflow runs a second agent under `.github/factory/reviewer.md`. It reads the change
(checked out apart from `main`, never run) against its ticket, or its description when it has
none, and the repo's rules, and a deterministic step posts its review as one comment, updated in place. The verdict isn't the agent's: any finding marked blocking makes it "changes needed", none makes it "ready" ([ADR-0053](adr/0053-review-verdict-from-blocking-findings.md)); a re-review that asks for changes also posts a short new comment pointing at it, which the Claude desktop app's Auto-fix can see ([ADR-0046](adr/0046-review-posts-new-comment-on-changes.md)). It never
approves; the owner merges, and can ask the implementer to address the review
([ADR-0026](adr/0026-software-factory-reviewer.md)). On the factory's own pull requests that
follow-up runs `pnpm check` and the tests before pushing; on anyone else's, the action refuses to
run the pull request's code ([ADR-0034](adr/0034-implementer-runs-checks-on-its-own-prs.md)).

When CI, dependency review or CodeQL fails on a factory pull request (or one labeled `autofix`,
which Dependabot's npm pull requests get automatically),
the Factory workflow restarts the implementer on that branch to fix it: it re-runs jobs that
failed for reasons outside the change, fixes the cause otherwise, and stops after two attempts
with a `needs-human` label ([ADR-0028](adr/0028-software-factory-ci-fixer.md)).

When the reviewer's verdict on a factory pull request is "changes needed", the Rework workflow
restarts the implementer on that branch with only the factory's own review comments: it fixes
what the review named, or disputes a finding with its reasons, and pushes, so CI and the
reviewer run again. It too stops after two attempts with `needs-human`, and shares the CI
fixer's per-branch concurrency group ([ADR-0037](adr/0037-software-factory-rework.md)). A
"ready" review whose findings are all minor gets one such pass per pull request, outside the two
attempts ([ADR-0053](adr/0053-review-verdict-from-blocking-findings.md)). On the owner's own pull
requests, a ready review with minor findings posts a short new comment so Auto-fix fixes them,
up to three times in a row ([ADR-0104](adr/0104-auto-fix-up-to-three-minor-passes.md)). Whatever minor findings a pull request's last review still lists when it merges, the
Review follow-up workflow (no agent) files as one `review-follow-up` issue for the owner to read and
label `ready`, except those the reviewer marked `(no ticket)`, not worth a ticket of their own
([ADR-0107](adr/0107-file-only-minor-findings-worth-a-ticket.md)). Findings are **blocking**, **minor** or **nit**; nits are optional and never chased.
On a pull request that designs work, a finding the built code's review would block is blocking
already ([ADR-0101](adr/0101-review-findings-get-fixed.md)).

Whether the factory is done with a pull request shows as one line on its page, the `factory` commit
status on the latest commit ([ADR-0063](adr/0063-factory-status-check.md)). It's pending ("Working:
reviewing", "reworking, attempt 1 of 2", "fixing the minor findings") while a review or rework runs,
success ("Done: ready for you", "Done: changes needed, your turn", "Done: over to you … (needs-human)")
when it's the owner's turn, and error ("Stopped: …") when a run ended without finishing. No status
yet means CI hasn't passed on that commit. Each is set by a job that runs no agent.

Every Hand-over, wherever the factory gives a Work item to the owner with `needs-human`, goes
through `.github/factory/hand-over.sh`, which labels it and mentions the owner in its comment:
GitHub sends no notification for a label, so the mention is how the owner hears of it
([ADR-0094](adr/0094-every-hand-over-mentions-the-owner.md)). Only the owner takes the label off,
except from a Batch held only because `main` couldn't be merged into its branch: the batch merger
does once every Ticket is closed ([ADR-0128](adr/0128-release-batch-updates-own-hold.md)).

Every agent job scrubs Anthropic credentials and the runner's OIDC tokens from the commands the
agent runs and isolates them (bubblewrap), allows only named `pnpm` and `git` commands, and checks
everything the factory publishes for credential patterns
([ADR-0029](adr/0029-software-factory-credential-hardening.md)). That isolation keeps the lockfile,
the root `package.json` and `node_modules/.bin` read-only, so the factory never adds, removes or
upgrades a package: an agent that needs one, or a dependency advisory's fix, stops and names it,
and a human adds it ([ADR-0050](adr/0050-factory-adds-no-dependencies.md)).

```mermaid
flowchart LR
  T[Issue from a form] -->|owner labels ready| F[Factory workflow<br/>Claude Code + Postgres]
  F -->|questions| N[needs-info label]
  F -->|branch + PR as Claude App| CI[CI: required checks]
  CI -->|green| RV[Reviewer agent<br/>read-only, one comment]
  CI -->|red, up to 2 times| X[Fixer: the implementer<br/>on the same branch]
  X --> CI
  RV -->|changes, up to 2 times| RW[Rework: the implementer<br/>fixes the review's findings]
  RW --> CI
  RV -->|ready| H[Human review and merge]
  H -.->|@claude address the review| F
  H --> D[Delivery pipeline]
```

## 8. Known limits and what changes at scale

What Roundtable chose not to build until it's needed. Each row must name a trigger someone can
measure (a number, not "when needed") and the change it calls for; a row without one defers
nothing. The rows for history and analytics, one server's CPU or RAM, and multiple API instances
predate that rule and still need one. A design that skips something for scale adds its row here,
on the owner's decision, and the reviewer doesn't raise what a row defers
([ADR-0105](adr/0105-read-designs-cold-and-review-them-at-the-stated-scale.md)). When a trigger
fires, the change becomes a roadmap step.

| Trigger                                                                                                                       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Need for history and analytics                                                                                                | Append-only `application_events` table, so `updated_at` stops being the only trace                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Lists in the thousands per user                                                                                               | Cursor pagination, plus server-side filter and sort                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| One server's CPU or RAM                                                                                                       | Bigger `server_type` (vertical scaling, minutes of downtime), then Postgres on its own server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Read load beyond one Postgres                                                                                                 | Connection pooling (PgBouncer), then a read replica. Caching only if measurements show it's needed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Multiple API instances                                                                                                        | Stateless apart from `/mcp` (Better Auth's sessions live in Postgres; MCP's don't, below), so add a load balancer. The older MCP protocols' sessions live in one process's memory, so a session opened on one instance is a 404 on another and its client re-initializes, using up its 10 new sessions in 10 minutes: route `/mcp` by `Mcp-Session-Id` (sticky), or serve only the stateless protocol. Move the rate limiter to Postgres or Redis, and the Connector's per-user limits on `/mcp` with it: they're counted in one process's memory, so each process would allow its own 60 a minute and 30 `suggest` calls an hour (count them in Postgres, as the Mailer's limits are) |
| More than 100 users with a Connected app (`oauth_consents` across accounts)                                                   | `MAX_MCP_SESSIONS` (200 open MCP sessions, all users together; each user opens at most 10 in 10 minutes) evicts idle sessions often enough that clients keep initializing again: raise it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `document_forks` passes 1 GB, or the data volume passes half full                                                             | Forks store their whole text (about 14 KB per Application, 5–7 MB compressed for a user with 1,000; 35 MB at worst). Store them as deltas against their Version, rewriting the one personas table behind the same contract ([ADR-0092](adr/0092-forks-stored-whole-and-marked-sent-by-personas.md))                                                                                                                                                                                                                                                                                                                                                                                    |
| More than 10 users at `MAX_SUGGESTION_RECORDS` (20,000 decided Suggestion records), or `Suggestions.create`'s p95 over 200 ms | Trimming a user past the cap (built by #686) selects their decided records past the newest 20,000 `for update skip locked`, and Postgres also locks the 20,000 rows the `offset` skips: about 300 heap pages and a megabyte of WAL per run, and a hostile account can run it at every `suggest` call (30 an hour). Take a per-user `pg_advisory_xact_lock` around the trim instead and delete past the newest 20,000 without `for update`, or roll the oldest up monthly ([ADR-0124](adr/0124-decide-suggestions-on-the-server.md), which this would amend)                                                                                                                            |
