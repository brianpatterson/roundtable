# Roundtable: agent instructions

Full-stack TypeScript monorepo for tracking job applications. Also a learning project for systems
design, a "software factory" workflow, and real production deploys, so **documentation is part of
every change, not an afterthought.**

## Layout

Organized by module, as a modular monolith ([ADR-0023](docs/adr/0023-modular-monolith-layout.md)):
each module is what a future service or microfrontend would become.

- `apps/api/src`: Effect 4 `HttpApi` + Drizzle ORM + Postgres (ADR-0022).
  - `modules/<name>/`: one folder per module, holding its handlers, its Drizzle tables
    (`schema.ts`) and its colocated tests. `index.ts` is the module's public interface. The
    modules and what each owns are in the table under "Modules" in `docs/architecture.md`; for
    example, identity owns Better Auth and the `Authorization` middleware.
  - `platform/`: infrastructure every module uses: `config/env.ts` (environment variables),
    `database/` (the Effect `Database`, the Promise Drizzle for Better Auth, migrations),
    `observability/` (logging, Sentry, redaction).
  - `server.ts` is the App: it assembles the modules (the only file that knows them all) and
    owns both database pools, Sentry, and the logging/error reporting around the server. Run it
    through one of its two adapters, `serveApp` (Node, used by `main.ts`) or `appWebHandler`
    (in-process, used by tests); callers pass only `{ env, log }`.
  - `apps/api/test/`: tests of the whole app (contract, typed client, production wiring) and
    `helpers.ts`, which every test imports as `#test/helpers`.
- `apps/web/src`: React 19 + Vite SPA. TanStack Query for server state; calls `/api/*` through
  the typed client from `@roundtable/contract/client` (Vite proxies to the API).
  - `shell/`: the host. Providers, layout, and which module shows when, plus its own catalog
    (`en.ts`) and `i18n.ts`, which assembles every catalog (ADR-0102).
  - `modules/<name>/`: each exports its pages, the hooks other modules use and its catalog
    (`en.ts`) from `index.ts`, and owns its own query keys. The shell maps routes to the pages (ADR-0049); `docs/architecture.md`
    lists both.
  - `design-system/`: our Material-style components on Base UI, styled with CSS Modules and the
    `--ds-*` tokens in `tokens/`, plus the `ModeProvider` (light, dark, system: `data-mode`) and the `ThemeProvider` (the Theme: `data-theme`)
    ([ADR-0024](docs/adr/0024-design-system.md)). Everything is imported from its `index.ts`.
  - `shared/`: web-only plumbing (the API client instance, and in `i18n/` the `errors` catalog).
  - Component tests: Vitest + jsdom + Testing Library, colocated (`Button.test.tsx`). Query by
    role and label, the way a user finds things, never by class name.
  - `e2e/`: Playwright browser tests against the built app and the real API, at desktop and phone
    sizes; use `checkLooks` from `e2e/support.ts` ([ADR-0065](docs/adr/0065-browser-tests-in-ci.md)), the axe scan
    and screenshots in one pass through every Theme and Mode (`expectAccessible` or
    `screenshotThemes` alone when a state needs only one). Each pass adds its own time to the
    test's timeout, so don't reach for `test.slow()` when a test takes more of them. CI runs
    each project (desktop, phone) in a job of its own.
    Each spec's first line is `// Covers: <module>[, <module>…]`, the folders it exercises under
    `modules/` (or `shell`), its own first: the review then sees its screenshots when they change.
    Specs import `test` and `expect` from `e2e/support.ts`, never `@playwright/test` (Oxlint
    refuses it): its `test` fails any test whose page breaks production's Content-Security-Policy
    (read from the Caddyfile).
- `packages/contract` (`@roundtable/contract`): the API contract, consumed as TS source, one file
  per module. `src/index.ts` composes the Effect `HttpApi` (endpoints, schemas, errors);
  `src/client/` (`@roundtable/contract/client`) is the typed client generated from it, which the
  web app calls and `client.test.ts` runs against the real server. Everything here ships to the
  browser: no server code. It's the only code the API and web app share.
- `tools/conductor` (`@roundtable/conductor`): the factory's Conductor ([ADR-0075](docs/adr/0075-factory-conductor.md)),
  on since 2026-11-28: no dependencies, run by Node as it is, tested with `node --test`. Its `README.md` has
  the design and its rules. Its words are the factory's (`docs/factory/GLOSSARY.md`).
- `infra/`: OpenTofu for production (DigitalOcean droplet, volume, reserved IP, firewall, Cloudflare DNS) and cloud-init. See `infra/README.md`.
- `.github/workflows/`, `.github/factory/`: the software factory (agents that build, review, fix and
  merge the owner's `ready` tickets; Dependabot's bumps; nightly mutation and security runs).
  `docs/factory/README.md` maps each workflow, script and prompt to its ADR: read it before
  changing any of them.
- `compose.prod.yml`, `apps/*/Dockerfile`, `apps/web/Caddyfile`: the production runtime.
- `docs/`: `architecture.md` (current state), `adr/` (decisions), `dependencies.md` (dependency register), `roadmap.md` (where this is going), `agents/` (how the agent skills use this repo).

## Commands

```bash
pnpm db:up          # start Postgres (dbs: app, app_test)
pnpm dev            # web :5173 + api :3001
pnpm db:generate    # after editing schema.ts: writes a SQL migration to apps/api/drizzle/
pnpm db:migrate     # apply migrations to the dev db
pnpm check:boundaries # imports respect module boundaries (ADR-0023)
pnpm check:adrs     # every ADR has its own number and one row in docs/adr/README.md (ADR-0058)
pnpm check:migrations # new migrations work with the previous release, replayed pre then post (ADR-0073); needs `pnpm db:up` and origin/main
pnpm check:effect   # Effect diagnostics (mistakes tsc can't see, e.g. an Effect that is never run)
pnpm check:scripts  # ShellCheck, actionlint and every test-*.sh, as CI's check job runs them
pnpm --filter @roundtable/web test:browser # Playwright (ADR-0065); needs `pnpm db:up` and, once, `pnpm --filter @roundtable/web exec playwright install chromium`
pnpm --filter @roundtable/web test:mutation # Stryker: which web code no test really checks (ADR-0027)
pnpm --filter @roundtable/api test:mutation # the same for the API: minutes, a test database per worker
pnpm check          # lint + format + typecheck + Effect diagnostics + dependency register + ADRs + boundaries + scripts + tests + migrations: run before every commit
```

## Rules for every change

1. **Work on a branch and open a PR.** Never commit straight to `main`. Name the branch after
   the change, with its commit type as a prefix: `fix/denial-report-pnpm-fallback`,
   `feat/review-every-pr`, `docs/branch-naming`. The owner gives standing permission for this:
   if your environment assigns a generic branch name (a session id) or says to push only there,
   create and push a descriptively named branch from `main` instead, without asking. One branch
   per PR; after a merge, start the next change on a new branch from `main`. (The factory's branches are named by its
   action, `claude/issue-<n>-…`.) A Ticket of a Batch built by hand uses that name too,
   `claude/issue-<n>-<slug>`, with its pull request into `batch/<spec>`. Leave the Ticket open after
   merging: the Conductor then starts the batch merger, which records the merge and closes the
   Ticket with its marker (ADR-0088). Don't close it yourself.
   A PR needn't be up to date with `main` to merge (ADR-0035), but update it first ("Update
   branch") when it adds a migration or changes dependencies: a deploy rollback can't undo a migration.
   Small fixes found along the way that are outside the PR's purpose (a wrong command in a doc, a
   typo, a stale comment) go in their own commit in the same PR, not a PR of their own: a PR costs a
   CI run and a review. List them in the description under **Incidental changes**.
2. **Dependencies:** adding, removing or replacing a package means updating `docs/dependencies.md`
   with its purpose, the main alternative, and why this one won. `pnpm check:deps` enforces this.
   pnpm refuses versions published in the last 24 hours (`minimumReleaseAge`, a supply-chain
   safeguard). If `pnpm add` writes a `minimumReleaseAgeExclude` entry into
   `pnpm-workspace.yaml`, don't keep it: revert the files and pin the newest version old enough.
3. **Decisions:** any choice that's hard to reverse or crosses components (data model, new
   service, hosting, auth, caching, a new pattern) gets an ADR in `docs/adr/` from `template.md`,
   plus a row in `docs/adr/README.md`. Never edit an accepted ADR's decision. Supersede it with a
   new one instead.
4. **Architecture doc:** if a change touches components, the data model, the API surface,
   environments or scale limits, update `docs/architecture.md` (diagrams included) and its
   "Last updated" date. A row in its §8 ("Known limits") defers work, which is the owner's
   decision (ADR-0105): never add one on your own to settle a review finding, Auto-fix included;
   leave the finding for the owner. The exception is `/plan-step`'s local review, where the owner
   has triaged the finding and decided to defer it.
5. **Schema changes:** edit the module's `schema.ts`, run `pnpm db:generate --name <what_changed>`, and commit
   the generated folder (`apps/api/drizzle/<timestamp>_<name>/`). Never edit a migration that has been merged. CI fails if the schema and migrations
   drift. Every migration must work with the **previous release's code**, because a failed deploy
   rolls back the code but not the database (ADR-0014). A migration that removes or tightens
   schema the previous release uses (a drop, `SET NOT NULL`, a type change, a new unique or check
   constraint, an enum value removed) is **post-deploy**: generate it on its own with a name
   ending in `_postdeploy` (`pnpm db:generate --name drop_job_url_postdeploy`), and it runs only
   after the deploy is healthy ([ADR-0073](docs/adr/0073-post-deploy-migrations.md)). So a change
   that both adds and removes generates twice, the additions first. A column dropped post-deploy
   is made nullable or given a default first; a rename is add, copy and make the old one
   nullable, switch the code, then drop the old column post-deploy; never `RENAME`. New tables
   are free: their indexes and constraints stay in the same migration. `pnpm check:migrations`
   checks all of this against `main` and replays the deploy. It can't
   check this one: a new value in an enum the app stores ships in two releases, readable first and
   saved second ([ADR-0137](docs/adr/0137-ship-a-new-enum-value-in-two-releases.md)).
6. **API contract:** request and response shapes live in `packages/contract`, in the module's file (the one
   exception: the Connector's MCP tools, called by MCP clients and never by the browser, have their schemas in
   `modules/connector/tools.ts`). Validate every
   request body and param with them (the `HttpApi` does this before handlers run). The client
   encodes request bodies with the same schemas before sending them, so a transformation must
   work in both directions (see `Text` in `applications.ts`). `apps/api/test/contract.test.ts` pins
   what the schemas accept and fails if the endpoints differ from the routes served. A new
   error needs an entry in `client/errors.ts`'s record: its catalog key, with any numbers it shows
   as `values`, and that key's English in the web app's `errors` catalog
   (`apps/web/src/shared/i18n/en.ts`, [ADR-0102](docs/adr/0102-each-module-owns-its-catalog.md)).
   `ApiError.message` stays English, for logs and Sentry, and is never shown.
7. **Tests:** API behavior changes need a test next to the module it covers
   (`modules/<name>/*.test.ts`); only whole-app tests go in `apps/api/test/`. Tests hit the real `app_test`
   database through `t.inject()` from `setupTestApp()` in `#test/helpers`, never the server
   framework directly, so the server can change underneath them (ADR-0022). Don't mock the
   database. Use `signUp()` from the same file to get a session cookie.
8. **Auth and tenancy:** every endpoint that touches user data is in a group behind the
   `Authorization` middleware, and every query filters on the `CurrentUser` it provides.
   Another user's rows are a 404, never a 403 (a malformed id is a 400 from the params schema,
   which reveals nothing). Add a cross-user test for any new resource.
9. **Config:** new environment variables go in `platform/config/env.ts` (an Effect Schema read through
   `Config`), `.env.example` (documented), and, if production needs them, `compose.prod.yml` and
   `.env.prod.example`. A secret (a key, password, token, or a URL that contains one) is a
   `Secret` there, so it's a `Redacted` that prints as `<redacted>`: unwrap it with
   `Redacted.value` only where it's handed to the library that uses it, and add it to the leak
   test in `platform/config/env.test.ts`. Never commit secrets. `.env` is git-ignored.
10. **Infrastructure:** changes to `infra/` must pass `tofu fmt -check`, `tofu validate` and
    `infra/test-cloud-init.sh`. Never run `tofu apply` yourself; a human reviews the plan and
    applies it.

11. **Modules** (ADR-0023): put code in the module it belongs to, and import another module only
    through its `index.ts`. Modules never import `server.ts` or `shell/`; `platform/` and
    `shared/` never import modules; a module queries only its own tables. Any module's tables may reference `users`; a
    link to another module's rows is a plain id, what others refer to is archived rather than
    deleted, and no transaction spans two modules ([ADR-0044](docs/adr/0044-links-between-modules.md)). `pnpm check:boundaries` enforces the import rules and the foreign-key rule (only identity's `users` may be a foreign key across modules); the rest of ADR-0044 is checked in review. A new module gets a
    folder in `modules/` (API and web, as needed), a file in `packages/contract` (unless, like the
    connector, nothing in the browser calls it), and a line in `docs/architecture.md`.
12. **Design system** (ADR-0024): UI goes through `design-system/`, never raw `<button>` or
    `<input>` styling in a module, and only `design-system/` imports `@base-ui/react`. Styles use
    the `--ds-*` tokens, never raw colors or font sizes, so every theme applies. A module's own
    `.module.css` handles only its layout. A new component gets a folder in
    `design-system/components/` with its CSS module and test, and an export in `index.ts`.

    **Text** ([ADR-0100](docs/adr/0100-ui-text-in-message-catalogs.md), ADR-0102): every word
    the web app shows comes from a catalog, never written inline. A module reads only its own
    namespace, `modules/<name>/en.ts`, with `useTranslation('<name>')`, never
    `useTranslation('errors')`: a component shows an API error with `useErrorText()` from
    `shared/i18n/`, never `error.message`. ADR-0102's `errorText` takes the `errors` namespace's
    `t` as its second argument, `errorText(error, t)`, for text shown outside render (below). The shell has `shell/en.ts`, assembled with the rest in `shell/i18n.ts`.
    The design system shows no words of its own: text a component shows by itself, punctuation
    included, is a required prop its caller fills. In a catalog:
    - keys grouped by the file that shows them, camelCase after it (`Schedule.tsx`'s
      `schedule.title`), and words two or more of the module's files show under `common`
      (`common.cancel`); modules never share keys;
    - an enum's labels typed `Record<Status, string>` under a camelCase group, keyed by the
      enum's own values as they are (`interviewType.recruiter_screen`), so a new value fails
      `tsc` until it has one;
    - placeholders as `{{name}}`, counts as i18next plurals (`skill_one`, `skill_other`), never a
      ternary;
    - a link or emphasis inside a sentence through `<Trans>` with a named component, never split
      into two keys;
    - every form a sentence needs, never a case change in code: "the resume" mid-sentence is its
      own key, not `toLowerCase()` of "Resume", which some languages get wrong.

    A plain function that builds text takes `t: TFunction<'<name>'>` from its caller rather than
    calling the global `i18next.t`, which wouldn't re-render when the language changes. The one
    exception is text shown outside render, such as the shell's query cache showing an error in
    a snackbar: it calls `i18next.getFixedT(null, '<name>')` when it shows it. Component
    tests render the English catalog (`test-setup.ts`) and keep asking for the plain words.

## Conventions

- Conventional commit subjects (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`).
- Lint is Oxlint only (ADR-0021): core, TypeScript and React hooks rules, plus the vendored
  anti-slop rules (`tools/oxlint/anti-slop/`). In `.oxlintrc.json`, always write rules with their
  plugin prefix (`typescript/no-namespace`); a bare name can resolve to another plugin's rule
  and silently do nothing. Fix findings, don't suppress them: put a `// SAFETY:` comment stating the checked
  invariant before any type assertion, parse input with Effect Schema instead of passing
  `unknown` or `object` around, and let `pnpm lint:fix` add blank lines. Update the plugin only through the
  `install-anti-slop` skill.
- TypeScript 7 (the native Go port), pinned exactly in the root `package.json` so a minor
  release can't arrive before `@effect/tsgo` supports it: never give it a range. Vite, Vitest, tsx
  and esbuild strip types themselves and Oxlint has no type-aware rules on. Two tools use the compiler: `tsc`, and
  `@effect/tsgo` (`check:effect`), which ships Effect-patched builds **for specific TypeScript
  versions**. Upgrade TypeScript only to a version `@effect/tsgo`'s release supports (its README
  lists them), and check the same before adding another compiler-based tool.
- GitHub Actions: pin third-party actions (anything outside `actions/*` and `github/*`) to a full
  commit SHA with the version in a comment. Dependabot keeps the pins current. Give every workflow
  an explicit `permissions:` block (default `contents: read`). Every job sets `timeout-minutes` (GitHub's
  default is 6 hours, so a hung step blocks a PR for that long).
  The repository also only runs actions on its allowlist (Settings → Actions → General): GitHub's
  own, `docker/*`, `pnpm/action-setup`, `opentofu/setup-opentofu`, `anthropics/claude-code-action`,
  and `oven-sh/setup-bun` at the one commit the Claude action uses. A new third-party action, or a
  bump that changes an action's own nested actions, fails at startup until the owner allows it.

## Effect conventions

The API is moving to Effect 4 ([ADR-0022](docs/adr/0022-effect-for-the-api.md), steps in
`docs/roadmap.md`). These come from mistakes made in the spike
([findings](docs/research/2026-11-effect-spike.md)):

- **Versions:** `effect` and `@effect/*` are pinned exactly and upgraded together (Dependabot's
  `effect` group), except `@effect/tsgo`, which moves with `typescript` in a group of its own
  (see TypeScript 7 under Conventions). `effect/http-api` and `@effect/vitest` are marked unstable: a bump may need code
  changes, so read its diff.
- **Errors:** define them with `Schema.TaggedError`. Handle them with `Effect.catchTag`,
  `catchTags` or `Match`, never by comparing or switching on `_tag`, and never build a `{ _tag }`
  object by hand: the anti-slop Effect rules reject both. Expected outcomes (401, 404) set
  `readonly [ErrorReporter.ignore] = true`, or Sentry reports them as errors.
- **Services:** `Context.Service` with a static `layer`; methods with `Effect.fn`. Yield the
  service, and let requirements propagate to where the app is assembled.
- **Route requirements are per request.** `Layer.provide` on the router doesn't satisfy a
  handler's own requirements; resolve the service while building the route (`Layer.unwrap`). The
  type error shows up far from the route, where the server is assembled ("Expected 2 arguments").
- **Schemas work in both directions.** A typed client _encodes_ what you pass, so a transform
  like `Schema.Trim` means the value must already be trimmed in code. Untrusted input is decoded
  (and trimmed) on the server.
- **Promise boundaries stay at the edges** (Better Auth's handler, the Promise-based Drizzle
  instance it uses). Never run an Effect inside a Promise callback that holds a resource: an
  interrupted request leaked a pooled connection that way in the spike. When a library calls
  back with Promises (Better Auth's email hooks), capture the context while building its layer
  and run the service with `Effect.runPromiseWith(context)`, as identity's `BetterAuth.layer`
  does for the `Mailer` and for Better Auth's own unexpected errors: the callback then logs and reports like a route.
- **Report failures you handle** with `ErrorReporter.report(cause)` rather than calling Sentry,
  and give the error `[ErrorReporter.attributes]` for what helps triage (the email kind): the
  reporter sends them as `extra`. Never put user data in them.
- **Tests:** `@effect/vitest`. `it.effect` runs on a simulated clock (time passes only through
  `TestClock.adjust`); use `it.live` for anything that waits on real time or I/O
  (`test/effect-testing.test.ts`). Tests still hit the real `app_test` database.
- **`pnpm check:effect` must pass.** Fix findings rather than suppressing them. The only rule
  switched off is `unstableApiUsage`, because ADR-0022 accepted those APIs.

## Agent skills

### Planning a roadmap step

`/plan-step` (`.claude/skills/plan-step/`) takes a step from grilling to a filed batch: docs PR,
spec and tickets drafted for the owner, then `scripts/file-batch.sh` files them with their
sub-issues and blocking edges. It applies an open `retro` issue first, in one PR that closes it;
`/plan-step <retro>` does only that.

### Issue tracker

GitHub issues, written with the headings of `.github/ISSUE_TEMPLATE/`; the factory builds the
owner's `ready` issues one at a time, once their blockers (native issue dependencies) are deployed. See `docs/agents/issue-tracker.md`.

### Triage labels

The skills' roles mapped to the factory's labels (`ready-for-agent` is `ready`, `ready-for-human`
is `needs-human`). See `docs/agents/triage-labels.md`.

### Domain docs

Two contexts: the product's `GLOSSARY.md` and the factory's `docs/factory/GLOSSARY.md` (each in place of `CONTEXT.md`), and one `docs/adr/`. See `docs/agents/domain.md`.
