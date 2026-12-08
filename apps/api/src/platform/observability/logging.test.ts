import { DrizzleQueryError } from 'drizzle-orm/errors';
import { eq } from 'drizzle-orm';
import { Cause, Effect, Exit, References, Schema } from 'effect';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  betterAuthLogger,
  createLogger,
  effectLoggerLayer,
  loggerOptions,
  serializeError,
  unredactedChild,
} from './logging.js';
import { Database } from '../database/effect.js';
import { applications } from '../../modules/applications/index.js';
import { users } from '../../modules/identity/index.js';
import { env, linkPath, setupTestApp, signUp, takeEmail } from '#test/helpers';

// Drizzle's query error message ends with the query's parameters, and Better Auth looks sessions
// up by the raw token. These tests take the database away mid-session and read every line the
// server would write to its logs (and the console, where Better Auth logs by default).
describe('server logs during a database outage', () => {
  const t = setupTestApp();
  const lines: string[] = [];

  const broken = setupTestApp({
    databaseUrl: 'postgres://app:app@localhost:1/nowhere',
    logStream: { write: (line) => void lines.push(line) },
  });

  // Every console method: anything that bypasses the logger (Effect's default logger writes
  // with console.log) must not carry the token either.
  const consoleOutput = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );

  beforeAll(async () => {
    await t.migrate();
    await t.reset();
  });
  afterAll(async () => {
    for (const spy of consoleOutput) spy.mockRestore();
    await broken.close();
    await t.close();
  });

  it('logs the failed query without its parameters', async () => {
    const { cookie } = await signUp(t);
    const token = decodeURIComponent(cookie.match(/session_token=([^;.]+)/)?.[1] ?? '');
    expect(token).not.toBe('');

    const res = await broken.inject({
      method: 'GET',
      url: '/api/applications',
      headers: { cookie },
    });

    expect(res.statusCode).toBe(500);

    const logs = lines.join('');

    const consoleLogs = consoleOutput
      .flatMap((spy) => spy.mock.calls)
      .flat()
      .map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg)))
      .join('\n');

    expect(logs).not.toContain(token);
    expect(consoleLogs).not.toContain(token);
    // Still useful: which query failed is logged, only the values are gone.
    expect(logs).toContain('Failed query: select');
    // The values' shapes are kept: an agent can still see what kind of value was passed.
    expect(logs).toContain(`params: <redacted: string(${token.length})>`);
    // Better Auth's own log line now goes through our logger, not the console.
    expect(logs).toContain('[Better Auth]');
  });

  // Better Auth's routes run behind better-call's router, which prints a failure it doesn't
  // recognize to the console itself, unless the failure is rethrown to us.
  it("keeps Better Auth's routes' failed queries off the console", async () => {
    const user = await signUp(t);

    await t.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email: user.email, redirectTo: '/reset-password' },
    });

    const resetPath = linkPath(await takeEmail(t, user.email, 'Reset'));
    const resetSegment = new URL(resetPath, env.BETTER_AUTH_URL).pathname.split('/').pop() ?? '';

    expect(resetSegment).not.toBe('');

    for (const spy of consoleOutput) spy.mockClear();

    const responses = [
      await broken.inject({ method: 'GET', url: resetPath }),
      await broken.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { email: user.email, password: user.password },
      }),
      await broken.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { name: 'Someone', email: user.email, password: user.password },
      }),
    ];

    expect(responses.map((res) => res.statusCode)).toEqual([500, 500, 500]);

    const consoleLogs = consoleOutput
      .flatMap((spy) => spy.mock.calls)
      .flat()
      .map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg)))
      .join('\n');

    expect(consoleLogs).not.toContain(resetSegment);
    expect(consoleLogs).not.toContain(user.email);

    const logs = lines.join('');

    expect(logs).not.toContain(resetSegment);
    expect(logs).not.toContain(user.email);
  });
});

// Effect's request log line names the path. Better Auth's reset link carries its token in the
// path (/api/auth/reset-password/<token>), and the token is still good after the click.
describe('request log for a password reset link', () => {
  const lines: string[] = [];
  const t = setupTestApp({ logStream: { write: (line) => void lines.push(line) } });

  beforeAll(async () => {
    await t.migrate();
    await t.reset();
  });
  afterAll(() => t.close());

  it('names the route without the token', async () => {
    const { email } = await signUp(t);

    await t.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, redirectTo: `${env.BETTER_AUTH_URL}/reset-password` },
    });

    const link = linkPath(await takeEmail(t, email, 'Reset your'));
    const token = new URL(link, env.BETTER_AUTH_URL).pathname.split('/').pop() ?? '';
    expect(token).not.toBe('');

    lines.length = 0;
    const click = await t.inject({ method: 'GET', url: link });
    expect(click.statusCode).toBe(302);

    const urls = lines.map((line) => JSON.parse(line)['http.url']);

    expect(lines.join('')).not.toContain(token);
    expect(urls).toContain('/api/auth/reset-password/<redacted>');
  });
});

describe('serializeError', () => {
  it("keeps the message, stack and causes but not Drizzle's params property", () => {
    const err = new Error('Failed to get session', {
      cause: new DrizzleQueryError(
        'select 1 where token = $1',
        ['secret-token'],
        new Error('ECONNREFUSED'),
      ),
    });

    const serialized = serializeError(err);

    expect(serialized.type).toBe('Error');
    expect(serialized.message).toBe(
      'Failed to get session: Failed query: select 1 where token = $1\nparams: <redacted: string(12)>: ECONNREFUSED',
    );
    expect(serialized.stack).toContain('caused by: DrizzleQueryError: Failed query');
    expect(Object.keys(serialized)).toEqual(['type', 'message', 'stack']);
    expect(
      JSON.stringify(serializeError(new DrizzleQueryError('select 1', ['secret-token']))),
    ).not.toContain('"params"');
  });
});

describe('serializeError with a real Postgres error', () => {
  const t = setupTestApp();

  beforeAll(async () => {
    await t.migrate();
    await t.reset();
  });
  afterAll(() => t.close());

  it("keeps Postgres's diagnostic fields but not the values", async () => {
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

    expect(err).toBeInstanceOf(Error);
    const serialized = serializeError(err!);

    expect(serialized.postgres).toEqual({
      code: '23505',
      severity: 'ERROR',
      schema: 'public',
      table: 'users',
      constraint: 'users_email_unique',
      routine: expect.any(String),
    });
    expect(serialized.message).toContain('params: <redacted: uuid, string(3), string(');
    // Postgres's `detail` ("Key (email)=(…) already exists") and the params hold the email.
    expect(JSON.stringify(serialized)).not.toContain(email);
  });
});

describe('serializeError with a query value Postgres rejects', () => {
  // A non-uuid compared with a uuid column: Postgres fails it as a data exception (22P02) and
  // quotes the rejected value in its own message, on either driver.
  const secret = 'not-a-uuid-but-a-secret-value';
  const t = setupTestApp();

  afterAll(() => t.close());

  const expectSafeAndUseful = (err: Error) => {
    const serialized = serializeError(err);

    expect(JSON.stringify(serialized)).not.toContain(secret);
    expect(serialized.message).toContain(`params: <redacted: string(${secret.length})>`);
    expect(serialized.message).toContain('invalid input syntax for type uuid: "<redacted>"');
    expect(serialized.postgres).toMatchObject({ code: '22P02', routine: 'string_to_uuid' });
  };

  it('Promise driver (pg)', async () => {
    const err = await t.db
      .select()
      .from(applications)
      .where(eq(applications.id, secret))
      .then(
        () => undefined,
        (error: Error) => error,
      );

    expect(err).toBeInstanceOf(Error);
    expectSafeAndUseful(err!);
  });

  it('Effect driver (@effect/sql-pg): the chain continues through the Effect Cause', async () => {
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const db = yield* Database;

        return yield* db.select().from(applications).where(eq(applications.id, secret));
      }).pipe(Effect.provide(Database.layer(env.DATABASE_URL))),
    );

    const err = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

    expect(err).toBeInstanceOf(Error);
    expectSafeAndUseful(err instanceof Error ? err : new Error('query did not fail'));
  });
});

/** The fields of a log line these tests read. */
const LogLine = Schema.Struct({
  level: Schema.Int,
  msg: Schema.String,
  kind: Schema.optional(Schema.String),
  err: Schema.optional(Schema.Struct({ type: Schema.String, message: Schema.String })),
});

const parseLogLine = Schema.decodeUnknownSync(Schema.fromJsonString(LogLine));

/** A logger whose lines land in `raw`, and parsed in `lines`. */
function capturedLogger() {
  const raw: string[] = [];
  const lines: (typeof LogLine.Type)[] = [];

  const log = createLogger({
    stream: {
      write: (line) => {
        raw.push(line);
        lines.push(parseLogLine(line));
      },
    },
  });

  return { log, raw, lines };
}

describe('an error logged under a key other than err', () => {
  const queryError = () => new DrizzleQueryError('select $1', ['session-token-abc']);

  it('is serialized like err, without its params', () => {
    const { log, raw } = capturedLogger();

    log.error({ error: queryError() }, 'failed');

    expect(raw.join('')).not.toContain('session-token-abc');
    expect(raw.join('')).toContain('params: <redacted: string(17)>');
  });
});

describe("Effect's logger, sent to pino", () => {
  const logged = (effect: Effect.Effect<void>) => {
    const { log, lines } = capturedLogger();

    Effect.runSync(effect.pipe(Effect.provide(effectLoggerLayer(log))));

    return lines;
  };

  it('joins the message parts and keeps annotations as fields, with no error', () => {
    const [line] = logged(
      Effect.log('Email sent', 'to', 'someone').pipe(Effect.annotateLogs({ kind: 'verification' })),
    );

    expect(line).toMatchObject({ level: 30, msg: 'Email sent to someone', kind: 'verification' });
    expect(line).not.toHaveProperty('err');
  });

  it('logs the error from a failure or a defect as err', () => {
    const lines = logged(
      Effect.gen(function* () {
        yield* Effect.logError('Send failed', Cause.fail(new Error('Resend is down')));
        yield* Effect.logError('Crashed', Cause.die(new TypeError('undefined is not a function')));
      }),
    );

    expect(lines).toMatchObject([
      { level: 50, msg: 'Send failed', err: { type: 'Error', message: 'Resend is down' } },
      {
        level: 50,
        msg: 'Crashed',
        err: { type: 'TypeError', message: 'undefined is not a function' },
      },
    ]);
  });

  it('logs nothing at level None, without reading the message', () => {
    // Effect's log functions take only a Severity, but a Logger is handed any LogLevel, None
    // included. The message is one String() can't convert, so building the text for a line
    // that is never written would throw.
    const lines = logged(
      Effect.gen(function* () {
        const loggers = yield* References.CurrentLoggers;
        const fiber = yield* Effect.fiber;

        for (const logger of loggers) {
          logger.log({
            message: Object.create(null),
            logLevel: 'None',
            cause: Cause.empty,
            fiber,
            date: new Date(),
          });
        }
      }),
    );

    expect(lines).toEqual([]);
  });
});

describe("Better Auth's logger, sent to pino", () => {
  it('keeps an Error argument as err, and drops the free-form rest', () => {
    const { log, raw, lines } = capturedLogger();
    const authLog = betterAuthLogger(log);

    authLog.log('error', 'Failed to create user', { email: 'a@example.com' }, new Error('boom'));
    authLog.log('warn', 'Something odd', 'a@example.com');

    expect(lines).toMatchObject([
      { level: 50, msg: '[Better Auth] Failed to create user', err: { message: 'boom' } },
      { level: 40, msg: '[Better Auth] Something odd' },
    ]);
    expect(lines[1]).not.toHaveProperty('err');
    expect(raw.join('')).not.toContain('a@example.com');
  });
});

/** The parsed lines a logger wrote, after logging with it. */
function loggedLines(write: (log: ReturnType<typeof createLogger>) => void) {
  const raw: string[] = [];

  write(createLogger({ stream: { write: (line) => void raw.push(line) } }));

  return { raw: raw.join(''), lines: raw.map((line) => JSON.parse(line)) };
}

// Each string is redacted as plain text before pino writes it, so what JSON escapes in a string
// (a newline, a backslash, a quote) is no different from any other character.
describe('the redaction pino applies before it writes a line', () => {
  it('redacts query parameters in the message and in a field, and leaves the rest', () => {
    const { lines } = loggedLines((log) =>
      log.error(
        {
          err: {
            stack:
              'Error: Failed query: select 1\nparams: secret-token,"quoted"\n    at NodePgPreparedQuery (session.js:41:11)',
          },
          other: 'untouched',
          described: 'Failed query: select 1\nparams: <redacted: uuid>',
        },
        'Failed query: select "token" from "sessions" where "token" = $1\nparams: secret-token',
      ),
    );

    expect(lines[0]).toMatchObject({
      msg: 'Failed query: select "token" from "sessions" where "token" = $1\nparams: <redacted>',
      err: {
        stack:
          'Error: Failed query: select 1\nparams: <redacted>\n    at NodePgPreparedQuery (session.js:41:11)',
      },
      other: 'untouched',
      // Already described by the serializer: left alone.
      described: 'Failed query: select 1\nparams: <redacted: uuid>',
    });
  });

  it('keeps text after reset-password that is not a path', () => {
    const messages = [
      'No route for "/api/auth/reset-password" in config',
      'Open reset-password\n\nIf you did not ask, ignore this',
      'path reset-password\tnext',
    ];

    const { lines } = loggedLines((log) => {
      for (const msg of messages) log.info(msg);
    });

    expect(lines.map((line) => Schema.decodeUnknownSync(LogLine)(line).msg)).toEqual(messages);
  });

  it.each([
    '/api/auth/reset-password/<redacted>/../abc123',
    '/api/auth/reset-password/<redacted>\\..\\abc123',
    '/api/auth/reset-password\\<redacted>/../abc123',
    // Already redacted: comes out the same.
    '/api/auth/reset-password/<redacted>',
  ])('drops a later segment when the first already reads as redacted: %s', (url) => {
    const { raw, lines } = loggedLines((log) => log.info({ url }));

    expect(raw).not.toContain('abc123');
    expect(lines[0]).toMatchObject({
      url: expect.stringMatching(/^\/api\/auth\/reset-password[/\\]<redacted>$/),
    });
  });

  it('ends the redacted path at a newline', () => {
    const { lines } = loggedLines((log) =>
      log.info('GET /api/auth/reset-password/abc123\n\nnext line'),
    );

    expect(lines[0]).toMatchObject({ msg: 'GET /api/auth/reset-password/<redacted>\n\nnext line' });
  });

  it.each([
    ['a slash', '/api/auth/reset-password/abc123'],
    ['a backslash', '/api/auth/reset-password\\abc123'],
    ['a dot segment', '/api/auth/reset-password/x/../abc123'],
    ['backslashes around a dot segment', '/api/auth/reset-password/x\\..\\abc123'],
    ['a quote inside the path', '/api/auth/reset-password/x"/../abc123'],
  ])('redacts the path after reset-password written with %s', (_, path) => {
    const { raw, lines } = loggedLines((log) => log.info({ url: path, status: 200 }));

    expect(raw).not.toContain('abc123');
    // The separator after reset-password stays as it was written.
    expect(lines[0]).toMatchObject({
      url: expect.stringMatching(/^\/api\/auth\/reset-password[/\\]<redacted>$/),
      status: 200,
    });
  });

  it('drops a query string from a URL in any field', () => {
    const { raw } = loggedLines((log) =>
      log.warn(
        { link: new URL('http://localhost/api/auth/verify-email?token=qs-token-1') },
        'at /verify?token=qs-token-2',
      ),
    );

    expect(raw).not.toContain('qs-token');
    expect(raw).toContain('http://localhost/api/auth/verify-email');
  });

  it("leaves the caller's objects as they were", () => {
    const fields = {
      request: { url: '/api/auth/reset-password/abc123' },
      list: ['/x?token=abc123'],
    };

    const before = structuredClone(fields);

    loggedLines((log) => log.info(fields));

    expect(fields).toEqual(before);
  });

  // Pino writes each field with JSON.stringify and, only if that throws (a cycle), again with
  // its own depth (5) and length (100) limits. A cycle left in the copy would cut its field short.
  it("writes a cycle as [Circular], so its field keeps the walk's own depth and length", () => {
    type Cyclic = { name: string; self?: Cyclic; deep?: object; items?: number[] };

    const cyclic: Cyclic = {
      name: 'loop',
      deep: { a: { b: { c: { d: { e: { f: 'seven levels down' } } } } } },
      items: Array.from({ length: 150 }, (_, index) => index),
    };

    cyclic.self = cyclic;
    const shared = { kept: true };

    const { lines } = loggedLines((log) => log.info({ cyclic, shared: [shared, shared] }));

    expect(lines[0].cyclic.self).toBe('[Circular]');
    expect(lines[0].cyclic.deep.a.b.c.d.e.f).toBe('seven levels down');
    expect(lines[0].cyclic.items).toHaveLength(150);
    expect(lines[0].shared).toEqual([{ kept: true }, { kept: true }]);
  });

  it('copies an object met twice for each depth it is met at, so neither copy is cut short', () => {
    const shared = { a: { b: { c: 'kept' } } };

    const { lines } = loggedLines((log) =>
      log.info({
        near: shared,
        far: { l1: { l2: { l3: { l4: { l5: { l6: { shared } } } } } } },
      }),
    );

    expect(lines[0].near).toEqual({ a: { b: { c: 'kept' } } });
    expect(lines[0].far.l1.l2.l3.l4.l5.l6.shared).toEqual({ a: { b: '[Object]' } });
  });

  it('writes a cyclic object and a deep one without overflowing the stack', () => {
    type Node = { url: string; next?: Node; self?: Node };

    const cyclic: Node = { url: '/api/auth/reset-password/cycle-token' };
    cyclic.self = cyclic;

    let deep: Node = { url: '/api/auth/reset-password/deep-token' };

    for (let level = 0; level < 100_000; level += 1) deep = { url: 'level', next: deep };

    const { raw, lines } = loggedLines((log) => log.info({ cyclic, deep }));

    expect(lines).toHaveLength(1);
    expect(raw).not.toContain('-token');

    // Cut off at MAX_DEPTH (10 levels below the line), not written down to the token.
    let node = lines[0].deep;
    let levels = 1;

    while (node.next !== '[Object]') {
      node = node.next;
      levels += 1;
    }

    expect(levels).toBe(9);
  });

  it.each([
    [
      'a getter that throws',
      () => ({
        n: {
          get a() {
            throw new Error('getter');
          },
        },
      }),
    ],
    [
      'a toJSON that throws',
      () => ({
        a: {
          toJSON() {
            throw new Error('toJSON');
          },
        },
      }),
    ],
    [
      'a Proxy whose ownKeys throws',
      () => ({
        p: new Proxy(
          {},
          {
            ownKeys() {
              throw new Error('ownKeys');
            },
          },
        ),
      }),
    ],
  ])('writes a placeholder for %s instead of throwing', (_, fields) => {
    const { lines } = loggedLines((log) => log.info(fields(), 'still written'));

    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines[0])).toContain('[unable to serialize]');
    expect(lines[0]).toMatchObject({ msg: 'still written' });
  });

  it('writes a __proto__ key as a field, and keeps both keys that redact to the same text', () => {
    const { lines } = loggedLines((log) =>
      log.info({
        nested: JSON.parse('{"__proto__":{"u":"/x"},"x":1}'),
        '/api/auth/reset-password/one': 1,
        '/api/auth/reset-password/two': 2,
      }),
    );

    expect(lines[0].nested).toEqual({ ['__proto__']: { u: '/x' }, x: 1 });
    expect(Object.keys(lines[0].nested)).toEqual(['__proto__', 'x']);
    expect(lines[0]).toMatchObject({
      '/api/auth/reset-password/<redacted>': 1,
      '/api/auth/reset-password/<redacted> (2)': 2,
    });
  });

  it('summarizes a Buffer and caps a long array', () => {
    const buffer = Buffer.alloc(5_000_000);
    const items = Array.from({ length: 1_000_000 }, (_, index) => index);

    const { lines } = loggedLines((log) => log.info({ buffer, bytes: new Uint8Array(10), items }));

    expect(lines[0]).toMatchObject({
      buffer: '[Buffer 5000000 bytes]',
      bytes: '[Uint8Array 10 bytes]',
    });
    expect(lines[0].items).toHaveLength(1001);
    expect(lines[0].items.slice(0, 2)).toEqual([0, 1]);
    expect(lines[0].items.at(-1)).toBe('... 999000 more items not written');
  });

  it('caps an object at 1,000 keys and says how many more there were', () => {
    const wide = Object.fromEntries(Array.from({ length: 1_001 }, (_, index) => [`k${index}`, 1]));

    const { lines } = loggedLines((log) => log.info({ wide }));

    expect(Object.keys(lines[0].wide)).toHaveLength(1_001);
    expect(lines[0].wide).toMatchObject({ k0: 1, k999: 1, '...': '1 more keys not written' });
    expect(lines[0].wide).not.toHaveProperty('k1000');
  });

  it('keeps every key that redacts to the same text, numbered in order', () => {
    const { lines } = loggedLines((log) =>
      log.info({
        '/api/auth/reset-password/one': 1,
        '/api/auth/reset-password/two': 2,
        '/api/auth/reset-password/three': 3,
      }),
    );

    expect(lines[0]).toMatchObject({
      '/api/auth/reset-password/<redacted>': 1,
      '/api/auth/reset-password/<redacted> (2)': 2,
      '/api/auth/reset-password/<redacted> (3)': 3,
    });
  });

  it('writes null as null, and an object whose toJSON is not a function as its fields', () => {
    const { lines } = loggedLines((log) =>
      log.info({ nothing: null, labelled: { toJSON: 'plain text', kept: true } }),
    );

    expect(lines[0]).toMatchObject({
      nothing: null,
      labelled: { toJSON: 'plain text', kept: true },
    });
  });

  it('leaves out functions and symbols, as JSON does', () => {
    const { lines } = loggedLines((log) =>
      log.info({ callback: () => 1, marker: Symbol('marker'), kept: true }, 'still written'),
    );

    expect(lines[0]).toMatchObject({ kept: true, msg: 'still written' });
    expect(lines[0]).not.toHaveProperty('callback');
    expect(lines[0]).not.toHaveProperty('marker');
  });

  // Reading runs the caller's getters, so an object read twice could be written two ways.
  it('reads an object or array met twice at one depth once, so both places agree', () => {
    let reads = 0;

    const counted = {
      get reads() {
        reads += 1;

        return reads;
      },
    };

    const countedList = Object.defineProperty([0], 0, {
      get: () => {
        reads += 1;

        return reads;
      },
      enumerable: true,
    });

    const { lines } = loggedLines((log) =>
      log.info({
        first: counted,
        second: counted,
        firstList: countedList,
        secondList: countedList,
      }),
    );

    expect(lines[0].first).toEqual(lines[0].second);
    expect(lines[0].firstList).toEqual(lines[0].secondList);
  });

  it('writes an array inside itself as [Circular]', () => {
    const list: unknown[] = ['kept'];

    list.push(list);

    const { lines } = loggedLines((log) => log.info({ list }));

    expect(lines[0].list).toEqual(['kept', '[Circular]']);
  });

  it('cuts nested arrays off at the same depth as nested objects', () => {
    type Nested = string | Nested[];

    let nested: Nested = 'bottom';

    for (let level = 0; level < 12; level += 1) nested = [nested];

    const { raw } = loggedLines((log) => log.info({ nested }));

    expect(raw).not.toContain('bottom');
    expect(raw).toContain('[Object]');
  });
});

// Every place a string can sit in what a caller logs. A new kind of value pino writes that the
// walk doesn't enter shows up here as the token in the raw line.
describe('a reset token anywhere in what is logged', () => {
  const token = 'NowhereToken0123456789';
  const path = `/api/auth/reset-password/${token}`;

  const cases: [string, (log: ReturnType<typeof createLogger>) => void][] = [
    ['the message', (log) => log.info(`GET ${path}`)],
    ['a printf argument', (log) => log.info('GET %s', path)],
    ['a %j argument', (log) => log.info('GET %j', { url: path, note: 'a\n"b"' })],
    ['a %o argument', (log) => log.info({ a: 1 }, 'GET %o', [path])],
    ['an Error as a %O argument', (log) => log.error('failed %O', new Error(`at ${path}`))],
    ['a top-level field', (log) => log.info({ url: path })],
    ['a nested field', (log) => log.info({ request: { headers: { referer: path } } })],
    ['an array', (log) => log.info({ urls: ['/a', [path]] })],
    ['an object in an array', (log) => log.info({ hops: [{ url: path }] })],
    ['a key', (log) => log.info({ [path]: true })],
    ['err', (log) => log.error({ err: new Error(`failed at ${path}`) })],
    ['an Error as the only argument', (log) => log.error(new Error(`failed at ${path}`))],
    ['an Error under another key', (log) => log.error({ failure: new Error(`at ${path}`) })],
    ['a nested Error', (log) => log.error({ context: { errors: [new Error(`at ${path}`)] } })],
    [
      "an Error's cause",
      (log) => log.error({ err: new Error('outer', { cause: new Error(path) }) }),
    ],
    ['err that is not an Error', (log) => log.error({ err: { message: path } })],
    ['a URL object', (log) => log.info({ url: new URL(`http://localhost${path}`) })],
    ["a child logger's bindings", (log) => log.child({ url: path }).info('hi')],
    [
      "a grandchild logger's bindings",
      (log) => log.child({ a: 1 }).child({ url: path }).info('hi'),
    ],
    [
      'bindings set after a child is made',
      (log) => {
        const child = log.child({ a: 1 });

        child.setBindings({ url: path });
        child.info('hi');
      },
    ],
    [
      'bindings set on the root logger',
      (log) => {
        log.setBindings({ url: path });
        log.info('hi');
      },
    ],
  ];

  it.each(cases)('is redacted in %s', (_, write) => {
    const { raw, lines } = loggedLines(write);

    expect(lines.length).toBeGreaterThan(0);
    expect(raw).not.toContain(token);
    expect(raw).toContain('reset-password/<redacted>');
  });

  it("redacts Drizzle's params in a %j argument, where JSON would escape their newline", () => {
    const failure = 'Failed query: select 1 where token = $1\nparams: SecretParam0123';

    const { raw } = loggedLines((log) =>
      log.error('query failed %j', { detail: failure, err: new Error(failure) }),
    );

    expect(raw).not.toContain('SecretParam0123');
    expect(raw).toContain('params: <redacted');
  });

  it("keeps a child's and a grandchild's bindings, and sets bindings only on its own logger", () => {
    const { lines } = loggedLines((log) => {
      const child = log.child({ a: 1 });

      child.child({ b: 2 }).info('grandchild');
      child.setBindings({ c: 3 });
      child.info('child');
      log.info('root');
    });

    expect(lines).toMatchObject([
      { a: 1, b: 2, msg: 'grandchild' },
      { a: 1, c: 3, msg: 'child' },
      { msg: 'root' },
    ]);
    expect(lines[2]).not.toHaveProperty('a');
    expect(lines[2]).not.toHaveProperty('c');
  });

  it('is redacted in a nested Effect log annotation', () => {
    const { log, raw } = capturedLogger();

    Effect.runSync(
      Effect.log('Sent').pipe(
        Effect.annotateLogs({ request: { url: path, redirects: [path] } }),
        Effect.provide(effectLoggerLayer(log)),
      ),
    );

    expect(raw.join('')).not.toContain(token);
  });
});

describe('unredactedChild', () => {
  it('writes fields and the message as they are, to the same stream', () => {
    const link = 'http://localhost:3001/api/auth/verify-email?token=dev-token&callbackURL=/';

    const { raw, lines } = loggedLines((log) =>
      unredactedChild(log).info({ email: { text: link } }, `Open ${link}`),
    );

    expect(raw).toContain('dev-token');
    expect(lines[0]).toMatchObject({ email: { text: link }, msg: `Open ${link}` });
  });

  // unredactedChild turns off each of loggerOptions' serializers and formatters. Redaction added
  // through another kind of option would stay on there, and the development email log would
  // lose its links' tokens: extend unredactedChild along with this list. `hooks` is the one
  // exception: pino sets hooks on the root logger only, so printf arguments stay redacted.
  it('covers every kind of option that redacts', () => {
    expect(Object.keys(loggerOptions).toSorted()).toEqual(['formatters', 'hooks', 'serializers']);
  });

  it('still redacts printf arguments, which a child cannot unhook', () => {
    const link = 'http://localhost:3001/api/auth/verify-email?token=dev-token';

    const { raw } = loggedLines((log) => unredactedChild(log).info('Open %s', link));

    expect(raw).not.toContain('dev-token');
  });
});
