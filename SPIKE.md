# Connector spike (ADR-0097)

Branch `chore/connector-spike`, never merged. It answers ADR-0097's question: can claude.ai connect
to Roundtable through Better Auth's `mcp()` plugin, sign in, consent and call a tool? Its findings
feed one hand-built PR later.

What's here:

- **API:** `better-auth`, `@better-auth/mcp`, `@better-auth/cimd` and `@better-auth/oauth-provider`
  pinned at `1.7.30`. `mcp()` + `cimd()` in `apps/api/src/modules/identity/connector.ts`; the
  discovery documents at the root and a stub `/mcp` (Effect's `McpServer`: tool `whoami`, prompt
  `weekly-review`, skill `job-search`) in `connector-routes.ts`; the seven tables in identity's
  `schema.ts` and migration `20261210152612_connector_spike`. Checks in `connector.test.ts`.
- **Web:** `/connect` (`modules/identity/ConnectPage.tsx`), `oauthProviderClient()` in
  `auth-client.ts`, and a test in `ConnectPage.test.tsx`.
- **Edge:** `apps/web/Caddyfile` routes `/mcp` and `/.well-known/oauth-*` to the API, and a
  `SITE_SCHEME` placeholder that `compose.tunnel.yml` sets to `http://` behind a tunnel. The CSP is
  unchanged. `vite.config.ts` proxies the same paths in development.

## Run it on macOS

You need Docker Desktop, Node and pnpm as for normal development, and `cloudflared`
(`brew install cloudflared`). A quick tunnel needs no Cloudflare account. Its hostname changes
every time you start it, and `BETTER_AUTH_URL` must match it, so start the tunnel first.

### A. Without Caddy (`pnpm dev`)

1. Check out the branch and install:

   ```bash
   git fetch origin chore/connector-spike && git checkout chore/connector-spike && pnpm install
   ```

2. Start Postgres and migrate:

   ```bash
   pnpm db:up && pnpm db:migrate
   ```

3. In a second terminal, start the tunnel to Vite and note the `https://<random>.trycloudflare.com`
   it prints:

   ```bash
   cloudflared tunnel --url http://localhost:5173
   ```

   If it fails with `429 … Tunnelstore request failed`, Cloudflare is rate-limiting quick tunnels:
   retry in a few minutes, or use a named tunnel on your own Cloudflare account (see "A named
   tunnel" below).

4. In `.env`, set:

   ```bash
   BETTER_AUTH_URL=https://<random>.trycloudflare.com
   ```

   Keep `BETTER_AUTH_SECRET` set. Optionally set `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` (callback
   `https://<random>.trycloudflare.com/api/auth/callback/github`) to try social sign-in mid-flow,
   and `CONNECTOR_EXTRA_CLIENT_IDS=<url>[,<url>]` if claude.ai sends a `client_id` that isn't on the
   allowlist (see "Questions" below).

5. Start the app:

   ```bash
   pnpm dev
   ```

6. Check the tunnel reaches the API (both should answer; the second with a 401):

   ```bash
   curl -s https://<random>.trycloudflare.com/.well-known/oauth-protected-resource/mcp
   ```

   ```bash
   curl -si -X POST https://<random>.trycloudflare.com/mcp -H 'content-type: application/json' -d '{}'
   ```

7. Sign up at `https://<random>.trycloudflare.com` first. With no `RESEND_API_KEY`, the
   confirmation link is printed in the `pnpm dev` output. Add an Application or two, so `whoami`
   has something to count.

The dev server runs Vite's inline scripts, which the production CSP would block, so this mode
says nothing about the CSP. Mode B does.

### A named tunnel (when quick tunnels are rate-limited)

On a domain whose DNS is on your Cloudflare account. Once, to log in and create the tunnel and
its hostname:

```bash
cloudflared tunnel login
```

```bash
cloudflared tunnel create roundtable-spike
```

```bash
cloudflared tunnel route dns roundtable-spike spike.<your-domain>
```

Then each time, in place of the quick tunnel (port 5173 for mode A, 8080 for mode B):

```bash
cloudflared tunnel run --url http://localhost:5173 roundtable-spike
```

Use `https://spike.<your-domain>` wherever these steps say `https://<random>.trycloudflare.com`.
In mode A, start the app with `SPIKE_HOST=spike.<your-domain> pnpm dev`, so Vite accepts the
host. Afterwards, `cloudflared tunnel delete roundtable-spike` and remove the DNS record.

### B. With `compose.prod.yml` and the real Caddyfile

1. Start the tunnel to Caddy's host port (8080 in `compose.tunnel.yml`):

   ```bash
   cloudflared tunnel --url http://localhost:8080
   ```

2. Build and start the production stack with the tunnel override. `DOMAIN` is the tunnel's host,
   without `https://`:

   ```bash
   DOMAIN=<random>.trycloudflare.com POSTGRES_PASSWORD=local BETTER_AUTH_SECRET="$(openssl rand -base64 32)" docker compose -p roundtable-spike -f compose.prod.yml -f compose.tunnel.yml up --build
   ```

   The override sets `SITE_SCHEME=http://`, so the site addresses become `http://<host>` and
   `http://www.<host>`: Caddy serves plain HTTP and asks Let's Encrypt for nothing. It maps Caddy to
   port 8080 (not 80/443) and sets `NODE_ENV=development` on the API, so it starts without
   `RESEND_API_KEY` and prints the sign-up link to its log:

   ```bash
   docker compose -p roundtable-spike -f compose.prod.yml -f compose.tunnel.yml logs api
   ```

   `BETTER_AUTH_URL` is `https://${DOMAIN}` from `compose.prod.yml`. `ports: !override` needs Docker
   Compose 2.24 or later. Use `-p roundtable-spike`: the production project name is
   `interview-app-prod`, and its data goes to `./prod-data` unless you set `DATA_DIR`.

3. Sign up, confirm with the logged link, and add an Application, as in A.

### Add the connector in claude.ai

1. claude.ai → Settings → Connectors → **Add custom connector**.
2. URL: `https://<random>.trycloudflare.com/mcp`. Leave the OAuth client id and secret empty, or
   choose "Use Anthropic's hosted client metadata" if the dialog offers it.
3. Connect: claude.ai opens the authorization page, which lands on `/connect`. Sign in there (or
   be signed in already), then **Allow**.
4. In a chat, ask "Use Roundtable's whoami tool". Then look for the prompt and the skill (below).
5. Watch the API log as you go: every request is logged, and `/api/auth/oauth2/authorize` shows the
   `client_id` and `scope` claude.ai sent.

## Checklist for the owner (fill in while clicking through)

| ADR-0097 question                                                                                                                  | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does claude.ai connect end to end (sign-in, consent, one tool call)?                                                               | Yes, 2026-12-11, mode A through the named tunnel `spike.roundtableapp.us`, added by the Team plan's Owner as an org custom connector (OAuth, no client id or secret). `whoami` answered `{"name":"Brian","applications":2}`.                                                                                                                                                                                                                                                                            |
| Which `client_id` did claude.ai send? (expected `https://claude.ai/oauth/mcp-oauth-client-metadata`)                               | `https://claude.ai/oauth/mcp-oauth-client-metadata`, the public document (from the `oauth_consents` and token rows; the request log omits the query string).                                                                                                                                                                                                                                                                                                                                            |
| Which scopes did it ask for? (expected `connector offline_access`)                                                                 | `connector offline_access`; a refresh token was issued.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Which `resource` did it send? (expected `https://<host>/mcp`)                                                                      | `https://spike.roundtableapp.us/mcp`. The access token expires an hour after issue (the provider's default).                                                                                                                                                                                                                                                                                                                                                                                            |
| Does claude.ai show the tool `whoami`?                                                                                             | Yes, and it runs (seen from a Claude Code session, which picked up the org connector as "Roundtableapp MCP").                                                                                                                                                                                                                                                                                                                                                                                           |
| Does it show the prompt `weekly-review` (e.g. in the + menu)?                                                                      | claude.ai doesn't list it anywhere (checked 2026-12-11). The owner is fine with people finding prompts in Roundtable instead (see "Ideas for later"). Typing `/week` in Claude Code offers `/mcp__Roundtableapp_MCP__weekly-review`: the client builds the name from the connector's name (set by whoever adds it) and the prompt's `name`, and ignores its `title` ("Weekly job-search review"). The later PR should pick a short prompt `name` and tell the Owner to name the connector "Roundtable". |
| Does it show the skill `job-search`, or only its file as a resource?                                                               | As a resource, `skill://roundtable/job-search/SKILL.md`, in the Claude Code session. Not checked in claude.ai.                                                                                                                                                                                                                                                                                                                                                                                          |
| Mode B: did consent complete in Chromium through the real Caddyfile's CSP (no `form-action` error in the console)?                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Mode B: did discovery reach the API (both `/.well-known/…` documents and the 401 on `/mcp`)?                                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Sign-in mid-flow with email and password: did it go straight on to consent?                                                        | Yes (2026-12-11): signed out, disconnected in claude.ai, connected again; `/connect` showed sign-in, and signing in landed on consent.                                                                                                                                                                                                                                                                                                                                                                  |
| Sign-up mid-flow with email: after clicking the confirmation link, did the flow resume, or land on `/`?                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Sign-in mid-flow with GitHub (and Google, if configured): did it come back to consent?                                             |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| After a refresh (an hour later, or after deleting the access token row), does `whoami` still work?                                 | Yes. claude.ai refreshed twice: at 22:02:46, 7 seconds before the first access token expired, and at 23:04:46, 2 minutes after the second one expired. Each refresh rotated the refresh token (the old one revoked, a new 30-day one issued); the replaced access tokens are not revoked and live out their hour. `whoami` answered after both.                                                                                                                                                         |
| Disconnect (delete your `oauth_consents`, `oauth_access_tokens` and `oauth_refresh_tokens` rows): does claude.ai ask to reconnect? |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Anything claude.ai showed as an error, verbatim:                                                                                   | None.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Findings (from this sandbox, without claude.ai)

Postgres 16 ran locally (Docker Hub refused the `postgres:17` pull with a 429), migrated with
`pnpm db:migrate`. Automated: `apps/api/src/modules/identity/connector.test.ts` (17 tests) and
`apps/web/src/modules/identity/ConnectPage.test.tsx` (2). By hand: the dev API, the built web app
under `vite preview`, and headless Chromium driving the browser half.

### Token kind: opaque, but only with `disableJwtPlugin: true`

- With a `resource` and the default `disableJwtPlugin: false`, the provider issues a **JWT**
  (`isJwtAccessToken = audienceClaim && !opts.disableJwtPlugin` in
  `@better-auth/oauth-provider/dist/authorize-*.mjs`).
- Without the `jwt()` plugin and without `disableJwtPlugin: true`, Better Auth fails at start-up
  with `BetterAuthError: jwt_config`: even sign-up answered 500 when I tried it.
- With `disableJwtPlugin: true` (the spike's setting) the token response is
  `{"token_type":"Bearer","expires_in":3600,"scope":"connector offline_access","refresh_token":…}`
  and the access token is a 32-letter opaque string. It's stored as SHA-256 base64url (no padding)
  in `oauth_access_tokens.token`; `/mcp` hashes the bearer the same way and looks it up on every
  call (with `revoked is null`, `expires_at > now()`, the `connector` scope and the `/mcp`
  resource). `requireMcpAuth` verifies only JWTs, so the spike doesn't use it.
- A side effect of `disableJwtPlugin: true`: client secrets are stored encrypted, not hashed, and
  ID tokens would be signed HS256 with the client secret. Neither matters for CIMD public clients
  with no `openid` scope.

### Checks

| Check                                                                                 | Result                                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery: `/.well-known/oauth-authorization-server/api/auth` and the plain root path | Passed                                                     | `issuer` `<origin>/api/auth`, `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported: ["none"]`, `code_challenge_methods_supported: ["S256"]`, `scopes_supported: ["connector","offline_access"]`, `grant_types_supported: ["authorization_code","refresh_token"]`, no `registration_endpoint`. Also live through Vite.                                                                                                                                                                                                                                                   |
| Discovery: `/.well-known/oauth-protected-resource/mcp` and the plain path             | Passed                                                     | `{"resource":"<origin>/mcp","authorization_servers":["<origin>/api/auth"],"bearer_methods_supported":["header"],"scopes_supported":["connector"],…}`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/mcp` without a token                                                                | Passed                                                     | `401`, `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="connector"`; an unknown token adds `error="invalid_token"`. Every method, `initialize` included, needs a token.                                                                                                                                                                                                                                                                                                                                                                           |
| `/authorize` signed out → `/connect` with the signed query                            | Passed                                                     | `302 /connect?response_type=…&client_id=…&exp=…&ba_iat=…&ba_param=…&sig=…`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `client_id` `http://169.254.169.254/` makes no request                                | Passed                                                     | Not a CIMD candidate (not https), so it's looked up as a stored client: `302 /api/auth/error?error=invalid_client&error_description=client+not+found`. Node's `http.client.request.start` and `undici:request:create` diagnostics channels saw no request, and the transport was never called, even with the id on the allowlist. A control test shows the channels do see the transport's requests.                                                                                                                                                                                                     |
| `client_id` `https://169.254.169.254/` makes no request                               | Passed                                                     | `400 {"error":"invalid_client","error_description":"client_id URL must not target a private or reserved address"}`, before any fetch, even allowlisted. The Node transport also refuses it on its own (`metadata hostname must resolve only to public-routable addresses`).                                                                                                                                                                                                                                                                                                                              |
| Non-allowlisted https `client_id` refused before any fetch                            | Passed                                                     | `400 {"error":"invalid_client","error_description":"client_id URL is not permitted by the server's fetch policy"}`; the transport was never called.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| claude.ai's real CIMD document accepted                                               | Passed                                                     | The live dev API fetched `https://claude.ai/oauth/mcp-oauth-client-metadata` through the real Node transport from this sandbox and stored the client (`name` Claude, redirect `https://claude.ai/api/mcp/auth_callback`, `token_endpoint_auth_method` none, `client_discovery_id` cimd), linked to the `/mcp` resource. The `mcp-2026-07-28` profile accepted its extra `jwt-bearer` grant type.                                                                                                                                                                                                         |
| Round trip authorize → consent → token → `/mcp` `whoami`                              | Passed                                                     | In tests, with a test client whose document a fake transport serves (the real transport refuses every non-public host, so a local metadata server can't be used; the allowlist override admits the test id). By hand, with claude.ai's real `client_id`: headless Chromium signed in at `/connect`, saw "Connect Claude to Roundtable?", clicked Allow, and was sent to `https://claude.ai/api/mcp/auth_callback?code=…&state=…&iss=<origin>/api/auth` (intercepted); the code exchanged at `/oauth2/token` (form body, PKCE, no secret) and `whoami` answered `{"name":"Spike User","applications":3}`. |
| Deny                                                                                  | Passed                                                     | Consent with `accept: false` sends the client to its redirect URI with `error=access_denied`, no code, and stores no consent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Consent through the production CSP in Chromium                                        | Passed, emulated                                           | The built app (`vite preview`) with the Caddyfile's exact CSP added to every response: no CSP violations, and the navigation to claude.ai happened. `form-action 'self'` doesn't apply: Allow is a `fetch` (JSON `{redirect, url}`) followed by a script navigation, not a form submission. Not yet through Caddy itself (below).                                                                                                                                                                                                                                                                        |
| Disconnect                                                                            | Passed: at once                                            | Deleting the user's consent alone leaves the token working (`/mcp` 200), as the research said. Deleting their access and refresh token rows ends `/mcp` at once (401), and the refresh token then gets `400 invalid_grant` ("session not found", a misleading description). Opaque tokens make this immediate; a JWT would have lived until expiry.                                                                                                                                                                                                                                                      |
| Signing out of Roundtable                                                             | Recorded                                                   | The connection outlives the browser session: after deleting the user's `sessions` rows, `/mcp` still answers 200 and the refresh token still refreshes.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `oauthProviderClient()` carries `oauth_query`                                         | Passed                                                     | jsdom: from `/connect?…&sig=…`, `sign-in/email` and `oauth2/consent` bodies carry `oauth_query` with the signed parameters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Tunneled Caddy setup                                                                  | Not run                                                    | `caddy` and `cloudflared` aren't installed here and downloading binaries was refused in this sandbox; Docker could start but couldn't pull images (Docker Hub 429). The Caddyfile is not validated (`caddy validate`). Steps are in mode B above.                                                                                                                                                                                                                                                                                                                                                        |
| Full suites                                                                           | API: 1249 of 1250 passed; web: 71 files, 1102 tests passed | The API failure (`rounds.test.ts`, "refuses a due date that doesn't exist") came from a run that shared `app_test` with other test runs; alone, that file and the connector tests pass (128 tests). Typecheck, `check:effect` and `check:migrations` pass.                                                                                                                                                                                                                                                                                                                                               |

### Things that contradict or extend the research

- **Advertised auth methods.** By default the metadata lists `none`, `client_secret_basic`,
  `client_secret_post` and `private_key_jwt`. Anthropic's docs say that when `private_key_jwt` is
  listed, Claude may present a second, confidential document instead,
  `https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client` (it exists:
  `private_key_jwt`, ES256, `jwks_uri` `https://claude.ai/v1/mcp/jwks`). That id isn't on the
  allowlist, so the spike advertises only `none` (`advertisedMetadata`), and `grantTypes` drops
  `client_credentials`. Whether claude.ai then uses the public document is an owner question.
- **The resource row.** `mcp()` seeds `oauth_resources` (and links each CIMD client to it) once
  per process. If that row is deleted, `/authorize` answers
  `invalid_target: requested resource … does not exist` until the API restarts. Our test
  `reset()` truncates it, so the spike's tests keep and restore the seeded row.
- **No `jwt()`: start-up fails**, not just token issuance (above).
- **Session-independent connections** (above): signing out doesn't disconnect Claude, so
  Disconnect has to delete tokens, not sessions.
- **The research held** on: `loginPage`/`consentPage` required; consent POSTs
  `{accept, scope?, oauth_query}`; `requireMcpAuth` takes an explicit `resource` (and is JWT-only);
  CIMD fetches only public https hosts; deleting a consent leaves tokens working; nothing records
  "last used" (`oauth_access_tokens` has `created_at` and `expires_at` only).
- **`SignInPage` strips the query** on mount (to drop `?error=`), which would have dropped the
  signed request. The spike skips that on `/connect`, and passes the query in social sign-in's
  `callbackURL`.
- **Email sign-up mid-flow** sends a confirmation link whose `callbackURL` is `/`, so the OAuth
  flow is probably lost there: the user would have to connect again from claude.ai. Unverified.
- **The tool's annotations.** Effect's defaults advertise a tool as destructive and open-world;
  `whoami` sets read-only, non-destructive, idempotent, closed-world.
- **MCP protocols.** The server speaks 2026-07-28 (stateless) and 2025-11-25, 2025-06-18 and
  2025-03-26 (sessions). The skill is advertised under the `io.modelcontextprotocol/skills`
  extension and its `SKILL.md` is listed by `resources/list`.

- **Disconnecting in claude.ai doesn't tell Roundtable.** No request reached
  `/api/auth/oauth2/revoke` (checked live 2026-12-11), so the old refresh token stays valid for
  its 30 days. Roundtable needs its own "Disconnect" that deletes the user's consent and tokens,
  as the disconnect check above does.

## Ideas for later: "Open in Claude" from Roundtable

Not part of the connector PR; for the roadmap step that decides what the product does with the
connector (plan it with `/plan-step`). The owner wants people to stay in Roundtable and go to
their AI only for the AI work, then come back.

- **A button with a menu,** wherever a task suits an AI (prepare for an interview, review the
  week): "Open in Claude" opens a new chat with the prompt typed in, and "Copy prompt" works with
  any AI tool. Show "Open in Claude" only to someone who has connected (their `oauth_consents`
  row exists).
- **The links.** `https://claude.ai/new?q=<text>` prefills without sending: checked by hand on
  2026-12-11, though it isn't documented for the web. `claude://claude.ai/new?q=<text>` is
  documented for Claude Desktop and cuts the text at about 14,000 characters. ChatGPT's
  `https://chatgpt.com/?q=<text>` is undocumented and has been reported to send on its own, so
  "Copy prompt" covers it and every other tool.
- **The link carries instructions and ids, never the user's data:** "Using Roundtable, help me
  prepare for the interview in application 8f3c…", and Claude fetches the rest through the
  connector. The data then stays behind the token's checks, is never stale, and stays out of
  browser history, logs and the length limit.
- **Claude's answers link back.** Tool results include the URL of each record's page in
  Roundtable, so Claude's answer leads back to the right screen.
- **Roundtable is where people find the prompts.** claude.ai doesn't list MCP prompts, and Claude Code shows them only as slash commands, so the buttons are how people discover them. The owner chose this on 2026-12-11.
- **One text for both.** The prompt behind the button and the MCP prompt the server offers come
  from the same catalog entry, so they can't drift. Give MCP prompts short `name`s: Claude Code
  shows them as `/mcp__<connector name>__<name>` and ignores `title`.

## Rules this spike bends

- No `docs/dependencies.md` entries for the four Better Auth packages (`pnpm check:deps` fails).
- `connector-routes.ts` (identity) reads applications' table directly and its test imports
  applications' schema (`pnpm check:boundaries` fails; ADR-0023, ADR-0044).
- `/connect`'s words are inline English, not a catalog (ADR-0100, ADR-0102), and its client names
  repeat the API's allowlist by hand.
- `ConnectPage` is rendered by the shell outside the router (in `App.tsx`, by pathname).
- The spike's tests don't pass Oxlint's anti-slop rules (casts of JSON-RPC answers and diagnostics
  messages without `SAFETY:` comments, broad `object`/`unknown` types); the non-test code does.
- No ADR, no `docs/architecture.md` update, no browser (Playwright) test or screenshots, no
  `// Covers:` spec.
- `SignInPage` keeps the query on `/connect` and in social sign-in's `callbackURL` (above).
- `createAuth`, `BetterAuth.layer`, `IdentityLive` and the App take a test-only `metadataFetch`.
- `CONNECTOR_EXTRA_CLIENT_IDS` isn't in `.env.example`; `compose.tunnel.yml` is new.
