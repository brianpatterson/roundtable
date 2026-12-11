import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { Effect, ErrorReporter, Layer, Redacted, Schema } from 'effect';
import { AuthConfig } from '@roundtable/contract';
import {
  BetterAuth,
  configuredProviders,
  createAuth,
  refusingNul,
  reportingFailures,
} from './better-auth.js';
import { createDb, PromiseDatabase } from '../../platform/database/promise.js';
import { Sentry } from '../../platform/observability/error-tracking.js';
import { createLogger, effectLoggerLayer } from '../../platform/observability/logging.js';
import { EmailTransport, Mailer, type Email } from '../email/index.js';
import { env, setupTestApp, signUp } from '#test/helpers';

const startSocialSignIn = (t: ReturnType<typeof setupTestApp>, provider: string) =>
  t.inject({
    method: 'POST',
    url: '/api/auth/sign-in/social',
    headers: { origin: env.BETTER_AUTH_URL },
    payload: { provider, callbackURL: '/', errorCallbackURL: '/' },
  });

// One rule decides which providers are configured: the sign-in page's buttons (auth-config) and
// what Better Auth accepts must never disagree.
describe('configured sign-in providers', () => {
  const both = setupTestApp({
    env: {
      GITHUB_CLIENT_ID: 'gh-id',
      GITHUB_CLIENT_SECRET: Redacted.make('gh-secret'),
      GOOGLE_CLIENT_ID: 'google-id',
      GOOGLE_CLIENT_SECRET: Redacted.make('google-secret'),
    },
  });

  const none = setupTestApp();

  afterAll(async () => {
    await both.close();
    await none.close();
  });

  it('offers and accepts every provider with credentials', async () => {
    const config = await both.inject({ method: 'GET', url: '/api/auth-config' });

    expect(Schema.decodeUnknownSync(AuthConfig)(config.json())).toEqual({
      providers: ['github', 'google'],
    });

    for (const [provider, host] of [
      ['github', 'github.com'],
      ['google', 'accounts.google.com'],
    ] as const) {
      const start = await startSocialSignIn(both, provider);

      expect(start.statusCode).toBe(200);
      expect(new URL(start.json<{ url: string }>().url).host).toBe(host);
    }
  });

  it('needs both the client id and the secret', () => {
    expect(configuredProviders({ ...env, GITHUB_CLIENT_ID: 'gh-id' })).toEqual([]);
    expect(
      configuredProviders({ ...env, GOOGLE_CLIENT_SECRET: Redacted.make('google-secret') }),
    ).toEqual([]);
  });

  it('offers and accepts none without credentials', async () => {
    const config = await none.inject({ method: 'GET', url: '/api/auth-config' });

    expect(Schema.decodeUnknownSync(AuthConfig)(config.json())).toEqual({ providers: [] });
    expect((await startSocialSignIn(none, 'github')).statusCode).toBeGreaterThanOrEqual(400);
  });
});

// Better Auth's handler is a plain Request → Response outside our routes' error handling:
// identity reports its failures through ErrorReporter instead, exactly once.
describe('an unexpected Better Auth failure', () => {
  const events: ErrorEvent[] = [];
  const lines: string[] = [];

  const broken = setupTestApp({
    databaseUrl: 'postgres://app:app@localhost:1/nowhere',
    errorEvents: events,
    logStream: { write: (line) => void lines.push(line) },
  });

  afterAll(() => broken.close());

  it('is logged and reported once, marked as Better Auth, without the user input', async () => {
    const email = `outage-${crypto.randomUUID()}@example.com`;
    const password = 'correct horse battery staple';

    const res = await broken.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, password },
    });

    expect(res.statusCode).toBe(500);
    await Sentry.flush(2000);

    const reported = events.filter((event) =>
      event.exception?.values?.some((value) => value.type === 'BetterAuthFailed'),
    );

    expect(reported).toHaveLength(1);
    expect(reported[0]!.extra).toMatchObject({ source: 'better-auth' });

    // The report names what failed, and keeps the original failure (the outage) as its cause.
    const values = reported[0]!.exception?.values ?? [];

    expect(values.find((value) => value.type === 'BetterAuthFailed')?.value).toBe(
      'Unexpected error in Better Auth',
    );
    expect(values.length).toBeGreaterThan(1);
    expect(lines.map((line) => JSON.parse(line).msg)).toContain('Unexpected error in Better Auth');

    for (const output of [JSON.stringify(events), ...lines]) {
      expect(output).not.toContain(email);
      expect(output).not.toContain(password);
    }
  });
});

/** Better Auth on its own, on the test database: for what the App's requests can't reach. */
function standaloneAuth() {
  const { db, pool } = createDb(env.DATABASE_URL, 'roundtable-test-admin');
  const auth = createAuth(db, env, async () => {}, createLogger({ enabled: false }));

  return { auth, close: () => pool.end() };
}

describe("Better Auth's handler, reporting failures", () => {
  const reported: Error[] = [];
  const request = new Request(`${env.BETTER_AUTH_URL}/api/auth/ok`);

  const handle = (outcome: () => Promise<Response>) =>
    reportingFailures(outcome, (error) => void reported.push(error))(request);

  beforeEach(() => {
    reported.length = 0;
  });

  it('passes its answers through and ignores 4xx, which are normal traffic', async () => {
    for (const status of [200, 302, 401, 403, 499]) {
      expect((await handle(async () => new Response(null, { status }))).status).toBe(status);
    }

    expect(reported).toEqual([]);
  });

  it('reports the 5xx it answers itself, and passes them through', async () => {
    const res = await handle(async () => new Response('{}', { status: 500 }));

    expect(res.status).toBe(500);
    expect(await res.text()).toBe('{}');
    expect(reported.map((error) => error.message)).toEqual(['Answered 500']);
  });

  it('reports what it throws and answers a bare 500', async () => {
    const crash = new Error('crash');
    const crashed = await handle(() => Promise.reject(crash));
    const thrownString = await handle(() => Promise.reject('a string'));

    for (const res of [crashed, thrownString]) {
      expect(res.status).toBe(500);
      expect(await res.text()).toBe('');
    }

    expect(reported).toHaveLength(2);
    expect(reported[0]).toBe(crash);
    expect(reported[1]?.message).toBe('Non-Error thrown in auth');
    expect(reported[1]?.cause).toBe('a string');
  });
});

describe("Better Auth's handler, refusing NUL characters", () => {
  let called = 0;

  const ok = async () => {
    called++;

    return new Response(null, { status: 200 });
  };

  const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

  interface Sent {
    readonly path?: string;
    readonly headers?: Readonly<Record<string, string>>;
  }

  const JSON_TYPE = { 'content-type': 'application/json' };

  const post = (body: string, { path = '/api/auth/x', headers = JSON_TYPE }: Sent = {}) =>
    refusingNul(ok)(
      new Request(`${env.BETTER_AUTH_URL}${path}`, { method: 'POST', body, headers }),
    );

  beforeEach(() => {
    called = 0;
  });

  it.each<[string, string, Sent?]>([
    ['a value', '{"name":"a\\u0000b"}'],
    ['a nested value', '{"a":[{"b":"\\u0000"}]}'],
    ['a key', '{"a\\u0000":1}'],
    ['a form field', 'name=a%00b', { headers: FORM }],
    ['a form key', 'a%00=b', { headers: FORM }],
    [
      'a form in capitals',
      'name=a%00b',
      { headers: { 'content-type': 'Application/X-WWW-Form-Urlencoded' } },
    ],
    ['a form without a content type', 'name=a%00b', { headers: {} }],
    ['a form that also parses as JSON', '"&name=a%00b&x"', { headers: FORM }],
    [
      'a form whose type names JSON only in a parameter',
      'name=a%00b',
      { headers: { 'content-type': 'text/plain; profile="application/json"' } },
    ],
    [
      'JSON with a JSON suffix type',
      '{"a":"\\u0000"}',
      { headers: { 'content-type': 'application/merge-patch+json' } },
    ],
    ['the raw body', 'a\u0000b'],
    ['the query', '{}', { path: '/api/auth/reset-password?token=%00' }],
    ['a query key', '{}', { path: '/api/auth/x?a%00=b' }],
    ['the path', '{}', { path: '/api/auth/reset-password/%00' }],
    ['JSON nested 50,000 deep', `${'['.repeat(50_000)}"\\u0000"${']'.repeat(50_000)}`],
  ])(
    'answers a 400 for one in %s, without calling Better Auth',
    async (_where, body, options = {}) => {
      const res = await post(body, options);

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        code: 'INVALID_TEXT',
        message: expect.stringContaining('NUL'),
      });
      expect(called).toBe(0);
    },
  );

  it.each<[string, string, Sent?]>([
    ['JSON without one', '{"name":"a\\\\u0000b"}'],
    ['a body that is not JSON', 'a=b'],
    ['an empty body', ''],
    ['a form with an escaped percent sign', 'name=100%2500', { headers: FORM }],
    ['JSON that spells %00 as text', '{"name":"100%00"}'],
    [
      'JSON in a capitalized type, spelling %00',
      '{"name":"100%00"}',
      { headers: { 'content-type': 'Application/JSON; charset=utf-8' } },
    ],
    ['a query without one', '{}', { path: '/api/auth/verify-email?token=abc&callbackURL=%2F' }],
    ['JSON nested 50,000 deep without one', `${'['.repeat(50_000)}"a"${']'.repeat(50_000)}`],
  ])('passes %s through', async (_what, body, options = {}) => {
    expect((await post(body, options)).status).toBe(200);
    expect(called).toBe(1);
  });

  it('passes a request without a body through', async () => {
    const res = await refusingNul(ok)(new Request(`${env.BETTER_AUTH_URL}/api/auth/x`));

    expect(res.status).toBe(200);
    expect(called).toBe(1);
  });
});

// Better Auth turns rate limiting on only when NODE_ENV is production, which it reads once, when
// it loads. Each test switches it on for its own instance, and checks our limits per client IP.
describe('rate limits', () => {
  const t = setupTestApp();
  let auth: ReturnType<typeof standaloneAuth>;

  beforeAll(() => t.migrate());
  beforeEach(async () => {
    await t.reset();
    auth = standaloneAuth();
    (await auth.auth.$context).rateLimit.enabled = true;
  });
  afterAll(async () => {
    await auth.close();
    await t.close();
  });

  const post = (path: string, payload: Record<string, string>, ip = '203.0.113.7') =>
    auth.auth.handler(
      new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: env.BETTER_AUTH_URL,
          'x-forwarded-for': ip,
        },
        body: JSON.stringify(payload),
      }),
    );

  /** The status of each of `count` requests, all from one IP. */
  const statuses = async (count: number, request: (i: number) => Promise<Response>) => {
    const result: number[] = [];

    for (let i = 0; i < count; i++) result.push((await request(i)).status);

    return result;
  };

  it('allows 5 password reset requests an hour', async () => {
    const reset = () =>
      post('/request-password-reset', { email: 'someone@example.com', redirectTo: '/' });

    expect(await statuses(6, reset)).toEqual([200, 200, 200, 200, 200, 429]);
    // Per IP: another client isn't blocked.
    expect(
      (await post('/request-password-reset', { email: 'a@example.com' }, '203.0.113.8')).status,
    ).toBe(200);
  });

  it('allows 5 verification emails an hour', async () => {
    const resend = () => post('/send-verification-email', { email: 'someone@example.com' });

    expect(await statuses(6, resend)).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('allows 10 sign-ups an hour', async () => {
    const signUp = (i: number) =>
      post('/sign-up/email', {
        email: `user-${i}@example.com`,
        password: 'correct horse battery',
        name: 'Test User',
      });

    expect(await statuses(11, signUp)).toEqual([...Array(10).fill(200), 429]);
  });

  it("allows 3 Connector authorize requests in 10 seconds, as Better Auth's sign-in", async () => {
    // A client id off the allowlist, and no other parameters: refused, sent to Better Auth's
    // error page (302) without a fetch, but still counted.
    const authorize = () =>
      auth.auth.handler(
        new Request(
          `${env.BETTER_AUTH_URL}/api/auth/oauth2/authorize?client_id=${encodeURIComponent('https://evil.example/client.json')}`,
          { headers: { 'x-forwarded-for': '203.0.113.7' } },
        ),
      );

    expect(await statuses(4, authorize)).toEqual([302, 302, 302, 429]);
  });
});

describe('telemetry', () => {
  it('is off: Better Auth sends nothing about this app', async () => {
    const { auth, close } = standaloneAuth();

    // Better Auth skips telemetry under tests whatever the option says, so this pins the option.
    expect(auth.options.telemetry).toEqual({ enabled: false });
    await close();
  });
});

// Only some answers send an email: a reset for an existing account, a sign-up for a new address.
// The answer can't wait for it, or how long it takes says which case it was. The mailer here
// stays blocked until the test releases it: an answer that waited for it would never come.
describe("sending Better Auth's emails", () => {
  const delivered: Email[] = [];
  let release = () => {};
  const blocked = new Promise<void>((resolve) => (release = resolve));

  const accounts = setupTestApp();

  const t = setupTestApp({
    sendEmail: async (email) => {
      await blocked;
      delivered.push(email);
    },
  });

  beforeAll(async () => {
    await accounts.migrate();
    await accounts.reset();
  });
  afterAll(async () => {
    release();
    await t.close();
    await accounts.close();
  });

  it('answers before the email is sent, then sends it', async () => {
    const { email: existing } = await signUp(accounts);
    const created = `new-${crypto.randomUUID()}@example.com`;

    const reset = await t.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email: existing, redirectTo: '/reset-password' },
    });

    const signedUp = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email: created, password: 'correct horse battery', name: 'Someone' },
    });

    expect([reset.statusCode, signedUp.statusCode]).toEqual([200, 200]);
    expect(delivered).toEqual([]);

    release();
    await t.settled();

    expect(delivered.map(({ to, kind }) => ({ to, kind }))).toEqual([
      { to: existing, kind: 'password-reset' },
      { to: created, kind: 'verification' },
    ]);
  });
});

// BetterAuth.layer on its own, with a Mailer the test chooses: for what the App's own Mailer never
// does (fail with anything but EmailSendFailed), and for the App as production builds it, with no
// one watching the background sends.
describe("Better Auth's layer, sending in the background", () => {
  const t = setupTestApp();

  beforeAll(() => t.migrate());
  afterAll(() => t.close());

  /** Runs `use` with the layer's handler, its log lines and what its error reporter got. */
  async function withLayer(
    send: Parameters<typeof Mailer.of>[0]['send'],
    options: Parameters<typeof BetterAuth.layer>[2],
    use: (handler: (request: Request) => Promise<Response>) => Promise<void>,
  ) {
    const lines: string[] = [];
    const reported: unknown[] = [];
    const log = createLogger({ stream: { write: (line) => void lines.push(line) } });

    const layer = BetterAuth.layer(env, log, options).pipe(
      Layer.provide(Layer.succeed(Mailer, { send })),
      Layer.provide(PromiseDatabase.layer(env.DATABASE_URL)),
      Layer.provide(
        Layer.merge(
          effectLoggerLayer(log),
          ErrorReporter.layer([ErrorReporter.make(({ error }) => void reported.push(error))]),
        ),
      ),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* BetterAuth;

        yield* Effect.promise(() => use(auth.handler));
      }).pipe(Effect.provide(layer), Effect.scoped),
    );

    return { lines: lines.map((line) => JSON.parse(line)), reported };
  }

  const signUpRequest = (email: string) =>
    new Request(`${env.BETTER_AUTH_URL}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: env.BETTER_AUTH_URL },
      body: JSON.stringify({ email, password: 'correct horse battery', name: 'Someone' }),
    });

  it('logs and reports a send that fails unexpectedly, without the address', async () => {
    const email = `broken-mailer-${crypto.randomUUID()}@example.com`;
    const sends: Promise<void>[] = [];

    const { lines, reported } = await withLayer(
      () => Effect.die(new Error('mailer crashed')),
      { onBackgroundSend: (sent) => void sends.push(sent) },
      async (handler) => {
        expect((await handler(signUpRequest(email))).status).toBe(200);
        await Promise.all(sends);
      },
    );

    expect(sends).toHaveLength(1);
    expect(lines.filter((line) => line.level === 50)).toMatchObject([
      { msg: 'Email send failed', err: { message: 'mailer crashed' } },
    ]);
    expect(reported).toMatchObject([{ message: 'mailer crashed' }]);
    expect(JSON.stringify(lines)).not.toContain(email);
  });

  it('leaves a failed delivery to the Mailer, which has logged and reported it', async () => {
    const sends: Promise<void>[] = [];

    // The transport's own failure (EmailSendFailed), as the Mailer passes it on.
    const failedDelivery = (email: Email) =>
      Effect.gen(function* () {
        const transport = yield* EmailTransport;

        yield* transport.send(email);
      }).pipe(
        Effect.provide(
          EmailTransport.fromPromise(() => Promise.reject(new Error('Resend is down'))),
        ),
      );

    const { lines, reported } = await withLayer(
      failedDelivery,
      { onBackgroundSend: (sent) => void sends.push(sent) },
      async (handler) => {
        const email = `failed-delivery-${crypto.randomUUID()}@example.com`;

        expect((await handler(signUpRequest(email))).status).toBe(200);
        await Promise.all(sends);
      },
    );

    expect(sends).toHaveLength(1);
    expect(lines.filter((line) => line.level >= 50)).toEqual([]);
    expect(reported).toEqual([]);
  });

  it('finishes a send still running before it closes', async () => {
    const delivered: Email[] = [];
    const email = `closing-${crypto.randomUUID()}@example.com`;

    // The send waits for the test to let it through, so it's still running when the layer closes.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));

    const heldSend = (sent: Email) =>
      Effect.promise(() => gate).pipe(Effect.andThen(Effect.sync(() => void delivered.push(sent))));

    let answered: () => void = () => {};
    const answer = new Promise<void>((resolve) => (answered = resolve));
    let closed = false;

    const closing = withLayer(heldSend, undefined, async (handler) => {
      expect((await handler(signUpRequest(email))).status).toBe(200);
      answered();
    }).then(() => {
      closed = true;
    });

    await Promise.race([answer, closing]);
    // Long enough for a layer that doesn't wait to finish closing; one that waits stays open.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toBe(false);
    expect(delivered).toEqual([]);

    release();
    await closing;

    expect(delivered.map(({ to }) => to)).toEqual([email]);
  });

  it('sends without anyone watching, as in production, and logs no error', async () => {
    const email = `unwatched-${crypto.randomUUID()}@example.com`;
    let delivered: (email: Email) => void = () => {};
    const delivery = new Promise<Email>((resolve) => (delivered = resolve));

    const { lines } = await withLayer(
      (sent) => Effect.sync(() => delivered(sent)),
      undefined,
      async (handler) => {
        expect((await handler(signUpRequest(email))).status).toBe(200);
        expect(await delivery).toMatchObject({ to: email, kind: 'verification' });
      },
    );

    expect(lines.filter((line) => line.level >= 50)).toEqual([]);
  });
});
