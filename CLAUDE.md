# Roundtable: agent instructions

Full-stack TypeScript monorepo for tracking job applications. Also a learning project for systems
design, a "software factory" workflow, and real production deploys, so **documentation is part of
every change, not an afterthought.**

## Layout

Organized by module, as a modular monolith ([ADR-0023](docs/adr/0023-modular-monolith-layout.md)):
each module is what a future service or microfrontend would become.

- `apps/api/src`: Effect 4 `HttpApi` + Drizzle ORM + Postgres (ADR-0022).
  - `modules/{applications,identity,email}/`: one folder per module, holding its handlers, its
    Drizzle tables (`schema.ts`) and its colocated tests. `index.ts` is the module's public
    interface. Identity owns Better Auth and the `Authorization` middleware; email owns the
    `Mailer` and sending limits.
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
  - `shell/`: the host. Providers, layout, and which module shows when.
  - `modules/{identity,applications}/`: each exports one root component from `index.ts` and owns
    its own query keys.
  - `design-system/`: our Material-style components on Base UI, styled with CSS Modules and the
    `--ds-*` tokens in `tokens/`, plus the `ThemeProvider` (light, dark, system)
    ([ADR-0024](docs/adr/0024-design-system.md)). Everything is imported from its `index.ts`.
  - `shared/`: web-only plumbing (the API client instance).
  - Component tests: Vitest + jsdom + Testing Library, colocated (`Button.test.tsx`). Query by
    role and label, the way a user finds things, never by class name.
  - `e2e/`: Playwright browser tests against the built app and the real API, at desktop and phone
    sizes; use `expectAccessible` and `screenshotThemes` from `e2e/support.ts` ([ADR-0065](docs/adr/0065-browser-tests-in-ci.md)).
- `packages/contract` (`@roundtable/contract`): the API contract, consumed as TS source, one file
  per module. `src/index.ts` composes the Effect `HttpApi` (endpoints, schemas, errors);
  `src/client/` (`@roundtable/contract/client`) is the typed client generated from it, which the
  web app calls and `client.test.ts` runs against the real server. Everything here ships to the
  browser: no server code. It's the only code the API and web app share.
- `tools/conductor` (`@roundtable/conductor`): the factory's Conductor ([ADR-0075](docs/adr/0075-factory-conductor.md)),
  being built: no dependencies, run by Node as it is, tested with `node --test`. Its `README.md` has
  the design and its rules. Its words are the factory's (`docs/factory/GLOSSARY.md`).
- `infra/`: OpenTofu for production (DigitalOcean droplet, volume, reserved IP, firewall, Cloudflare DNS) and cloud-init. See `infra/README.md`.
- `.github/workflows/factory.yml` and `.github/factory/implementer.md`: the software factory's
  implementer, which builds issues the owner labels `ready` ([ADR-0025](docs/adr/0025-software-factory-implementer.md)).
  Tickets come from the forms in `.github/ISSUE_TEMPLATE/`. The same workflow fixes CI failures on
  factory PRs and on PRs labeled `autofix` ([ADR-0028](docs/adr/0028-software-factory-ci-fixer.md)).
  `.github/workflows/rework.yml` restarts it when the reviewer asks for changes on a factory PR ([ADR-0037](docs/adr/0037-software-factory-rework.md)),
  and once on a review whose findings are all minor ([ADR-0053](docs/adr/0053-review-verdict-from-blocking-findings.md)).
  On a user report's issue it first fetches the report with `.github/factory/fetch-report.sh` (a
  token the agent never sees), and `guard-report-text.sh` takes down what quotes it ([ADR-0041](docs/adr/0041-factory-reads-user-reports.md)).
  `.github/factory/dispatch.sh` (the Factory workflow's gate and `.github/workflows/dispatcher.yml`) builds `ready`
  tickets one at a time, each once the issues blocking it are merged and deployed ([ADR-0047](docs/adr/0047-factory-dispatcher.md)).
  `.github/workflows/sweeper.yml` checks open factory PRs every 20 minutes: it reruns a cancelled CI
  once and labels any other stuck PR `needs-human` with the reason ([ADR-0040](docs/adr/0040-factory-sweeper.md)).
  GitHub's cron runs hours late here, so a Cloudflare Worker (`infra/factory-clock.tf`) starts both sweeps by
  `workflow_dispatch`, and each pings a Better Stack heartbeat that alerts after an hour without a sweep ([ADR-0060](docs/adr/0060-factory-clock.md)).
  The `FACTORY_CONDUCTOR` repository variable, `on`, replaces all that deciding with the Conductor (`tools/conductor/`,
  run by `.github/workflows/conductor.yml`): it starts each workflow above by `workflow_dispatch`, which first runs
  `.github/factory/executor-guard.sh`; `test-conductor-wiring.sh` keeps the two in step ([ADR-0075](docs/adr/0075-factory-conductor.md), [ADR-0077](docs/adr/0077-wire-the-conductor.md)).
  `FACTORY_BATCHES=on` builds a spec's tickets into a `batch/<spec>` branch: `.github/workflows/batch-merge.yml` (no agent,
  `.github/factory/batch-merge.sh`, the batch merger App's token) opens it, merges each reviewed ticket into it once every gate
  passes and it touches no path in `.github/factory/owner-paths`, merges main in (the owner does when main changed a workflow), and opens the batch pull request the owner
  merges once ([ADR-0082](docs/adr/0082-batch-branches-through-the-conductor.md)).
  `.github/workflows/resolve-conflicts.yml` merges main into a factory PR that conflicts with it, after
  every merge and when the sweeper finds one, and has the implementer resolve it; `pnpm check:adrs`
  catches two ADRs taking one number, the usual cause ([ADR-0058](docs/adr/0058-factory-resolves-conflicts.md)).
  After a build, `.github/factory/merge-main.sh` merges in a main that changed only `.github/`, `.claude/`
  or `CLAUDE.md`, which the agent's sandbox can't write, and pushes with a fresh App token ([ADR-0072](docs/adr/0072-factory-merges-main-after-the-build.md)).
  Agent jobs run `.github/actions/isolate-agent` and `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, and
  publish only through `.github/factory/guard-secrets.sh` ([ADR-0029](docs/adr/0029-software-factory-credential-hardening.md)).
  Before the agent starts, main's `.github/factory/install-browsers.sh` installs Chromium for the browser tests, running
  no code from the branch; the reviewer reads the CI run's screenshots ([ADR-0066](docs/adr/0066-factory-writes-and-reads-browser-tests.md)).
  That isolation leaves the lockfile and `node_modules/.bin` read-only, so agents never add a package:
  they stop and name it, and a human adds it ([ADR-0050](docs/adr/0050-factory-adds-no-dependencies.md)).
  Agent jobs keep no dependency cache: theirs would be saved under main ([ADR-0030](docs/adr/0030-factory-code-scanning-findings.md)).
  `.github/workflows/architecture.yml` runs the vendored architecture skills in `.github/factory/skills/`
  and opens `architecture` issues ([ADR-0031](docs/adr/0031-weekly-architecture-review.md)); don't edit those skills, update them from upstream.
  Retro starts it when a spec's batch closes; the Monday run is a backstop that `.github/factory/select-architecture.sh`
  skips when main hasn't changed since a review ([ADR-0067](docs/adr/0067-architecture-review-per-batch.md)).
  `.github/workflows/review.yml` and `.github/factory/reviewer.md`: the reviewer agent, which
  comments on every PR but Dependabot's once CI is green ([ADR-0026](docs/adr/0026-software-factory-reviewer.md),
  [ADR-0033](docs/adr/0033-review-every-pull-request.md)). `.github/factory/post-review.sh` sets the verdict from the blocking findings ([ADR-0053](docs/adr/0053-review-verdict-from-blocking-findings.md)),
  edits its one comment on each re-review and posts a short new one when it asks for changes, so Auto-fix sees it ([ADR-0046](docs/adr/0046-review-posts-new-comment-on-changes.md)).
  Review, Rework and the sweeper set the `factory` commit status through `.github/factory/factory-status.sh`:
  pending while the factory works on a commit, success when it's the owner's turn ([ADR-0063](docs/adr/0063-factory-status-check.md)).
  `.github/workflows/retro.yml` and `.github/factory/retro.md`: when every sub-issue of a spec closes, the batch
  retrospective reads how the factory built it, from the trails `.github/factory/agent-trail.sh` keeps of each agent run,
  and opens one `retro` issue of fixes to the factory's environment ([ADR-0064](docs/adr/0064-factory-retro-per-batch.md)).
  `.github/workflows/mutation.yml`: Stryker on the web app and the API, nightly on main in shards
  (`tools/stryker/shard.mjs`, [ADR-0078](docs/adr/0078-shard-the-nightly-mutation-run.md)), advisory;
  not on pull requests ([ADR-0027](docs/adr/0027-mutation-testing-stryker.md), [ADR-0039](docs/adr/0039-nightly-mutation-and-security-audit.md)),
  except CI's run on a mutation ticket's one file, which the reviewer reads ([ADR-0069](docs/adr/0069-stryker-on-mutation-pull-requests.md)).
  It then tops up to five open tests-only `mutation` tickets, one per file, through `.github/factory/file-mutation-issue.sh`,
  labeled `ready` by the workflow, which the dispatcher accepts on that kind of ticket only ([ADR-0051](docs/adr/0051-nightly-mutation-tickets.md), [ADR-0052](docs/adr/0052-more-mutation-tickets-behind-the-owners.md)).
  They build in their own lane, beside the owner's tickets, and `.github/workflows/mutation-merge.yml` (no agent,
  `.github/factory/mutation-merge.sh`) merges a pull request for one that changes only a module's test files, once it's
  up to date, green and reviewed ✅; anything else stays the owner's ([ADR-0080](docs/adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)).
  One that removes a test or an assertion merges only when CI's killed-set check (`tools/stryker/killed-set.mjs`)
  shows its tests still detect every mutant the base's did ([ADR-0083](docs/adr/0083-mutation-merge-checks-the-killed-set.md)).
  One that adds Stryker disable comments to the ticket's file (`next-line`, or a short `disable` … `restore` pair, [ADR-0087](docs/adr/0087-verify-disable-restore-pairs.md)) merges only with the `stryker-disables`
  status: Review's `verify` job switches them off, and every mutant they hide survives the PR's tests and those the
  verifier agent (`.github/factory/verifier.md`) writes to kill them, with every run of PR code sandboxed (`.github/factory/sandbox.sh`, `tools/stryker/disables.mjs`, [ADR-0084](docs/adr/0084-verify-stryker-disables.md)).
  `.github/workflows/security-audit.yml` and `.github/factory/auditor.md`: the nightly security
  auditor (skipped when main hasn't changed), which runs throwaway tests and files private draft advisories ([ADR-0036](docs/adr/0036-weekly-security-audit.md), [ADR-0039](docs/adr/0039-nightly-mutation-and-security-audit.md)).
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
pnpm --filter @roundtable/web test:browser # Playwright (ADR-0065); needs `pnpm db:up` and, once, `pnpm --filter @roundtable/web exec playwright install chromium`
pnpm --filter @roundtable/web test:mutation # Stryker: which web code no test really checks (ADR-0027)
pnpm --filter @roundtable/api test:mutation # the same for the API: minutes, a test database per worker
pnpm check          # lint + format + typecheck + Effect diagnostics + dependency register + ADRs + boundaries + tests + migrations: run before every commit
```

## Rules for every change

1. **Work on a branch and open a PR.** Never commit straight to `main`. Name the branch after
   the change, with its commit type as a prefix: `fix/denial-report-pnpm-fallback`,
   `feat/review-every-pr`, `docs/branch-naming`. The owner gives standing permission for this:
   if your environment assigns a generic branch name (a session id) or says to push only there,
   create and push a descriptively named branch from `main` instead, without asking. One branch
   per PR; after a merge, start the next change on a new branch from `main`. (The factory's branches are named by its
   action, `claude/issue-<n>-…`.)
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
   "Last updated" date.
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
   checks all of this against `main` and replays the deploy.
6. **API contract:** request and response shapes live in `packages/contract`, in the module's file. Validate every
   request body and param with them (the `HttpApi` does this before handlers run). The client
   encodes request bodies with the same schemas before sending them, so a transformation must
   work in both directions (see `Text` in `applications.ts`). `apps/api/test/contract.test.ts` pins
   what the schemas accept and fails if the endpoints differ from the routes served. A new
   error needs a user-facing message in `client/errors.ts`.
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
    folder in `modules/` (API and web, as needed), a file in `packages/contract`, and a line in
    `docs/architecture.md`.
12. **Design system** (ADR-0024): UI goes through `design-system/`, never raw `<button>` or
    `<input>` styling in a module, and only `design-system/` imports `@base-ui/react`. Styles use
    the `--ds-*` tokens, never raw colors or font sizes, so every theme applies. A module's own
    `.module.css` handles only its layout. A new component gets a folder in
    `design-system/components/` with its CSS module and test, and an export in `index.ts`.

## Conventions

- Conventional commit subjects (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`).
- Lint is Oxlint only (ADR-0021): core, TypeScript and React hooks rules, plus the vendored
  anti-slop rules (`tools/oxlint/anti-slop/`). In `.oxlintrc.json`, always write rules with their
  plugin prefix (`typescript/no-namespace`); a bare name can resolve to another plugin's rule
  and silently do nothing. Fix findings, don't suppress them: put a `// SAFETY:` comment stating the checked
  invariant before any type assertion, parse input with Effect Schema instead of passing
  `unknown` or `object` around, and let `pnpm lint:fix` add blank lines. Update the plugin only through the
  `install-anti-slop` skill.
- TypeScript 7 (the native Go port, `^7.0`). Vite, Vitest, tsx and esbuild strip types
  themselves and Oxlint has no type-aware rules on. Two tools use the compiler: `tsc`, and
  `@effect/tsgo` (`check:effect`), which ships Effect-patched builds **for specific TypeScript
  versions**. Upgrade TypeScript only to a version `@effect/tsgo`'s release supports (its README
  lists them), and check the same before adding another compiler-based tool.
- GitHub Actions: pin third-party actions (anything outside `actions/*` and `github/*`) to a full
  commit SHA with the version in a comment. Dependabot keeps the pins current. Give every workflow
  an explicit `permissions:` block (default `contents: read`). Every job sets `timeout-minutes` (GitHub's
  default is 6 hours, so a hung step blocks a PR for that long). Steps after an agent runs: see
  ADR-0072 for where they may run git (`test-checkout-before-agent.sh` checks it).
  The repository also only runs actions on its allowlist (Settings → Actions → General): GitHub's
  own, `docker/*`, `pnpm/action-setup`, `opentofu/setup-opentofu`, `anthropics/claude-code-action`,
  and `oven-sh/setup-bun` at the one commit the Claude action uses. A new third-party action, or a
  bump that changes an action's own nested actions, fails at startup until the owner allows it.

## Effect conventions

The API is moving to Effect 4 ([ADR-0022](docs/adr/0022-effect-for-the-api.md), steps in
`docs/roadmap.md`). These come from mistakes made in the spike
([findings](docs/research/2026-11-effect-spike.md)):

- **Versions:** `effect` and `@effect/*` are pinned exactly and upgraded together (Dependabot's
  `effect` group). `effect/http-api` and `@effect/vitest` are marked unstable: a bump may need code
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
