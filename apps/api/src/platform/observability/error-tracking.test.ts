import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { Cause, Data, Effect, ErrorReporter, Layer, Redacted } from 'effect';
import { HttpServerError, HttpServerRequest } from 'effect/http';
import type { ErrorEvent } from '@sentry/node';
import { errorTrackingLayer, initErrorTracking, scrubEvent, Sentry } from './error-tracking.js';
import { redactQueryParams } from './redact.js';
import { users } from '../../modules/identity/index.js';
import { env, setupTestApp, signUp, type TestAppOptions } from '#test/helpers';

const DEAD_DATABASE = 'postgres://app:app@localhost:1/nowhere';

describe('scrubEvent', () => {
  it('drops query strings, cookies, bodies and identifying headers', () => {
    const event = scrubEvent({
      type: undefined,
      request: {
        url: 'https://example.com/api/auth/verify-email?token=secret',
        query_string: 'token=secret',
        cookies: { session: 'x' },
        data: '{"password":"hunter2"}',
        headers: { Cookie: 'a=b', authorization: 'Bearer x', 'user-agent': 'test' },
      },
    });

    expect(event.request).toEqual({
      url: 'https://example.com/api/auth/verify-email',
      headers: { 'user-agent': 'test' },
    });
  });

  it('drops only those exact headers', () => {
    const event = scrubEvent({
      type: undefined,
      request: { headers: { 'cookie-policy': 'v1', 'x-authorization': 'none' } },
    });

    expect(event.request?.headers).toEqual({
      'cookie-policy': 'v1',
      'x-authorization': 'none',
    });
  });

  it('handles events without a URL, headers, exception values or Postgres fields', () => {
    const event = scrubEvent(
      { type: undefined, request: {}, exception: { values: [{ type: 'Error' }] } },
      { originalException: new Error('not a database error') },
    );

    expect(event).toEqual({
      type: undefined,
      request: {},
      exception: { values: [{ type: 'Error' }] },
    });
  });

  it('drops query values from breadcrumbs', () => {
    const event = scrubEvent({
      type: undefined,
      breadcrumbs: [
        { message: 'Failed query: select 1 where token = $1\nparams: secret-token' },
        { category: 'http' },
      ],
    });

    expect(event.breadcrumbs).toEqual([
      { message: 'Failed query: select 1 where token = $1\nparams: <redacted>' },
      { category: 'http' },
    ]);
  });

  it('drops the path segment after /reset-password/ from the url, transaction and breadcrumbs', () => {
    const event = scrubEvent({
      type: undefined,
      transaction: 'GET /api/auth/reset-password/abc123',
      request: { url: 'https://example.test/api/auth/reset-password/abc123?callbackURL=x' },
      breadcrumbs: [
        { message: 'GET /api/auth/reset-password/abc123' },
        { category: 'http', data: { url: 'https://example.test/api/auth/reset-password/abc123' } },
        { category: 'http', data: { status_code: 500 } },
      ],
    });

    // The separator after reset-password stays as it was written.
    expect(event.transaction).toMatch(/^GET \/api\/auth\/reset-password[/\\]<redacted>$/);
    expect(event.request?.url).toMatch(
      /^https:\/\/example\.test\/api\/auth\/reset-password[/\\]<redacted>$/,
    );
    expect(event.breadcrumbs).toEqual([
      { message: 'GET /api/auth/reset-password/<redacted>' },
      {
        category: 'http',
        data: { url: 'https://example.test/api/auth/reset-password/<redacted>' },
      },
      { category: 'http', data: { status_code: 500 } },
    ]);
  });

  // Effect's HttpServerError messages name the request's path: "InternalError (GET /api/…)".
  it('drops the path segment after /reset-password/ from exception values', () => {
    const original = new Error('InternalError (GET /api/auth/reset-password/abc123): failed');

    const event = scrubEvent(
      {
        type: undefined,
        exception: {
          values: [
            { type: 'Error', value: original.message },
            { type: 'Error', value: 'RequestParseError (GET /api/auth/reset-password/def456)' },
          ],
        },
      },
      { originalException: original },
    );

    expect(event.exception?.values?.map((v) => v.value)).toEqual([
      'InternalError (GET /api/auth/reset-password/<redacted>): failed',
      'RequestParseError (GET /api/auth/reset-password/<redacted>)',
    ]);
  });

  // Better Auth reads the path through WHATWG URL, which resolves `.` and `..` segments and reads
  // `\` as `/`, so each of these runs the reset route with the token after it. Sentry names the
  // raw path.
  it.each([
    ['a dot segment', '/api/auth/reset-password/./abc123'],
    ['an encoded dot segment', '/api/auth/reset-password/%2e/abc123'],
    ['a segment removed by ..', '/api/auth/reset-password/x)/../abc123'],
    ['a backslash after the route', '/api/auth/reset-password\\abc123'],
    ['a backslash before the route', '/api/auth\\reset-password/abc123'],
    // Node accepts `"` in a request target and WHATWG URL percent-encodes it, so the `..` after
    // it still removes the segment; the same goes for a segment that reads `<redacted>`.
    ['a quote in a segment removed by ..', '/api/auth/reset-password/"/../abc123'],
    ['a <redacted> segment removed by ..', '/api/auth/reset-password/<redacted>/../abc123'],
  ])('drops everything after /reset-password/ when the path has %s', (_, path) => {
    const event = scrubEvent(
      {
        type: undefined,
        transaction: `GET ${path}`,
        request: { url: `https://example.test${path}?callbackURL=x` },
        exception: { values: [{ type: 'Error', value: `InternalError (GET ${path}): failed` }] },
        breadcrumbs: [{ message: `GET ${path}` }, { data: { url: `https://example.test${path}` } }],
      },
      { originalException: new Error('another error') },
    );

    expect(JSON.stringify(event)).not.toContain('abc123');
    expect(event.exception?.values?.[0]?.value).toMatch(/reset-password.<redacted>\): failed$/);
  });

  // A library's error message can quote the whole URL it was given: undici's Request does when
  // the Host header has a user name, and that URL has the request's query string.
  it('drops query strings, fragments and user names from URLs in exception values and breadcrumbs', () => {
    const url = 'http://u:p@localhost/api/auth/verify-email?token=abc123&callbackURL=/#part';

    const event = scrubEvent(
      {
        type: undefined,
        transaction: 'GET /api/auth/verify-email?token=abc123',
        exception: {
          values: [
            { type: 'TypeError', value: `Request cannot be constructed from a URL: ${url}` },
            { type: 'Error', value: 'GET /api/auth/callback/github?code=abc123&state=abc123 x' },
          ],
        },
        breadcrumbs: [{ message: `fetch ${url}` }, { data: { url } }],
      },
      { originalException: new Error('another error') },
    );

    expect(event.exception?.values?.map((v) => v.value)).toEqual([
      'Request cannot be constructed from a URL: http://localhost/api/auth/verify-email',
      'GET /api/auth/callback/github x',
    ]);
    expect(event.transaction).toBe('GET /api/auth/verify-email');
    expect(event.breadcrumbs).toEqual([
      { message: 'fetch http://localhost/api/auth/verify-email' },
      { data: { url: 'http://localhost/api/auth/verify-email' } },
    ]);
  });

  // Each token is cut at its first `?` or `#` after a `/` in one pass: a long path with many
  // slashes and no query string takes time in proportion to its length.
  it('scrubs a long path with many slashes in linear time', () => {
    const path = `/api/auth/${'a/'.repeat(50_000)}`;
    const started = performance.now();

    const event = scrubEvent({
      type: undefined,
      transaction: `GET ${path}`,
      request: { url: `https://example.test${path}` },
      exception: { values: [{ type: 'Error', value: `RequestParseError (GET ${path})` }] },
    });

    expect(performance.now() - started).toBeLessThan(100);
    expect(event.transaction).toBe(`GET ${path}`);
  });

  it('keeps question marks and hashes that follow no path', () => {
    const value = 'Is the column #3 a uuid? and/or? a / b?';

    const event = scrubEvent({
      type: undefined,
      exception: { values: [{ type: 'Error', value }] },
    });

    expect(event.exception?.values?.[0]?.value).toBe(value);
  });

  // Better Auth routes on the resolved path: `\` reads as `/`, and `.`, `..` and `%2e%2e`
  // segments are resolved, so the token can sit in any later segment.
  it.each([
    ['a backslash', 'reset-password\\abc123'],
    ['a dot segment', 'reset-password/x/../abc123'],
    ['an encoded dot segment', 'reset-password/x/%2e%2e/abc123'],
    ['a single-dot segment', 'reset-password/./abc123'],
  ])('drops the whole path after reset-password written with %s', (_, path) => {
    const event = scrubEvent({
      type: undefined,
      transaction: `GET /api/auth/${path}`,
      request: { url: `https://example.test/api/auth/${path}?callbackURL=x` },
    });

    // The separator after reset-password stays as it was written.
    expect(event.transaction).toMatch(/^GET \/api\/auth\/reset-password[/\\]<redacted>$/);
    expect(event.request?.url).toMatch(
      /^https:\/\/example\.test\/api\/auth\/reset-password[/\\]<redacted>$/,
    );
  });

  // Effect's request errors name the path in their message: "RequestParseError (GET <path>): …".
  // The redaction gives back the closing "):" only where it ends the path, so a token in a later
  // segment (`reset-password/x)/../<token>`) still goes.
  const requestError = () =>
    new HttpServerError.RequestParseError({
      request: HttpServerRequest.fromWeb(
        new Request('https://example.test/api/auth/reset-password/abc123?callbackURL=x'),
      ),
      description: 'Invalid URL',
    });

  it("drops the path after reset-password from an Effect request error's message", () => {
    const error = requestError();

    expect(error.message).toContain('abc123');

    const event = scrubEvent(
      { type: undefined, exception: { values: [{ type: 'Error', value: error.message }] } },
      { originalException: error },
    );

    expect(event.exception?.values?.[0]?.value).toBe(
      'RequestParseError (GET /api/auth/reset-password/<redacted>): Invalid URL',
    );
  });

  it('drops the path after reset-password from an exception value it cannot match', () => {
    const event = scrubEvent({
      type: undefined,
      exception: { values: [{ type: 'Error', value: requestError().message }] },
    });

    expect(event.exception?.values?.[0]?.value).toBe(
      'RequestParseError (GET /api/auth/reset-password/<redacted>): Invalid URL',
    );
  });
});

describe('Sentry options', () => {
  const events: ErrorEvent[] = [];

  afterEach(async () => {
    events.length = 0;
    await Sentry.close();
  });

  // Sentry on its own, capturing events as they'd be sent, before scrubEvent.
  const start = (overrides: Partial<typeof env> = {}) =>
    initErrorTracking(
      { ...env, SENTRY_DSN: Redacted.make('https://public@o0.ingest.sentry.io/0'), ...overrides },
      {
        beforeSend: (event) => {
          events.push(event);

          return null;
        },
      },
    );

  // The tests reach the App in-process, so Sentry's HTTP integration never sees their requests
  // and can't show what it would collect from one. These pin the options that decide it.
  it('collects no user, cookies, bodies, query strings, query values or local variables', () => {
    start();

    expect(Sentry.getClient()?.getOptions().dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { allow: ['user-agent', 'content-type', 'origin'] },
        response: false,
      },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
    });
  });

  it('keeps console output out of events', async () => {
    start();
    // Libraries (Better Auth) console.error whole error objects; this one stands in for them.
    const write = process.stdout.write;
    process.stdout.write = () => true;

    try {
      console.log('session=console-secret');
    } finally {
      process.stdout.write = write;
    }

    Sentry.captureException(new Error('after the console'));
    await Sentry.flush(2000);

    expect(events).toHaveLength(1);
    // (Breadcrumbs only: the event's stack context quotes this file, secret included.)
    expect(JSON.stringify(events[0]?.breadcrumbs ?? [])).not.toContain('console-secret');
  });

  it("names the environment, or 'development' without NODE_ENV", () => {
    start({ NODE_ENV: undefined });
    expect(Sentry.getClient()?.getOptions().environment).toBe('development');
  });
});

describe('redactQueryParams', () => {
  it("drops a Drizzle error's parameter values but keeps the SQL and the stack", () => {
    const stack =
      'Error: Failed query: select * from "sessions" where "token" = $1\n' +
      'params: secret-token,other\n' +
      '    at NodePgPreparedQuery.queryWithCache (session.js:41:11)';

    expect(redactQueryParams(stack)).toBe(
      'Error: Failed query: select * from "sessions" where "token" = $1\n' +
        'params: <redacted>\n' +
        '    at NodePgPreparedQuery.queryWithCache (session.js:41:11)',
    );
    expect(redactQueryParams('Failed query: select 1\nparams: a\nb')).toBe(
      'Failed query: select 1\nparams: <redacted>',
    );
    expect(redactQueryParams('some other error')).toBe('some other error');
    // Already described (by the logger or scrubEvent): left alone.
    expect(redactQueryParams('Failed query: select 1\nparams: <redacted: uuid>')).toBe(
      'Failed query: select 1\nparams: <redacted: uuid>',
    );
  });
});

describe('error reporting', () => {
  const events: ErrorEvent[] = [];

  afterEach(() => {
    events.length = 0;
  });

  // Each app starts Sentry when it's built, reporting into `events`, and closes it when closed.
  // It closes when its test finishes, failed or not: only one may be open at a time.
  const capturing = (options: Omit<TestAppOptions, 'errorEvents'> = {}) => {
    const t = setupTestApp({ ...options, errorEvents: events });

    onTestFinished(() => t.close());

    return t;
  };

  const failing = () =>
    capturing({
      sendEmail: async () => {
        throw new Error('Resend is down');
      },
    });

  it('reports a failed email send, which Better Auth itself swallows', async () => {
    const t = failing();
    await t.migrate();
    await t.reset();

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email?token=leak',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email: 'x@example.com', password: 'correct horse battery', name: 'X' },
    });

    // Better Auth still answers 200 ("check your email"): the failure is only visible in Sentry.
    expect(res.statusCode).toBe(200);
    await t.settled();
    await Sentry.flush(2000);
    const event = events.find((e) => e.exception?.values?.[0]?.value === 'Resend is down');

    // Which flow broke (ErrorReporter.attributes on EmailSendFailed), never the address.
    expect(event?.extra).toMatchObject({ emailKind: 'verification' });
    expect(JSON.stringify(event)).not.toContain('x@example.com');
  });

  it('reports the daily email limit once it drops an email', async () => {
    const t = capturing({ env: { EMAIL_LIMIT_PER_DAY: 1 } });
    await t.migrate();
    await t.reset();

    for (const name of ['a', 'b']) {
      await t.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { email: `${name}@example.com`, password: 'correct horse battery', name },
      });
    }

    await t.settled();
    await Sentry.flush(2000);
    const event = events.find((e) => e.exception?.values?.[0]?.type === 'DailyEmailLimitReached');

    expect(event?.extra).toMatchObject({ emailKind: 'verification', limit: 1 });
    expect(t.sentEmails).toHaveLength(1);
  });

  it('reports a crash in one of our own routes, without the query string', async () => {
    const t = capturing({ crashRoute: true });
    const res = await t.inject({ method: 'GET', url: '/api/test-crash?token=leak' });

    expect(res.statusCode).toBe(500);
    await Sentry.flush(2000);
    const event = events.find((e) => e.exception?.values?.[0]?.value === 'route exploded');

    expect(event).toBeDefined();
    // (Not the whole event: it includes this file's source lines as context, which say 'leak'.)
    expect(JSON.stringify(event!.request ?? {})).not.toContain('leak');
  });

  it('keeps query parameters, like a session token, out of database errors', async () => {
    // Sign up on the working database to get a real session cookie.
    const t = setupTestApp();
    await t.migrate();
    await t.reset();
    const { cookie } = await signUp(t);
    const token = decodeURIComponent(cookie.match(/session_token=([^;.]+)/)?.[1] ?? '');
    expect(token).not.toBe('');

    // Same request against an unreachable database: Better Auth's session lookup fails, and
    // Drizzle's error message ends with the query's parameters (here, the raw token).
    const broken = capturing({ databaseUrl: DEAD_DATABASE });

    const res = await broken.inject({
      method: 'GET',
      url: '/api/applications',
      headers: { cookie },
    });

    expect(res.statusCode).toBe(500);
    await Sentry.flush(2000);

    const event = events.find((e) =>
      e.exception?.values?.some((v) => v.value?.startsWith('Failed query:')),
    );

    expect(event).toBeDefined();
    expect(JSON.stringify(event)).not.toContain(token);
    expect(JSON.stringify(event)).toContain(`params: <redacted: string(${token.length})>`);
    // The SQL itself stays: it's what tells you which query failed.
    expect(JSON.stringify(event)).toContain('from \\"sessions\\"');
    await t.close();
  });

  it("adds Postgres's diagnostic fields to a database error, without its values", async () => {
    // Sentry on its own, no App: this checks scrubEvent on a captured error.
    initErrorTracking(
      { ...env, SENTRY_DSN: Redacted.make('https://public@o0.ingest.sentry.io/0') },
      {
        beforeSend: (event, hint) => {
          events.push(scrubEvent(event, hint));

          return null;
        },
      },
    );
    const t = setupTestApp();
    await t.migrate();
    await t.reset();
    const email = `dup-${crypto.randomUUID()}@example.com`;
    const row = { id: crypto.randomUUID(), name: 'Dup', email };
    await t.db.insert(users).values(row);

    const err = await t.db
      .insert(users)
      .values({ ...row, id: crypto.randomUUID() })
      .then(
        () => undefined,
        (error: Error) => error,
      );

    Sentry.captureException(err);
    await Sentry.flush(2000);
    const event = events.find((e) => e.contexts?.postgres);
    expect(event?.contexts?.postgres).toMatchObject({
      code: '23505',
      table: 'users',
      constraint: 'users_email_unique',
    });
    expect(JSON.stringify(event)).not.toContain(email);
    await Sentry.close();
    await t.close();
  });

  it('does not report expected errors like a wrong password', async () => {
    const t = capturing();
    await t.migrate();
    await t.reset();
    const { email } = await signUp(t);

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, password: 'wrong password here' },
    });

    expect(res.statusCode).toBe(401);
    await Sentry.flush(2000);
    expect(events).toHaveLength(0);
  });
});

describe("the reporter, given a request's parse failure as a defect", () => {
  const parseError = (reason: 'BodyTooLarge' | 'Parse') =>
    new HttpServerError.RequestParseError({
      request: HttpServerRequest.fromWeb(new Request('http://localhost/api/reports')),
      reason,
    });

  const reported = (reason: 'BodyTooLarge' | 'Parse') =>
    reportedDefect(new HttpServerError.HttpServerError({ reason: parseError(reason) }));

  // `around` runs the report, for a test that reports inside a Sentry scope of its own.
  const reportedDefect = (defect: Error, around = (report: () => void) => report()) => {
    const events: ErrorEvent[] = [];

    return Effect.runPromise(
      Effect.context<never>().pipe(
        Effect.map((context) =>
          around(() => Effect.runSyncWith(context)(ErrorReporter.report(Cause.die(defect)))),
        ),
        Effect.andThen(Effect.promise(() => Sentry.flush(2000))),
        Effect.provide(
          errorTrackingLayer(
            { ...env, SENTRY_DSN: Redacted.make('https://public@o0.ingest.sentry.io/0') },
            {
              beforeSend: (event) => {
                events.push(event);

                return null;
              },
            },
          ),
        ),
        Effect.as(events),
      ),
    );
  };

  // An HttpApi endpoint reads its payload with Effect.orDie: a body past the limit is a 413.
  it('sends nothing for a body past the size limit', async () => {
    expect(await reported('BodyTooLarge')).toEqual([]);
  });

  it('sends any other one, as an error', async () => {
    const events = await reported('Parse');

    expect(events).toHaveLength(1);
    expect(events[0]?.level).toBe('error');
  });

  // An event takes the level of the scopes it's captured in, unless the capture sets its own.
  it('sends it as an error even when a scope around it sets another level', async () => {
    const events = await reportedDefect(
      new HttpServerError.HttpServerError({ reason: parseError('Parse') }),
      (report) =>
        Sentry.withScope((scope) => {
          scope.setLevel('warning');
          report();
        }),
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.level).toBe('error');
  });

  // Only the HTTP server's own error is the client's 413: another defect that happens to carry
  // a body-too-large parse error as its reason is still one of ours.
  it("sends a defect that isn't the HTTP server's, even with a body-too-large reason", async () => {
    class Wrapped extends Data.TaggedError('Wrapped')<{
      readonly reason: HttpServerError.RequestParseError;
    }> {}

    expect(await reportedDefect(new Wrapped({ reason: parseError('BodyTooLarge') }))).toHaveLength(
      1,
    );
  });

  // Error tracking adds Sentry to the reporters already in place rather than replacing them.
  it('still runs the reporters already in place', async () => {
    const events: ErrorEvent[] = [];
    const existing: string[] = [];
    const defect = new Error('reported twice');

    const existingReporter = ErrorReporter.layer([
      ErrorReporter.make(({ error }) => void existing.push(error.message)),
    ]);

    await Effect.runPromise(
      ErrorReporter.report(Cause.die(defect)).pipe(
        Effect.andThen(Effect.promise(() => Sentry.flush(2000))),
        Effect.provide(
          errorTrackingLayer(
            { ...env, SENTRY_DSN: Redacted.make('https://public@o0.ingest.sentry.io/0') },
            {
              beforeSend: (event) => {
                events.push(event);

                return null;
              },
            },
          ).pipe(Layer.provide(existingReporter)),
        ),
      ),
    );

    expect(existing).toEqual(['reported twice']);
    expect(events).toHaveLength(1);
  });
});
