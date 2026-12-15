import type { ErrorEvent } from '@sentry/node';
import { createHash } from 'node:crypto';
import { Effect, Layer, Redacted, Schema } from 'effect';
import { HttpRouter } from 'effect/http';
import { HttpApi } from 'effect/http-api';
import {
  RoundtableApi,
  type DocumentKind,
  type NewSuggestion,
  type Suggestion,
} from '@roundtable/contract';
import { appWebHandler } from '../src/server.js';
import { Database } from '../src/platform/database/effect.js';
import { Personas, Suggestions } from '../src/modules/personas/index.js';
import { createDb } from '../src/platform/database/promise.js';
import { runMigrations } from '../src/platform/database/migrate.js';
import { EmailTransport, type Email, type SendEmail } from '../src/modules/email/index.js';
import type { MetadataFetch } from '../src/modules/identity/index.js';
import { GitHubIssues, type NewIssue, type OpenedIssue } from '../src/modules/support/index.js';
import { loadEnv, type Env } from '../src/platform/config/env.js';
import { scrubEvent } from '../src/platform/observability/error-tracking.js';
import { createLogger } from '../src/platform/observability/logging.js';
import { testDatabaseUrl } from './test-database.js';

export const env = loadEnv({
  DATABASE_URL: testDatabaseUrl,
  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  BETTER_AUTH_URL: 'http://localhost:5173',
});

/** A JSON request body: what tests send, valid or deliberately not. */
// `undefined` properties are allowed because JSON.stringify drops them, as a client would.
export type Json =
  string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json | undefined };

export interface InjectRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Readonly<Record<string, string>>;
  payload?: Json;
}

export interface Cookie {
  name: string;
  value: string;
  /** Set-Cookie attributes the tests check: what makes a session cookie safe. */
  httpOnly: boolean;
  secure: boolean;
  sameSite?: string;
}

export interface InjectResponse {
  statusCode: number;
  /** Lower-case names. `set-cookie` is parsed into `cookies` instead. */
  headers: Readonly<Record<string, string>>;
  cookies: readonly Cookie[];
  body: string;
  json<T = unknown>(): T;
}

export interface TestAppOptions {
  env?: Partial<Env>;
  /** Replaces the mailer that captures emails in `sentEmails` (e.g. with one that throws). */
  sendEmail?: SendEmail;
  /** Point the app at another database, e.g. an unreachable one to test outages. */
  databaseUrl?: string;
  /**
   * Opens report issues instead of GitHub (capture them, or throw). Without it the app has no
   * token, so issues are skipped, as in development.
   */
  openIssue?: (issue: NewIssue) => Promise<OpenedIssue>;
  /** Opens report issues with this layer instead, for failures `openIssue` can't make. */
  githubIssues?: Layer.Layer<GitHubIssues>;
  /** Where the app's log lines go; logging is off otherwise. */
  logStream?: { write(line: string): void };
  /** Add GET /api/test-crash, which throws 'route exploded': for error-reporting tests. */
  crashRoute?: boolean;
  /**
   * Turn error tracking on, scrubbed as in production, capturing each event here instead of
   * sending it. Sentry has one client per process: one such app at a time (a second throws until
   * the first closes, so close it when its test finishes, failed or not).
   */
  errorEvents?: ErrorEvent[];
  /** Serves the Connector's clients' metadata documents, in place of the Node transport. */
  metadataFetch?: MetadataFetch;
}

/**
 * Whether an app capturing `errorEvents` is open. Sentry keeps one client per process, so a
 * second such app would take the events of the first, whose tests then see none.
 */
let capturingApp = false;

/** Sentry only starts with a DSN; this one is never sent to, since beforeSend drops events. */
const TEST_SENTRY_DSN = Redacted.make('https://public@o0.ingest.sentry.io/0');

/**
 * A test app on the test database, reached through `inject` with no network. Tests use only
 * `inject` and the helpers below, never the server framework, so the server behind it can change
 * (ADR-0022 step 4) while the same tests keep checking the same behaviour.
 */
export function setupTestApp(options: TestAppOptions = {}) {
  const { errorEvents } = options;

  // Before opening anything, so a refused app leaves no pool behind.
  if (errorEvents && capturingApp) {
    throw new Error(
      'Another app capturing errorEvents is still open: close it first, or share one app in this file.',
    );
  }

  // For migrations and resets: test-only work the App knows nothing about, as in production.
  const admin = createDb(env.DATABASE_URL, 'roundtable-test-admin');
  const sentEmails: Email[] = [];
  // Identity sends its emails after answering: each send, until a test waits for it.
  const backgroundSends: Promise<void>[] = [];

  const appEnv: Env = {
    ...env,
    ...options.env,
    ...(options.databaseUrl && { DATABASE_URL: Redacted.make(options.databaseUrl) }),
    ...(errorEvents && { SENTRY_DSN: TEST_SENTRY_DSN }),
  };

  const { handler, dispose } = appWebHandler({
    env: appEnv,
    log: createLogger({ stream: options.logStream, enabled: Boolean(options.logStream) }),
    emailTransport: EmailTransport.fromPromise(
      options.sendEmail ??
        (async (email) => {
          sentEmails.push(email);
        }),
    ),
    githubIssues:
      options.githubIssues ?? (options.openIssue && GitHubIssues.fromPromise(options.openIssue)),
    onBackgroundSend: (sent) => void backgroundSends.push(sent),
    metadataFetch: options.metadataFetch,
    errorTracking: errorEvents && {
      // Capture instead of sending anywhere.
      beforeSend: (event, hint) => {
        errorEvents.push(scrubEvent(event, hint));

        return null;
      },
    },
    extraRoutes: options.crashRoute
      ? HttpRouter.add('GET', '/api/test-crash', Effect.die(new Error('route exploded')))
      : undefined,
  });

  // Only once the app is built: an app that failed to start holds no Sentry client.
  if (errorEvents) capturingApp = true;

  const inject = (request: InjectRequest) => injectWeb(handler, request);

  return {
    inject,
    /**
     * A fetch that reaches this app in-process, for clients that take one (like the web app's typed
     * client). Like a browser on the same origin, it sends `cookie` with every request.
     */
    fetchAs:
      (cookie?: string): typeof globalThis.fetch =>
      (input, init) => {
        const request = new Request(input, init);

        if (cookie) request.headers.set('cookie', cookie);

        return handler(request);
      },
    /** Every route the server answers, as "METHOD /path", except Better Auth's `/api/auth/*`. */
    routes: () => answeredRoutes(inject),
    db: admin.db,
    sentEmails,
    /** Waits for every email identity started sending in the background, including any it starts meanwhile. */
    settled: async () => {
      while (backgroundSends.length > 0) await Promise.all(backgroundSends.splice(0));
    },
    migrate: () => runMigrations(admin.db),
    /**
     * Empties every table in `public`, whichever module owns it. Drizzle's migration history is
     * in its own `drizzle` schema, so it stays.
     */
    reset: async () => {
      // A send still running from the test before would otherwise land in the next one.
      while (backgroundSends.length > 0) await Promise.allSettled(backgroundSends.splice(0));
      sentEmails.length = 0;

      // Every table but oauth_resources: the OAuth server writes its one row, the /mcp resource
      // (ADR-0097), once per instance and never again, so emptying it would leave every later
      // /authorize answering invalid_target. It's configuration, the same in every test.
      const { rows } = await admin.pool.query<{ name: string }>(
        `select quote_ident(tablename) as name from pg_tables
         where schemaname = 'public' and tablename <> 'oauth_resources'`,
      );

      if (rows.length > 0) {
        await admin.pool.query(`truncate table ${rows.map((row) => row.name).join(', ')}`);
      }
    },
    /** Stops the App (closing its pools, flushing Sentry) and the test's own connections. */
    close: async () => {
      try {
        await dispose();
        await admin.pool.end();
      } finally {
        // Even if closing fails, so the next app reports its own failure, not "still open".
        if (errorEvents) capturingApp = false;
      }
    },
  };
}

/** `name=value` from each Set-Cookie header, with the value URL-decoded. */
export function parseSetCookies(setCookies: readonly string[]): Cookie[] {
  return setCookies.map((line) => {
    const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
    const separator = pair.indexOf('=');
    const raw = pair.slice(separator + 1);
    const flags = attributes.map((attribute) => attribute.toLowerCase());
    const sameSite = flags.find((flag) => flag.startsWith('samesite='))?.slice('samesite='.length);

    const cookie: Cookie = {
      name: pair.slice(0, separator),
      value: raw,
      httpOnly: flags.includes('httponly'),
      secure: flags.includes('secure'),
    };

    if (sameSite) cookie.sameSite = sameSite;

    try {
      cookie.value = decodeURIComponent(raw);
    } catch {
      // Not percent-encoded: keep it as sent.
    }

    return cookie;
  });
}

type WebHandler = (request: Request) => Promise<Response>;

async function injectWeb(handler: WebHandler, request: InjectRequest): Promise<InjectResponse> {
  // A JSON body is sent the way a browser or client would: serialised, with its content type.
  // GET and DELETE carry no body, as with a real client.
  const hasBody =
    request.payload !== undefined && request.method !== 'GET' && request.method !== 'DELETE';

  const headers = new Headers(request.headers);

  if (hasBody && !headers.has('content-type')) headers.set('content-type', 'application/json');

  const res = await handler(
    new Request(new URL(request.url, 'http://localhost'), {
      method: request.method,
      headers,
      body: hasBody ? JSON.stringify(request.payload) : undefined,
    }),
  );

  const body = await res.text();
  const responseHeaders: Record<string, string> = {};

  res.headers.forEach((value, name) => {
    if (name !== 'set-cookie') responseHeaders[name] = value;
  });

  return {
    statusCode: res.status,
    headers: responseHeaders,
    cookies: parseSetCookies(res.headers.getSetCookie()),
    body,
    json: () => JSON.parse(body),
  };
}

/**
 * The contract's endpoints that the running server actually answers. Unauthenticated, every
 * applications endpoint stops at the session check (401) and the public ones answer (200); an
 * endpoint the server doesn't serve gets the router's 404 instead.
 */
async function answeredRoutes(inject: (request: InjectRequest) => Promise<InjectResponse>) {
  const declared: { method: InjectRequest['method']; path: string }[] = [];

  HttpApi.reflect(RoundtableApi, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      if (isInjectMethod(endpoint.method))
        declared.push({ method: endpoint.method, path: endpoint.path });
    },
  });

  const answered: string[] = [];

  for (const { method, path } of declared) {
    const url = path.replace(':id', crypto.randomUUID());
    const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
    const res = await inject({ method, url, payload: hasBody ? {} : undefined });

    if (res.statusCode !== 404) answered.push(`${method} ${path}`);
  }

  return answered.sort();
}

const isInjectMethod = (method: string): method is InjectRequest['method'] =>
  ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method);

export type TestApp = ReturnType<typeof setupTestApp>;

/**
 * Finds (and removes) the most recent email sent to `to` whose subject contains `subject`, once
 * the emails identity sends after answering are out.
 */
export async function takeEmail(t: TestApp, to: string, subject: string): Promise<Email> {
  await t.settled();

  const index = t.sentEmails.findLastIndex((e) => e.to === to && e.subject.includes(subject));

  if (index === -1) throw new Error(`no "${subject}" email to ${to}`);

  return t.sentEmails.splice(index, 1)[0]!;
}

/** The link in an email, as a path the test app can `inject` (the email has the public origin). */
export function linkPath(email: Email): string {
  const match = email.text.match(/https?:\/\/\S+/);

  if (!match) throw new Error(`no link in email: ${email.text}`);
  const url = new URL(match[0]);

  return url.pathname + url.search;
}

/**
 * Saves `items` as pending Suggestions on the Application's Fork of `kind` through personas'
 * `Suggestions.create`, as the Connector will, and answers them in Suggestion order. Rejects with
 * `create`'s error, if it fails. The Application must be the user's and saved, with a Fork.
 */
export async function seedSuggestions(
  userId: string,
  personaId: string,
  applicationId: string,
  kind: DocumentKind,
  items: readonly NewSuggestion[],
  jobDescription: string | null = null,
): Promise<Suggestion[]> {
  const created = await Effect.runPromise(
    Suggestions.use((suggestions) =>
      suggestions.create(userId, personaId, applicationId, kind, jobDescription, items),
    ).pipe(
      Effect.provide(
        Suggestions.layer.pipe(
          Layer.provide(Personas.layer),
          Layer.provideMerge(Database.layer(env.DATABASE_URL)),
        ),
      ),
    ),
  );

  return [...created];
}

/** A Suggestion record as a test reads it: its outcome and when it was decided, null while pending. */
export interface SuggestionRecord {
  readonly id: string;
  readonly outcome: 'accepted' | 'accepted_all' | 'dismissed' | 'expired' | null;
  readonly decidedAt: Date | null;
}

/**
 * The Suggestion records with ids `ids`, in that order, read with SQL: modules other than personas
 * may not import its tables. One with no record is left out.
 */
export async function suggestionRecords(
  t: TestApp,
  ids: readonly string[],
): Promise<SuggestionRecord[]> {
  const { rows } = await t.db.$client.query<SuggestionRecord>(
    `select id, outcome, decided_at as "decidedAt" from suggestion_records where id = any($1::uuid[])`,
    [ids],
  );

  return ids.flatMap((id) => rows.filter((row) => row.id === id));
}

/** Signs up through the real endpoint without verifying the email. No session yet. */
export async function signUpUnverified(
  t: TestApp,
  email = `user-${crypto.randomUUID()}@example.com`,
  password = 'correct horse battery',
) {
  const res = await t.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: { origin: env.BETTER_AUTH_URL },
    payload: { email, password, name: 'Test User' },
  });

  if (res.statusCode !== 200) throw new Error(`sign-up failed: ${res.statusCode} ${res.body}`);

  return { email, password, res };
}

/**
 * Signs up a new user, clicks the verification link like a real user, and returns the session
 * cookie that verification sets.
 */
export async function signUp(t: TestApp, email?: string, password?: string) {
  const signedUp = await signUpUnverified(t, email, password);

  const verify = await t.inject({
    method: 'GET',
    url: linkPath(await takeEmail(t, signedUp.email, 'Confirm your email')),
  });

  if (verify.statusCode !== 302) {
    throw new Error(`verification failed: ${verify.statusCode} ${verify.body}`);
  }

  const cookie = verify.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

  if (!cookie.includes('session_token')) throw new Error('verification did not sign in');

  const session = await t.inject({
    method: 'GET',
    url: '/api/auth/get-session',
    headers: { cookie },
  });

  return {
    email: signedUp.email,
    password: signedUp.password,
    cookie,
    user: session.json<{ user: { id: string } }>().user,
  };
}

/** The Connector's client the tokens below are issued to: a stand-in for claude.ai's. */
const CONNECTOR_TEST_CLIENT = 'https://connector-test.example/client-metadata';

export interface ConnectorTokenOptions {
  /** Default: an hour from now. */
  readonly expiresAt?: Date;
  readonly revoked?: boolean;
  /** Default: `connector` and `offline_access`, as the OAuth server grants. */
  readonly scopes?: readonly string[];
  /** Default: this app's `<origin>/mcp`. */
  readonly resource?: string;
}

/**
 * A Connector access token for user `userId`, inserted the way the OAuth server stores one (its
 * SHA-256, base64url), so a test can call /mcp without the authorize, consent and token round
 * trip, which identity's oauth-server.test.ts covers. Written with SQL: identity's tables are its own.
 */
export async function connectorToken(
  t: TestApp,
  userId: string,
  options: ConnectorTokenOptions = {},
): Promise<string> {
  const token = crypto.randomUUID().replaceAll('-', '');
  const hashed = createHash('sha256').update(token).digest('base64url');

  await t.db.$client.query(
    `insert into oauth_clients (id, client_id, redirect_uris, created_at, updated_at)
     values ($1, $1, array['https://connector-test.example/callback'], now(), now())
     on conflict (client_id) do nothing`,
    [CONNECTOR_TEST_CLIENT],
  );

  await t.db.$client.query(
    `insert into oauth_access_tokens
       (id, token, client_id, user_id, resources, scopes, expires_at, created_at, revoked)
     values ($1, $2, $3, $4, $5, $6, $7, now(), $8)`,
    [
      crypto.randomUUID(),
      hashed,
      CONNECTOR_TEST_CLIENT,
      userId,
      [options.resource ?? `${new URL(env.BETTER_AUTH_URL).origin}/mcp`],
      options.scopes ?? ['connector', 'offline_access'],
      options.expiresAt ?? new Date(Date.now() + 3_600_000),
      options.revoked ? new Date() : null,
    ],
  );

  return token;
}

/** A JSON-RPC message an MCP client sends: a request with an `id`, or a notification without. */
export interface RpcMessage {
  readonly jsonrpc: '2.0';
  readonly id?: number;
  readonly method: string;
  readonly params?: { readonly [key: string]: Json };
}

/** A POST to /mcp with `token` as its bearer (none if undefined), as an MCP client sends one. */
export function mcpPost(
  t: TestApp,
  token: string | undefined,
  message: RpcMessage,
  session?: string,
) {
  return t.fetchAs()(`${new URL(env.BETTER_AUTH_URL).origin}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(session && { 'mcp-session-id': session }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(message),
  });
}

/** A JSON-RPC answer: its result, for the caller to decode with the method's own schema, or its error. */
const RpcAnswer = Schema.Struct({
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ code: Schema.Number, message: Schema.String })),
});

export type RpcAnswer = typeof RpcAnswer.Type;

const readRpcAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(RpcAnswer));

/** The answer in `res`, whether it came as JSON or as one SSE event. */
export async function rpcAnswer(res: Response): Promise<RpcAnswer> {
  const text = await res.text();
  const data = text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)?.[1];

  if (!data) throw new Error(`no JSON-RPC answer: ${res.status} ${text}`);

  return readRpcAnswer(data);
}

/** What `tools/call` answers: MCP's CallToolResult, the parts the tests read. */
const CallToolResult = Schema.Struct({
  isError: Schema.optional(Schema.Boolean),
  structuredContent: Schema.optional(Schema.Unknown),
  content: Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
});

const readCallToolResult = Schema.decodeUnknownSync(CallToolResult);

/** A tool's answer: whether it's an error, its structured result, and its text. */
export interface ToolAnswer {
  readonly isError: boolean;
  readonly structured: unknown;
  readonly text: string;
}

/**
 * An initialized MCP session on /mcp as `token`'s user, with `call` for any method and `tool`
 * for `tools/call`.
 */
export async function mcpSession(t: TestApp, token: string) {
  const init = await mcpPost(t, token, {
    jsonrpc: '2.0',
    id: 0,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'roundtable-test', version: '0' },
    },
  });

  if (init.status !== 200) throw new Error(`initialize failed: ${init.status}`);

  const session = init.headers.get('mcp-session-id') ?? undefined;

  await init.text();
  await (
    await mcpPost(t, token, { jsonrpc: '2.0', method: 'notifications/initialized' }, session)
  ).text();

  let id = 0;

  const call = async (method: string, params?: { readonly [key: string]: Json }) =>
    rpcAnswer(await mcpPost(t, token, { jsonrpc: '2.0', id: ++id, method, params }, session));

  return {
    call,
    async tool(name: string, args: { readonly [key: string]: Json } = {}): Promise<ToolAnswer> {
      const { result, error } = await call('tools/call', { name, arguments: args });

      if (result === undefined) throw new Error(`tools/call ${name} failed: ${error?.message}`);

      const answer = readCallToolResult(result);

      return {
        isError: answer.isError ?? false,
        structured: answer.structuredContent,
        text: answer.content.map((part) => part.text ?? '').join(''),
      };
    },
  };
}
