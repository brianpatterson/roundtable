// The production wiring (serveApp: the API on a real Node HTTP server), not the web handler the
// other tests use. A layer provided in the wrong place passed every other test yet sent request
// logs to the console unredacted under the real server, so this checks the real one.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Event, NodeOptions } from '@sentry/node';
import { Cause, Effect, Exit, Fiber, Layer, Redacted, Schema } from 'effect';
import { generateKeyPairSync } from 'node:crypto';
import { request } from 'node:http';
import { connect, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { serveApp } from '../src/server.js';
import { Sentry } from '../src/platform/observability/error-tracking.js';
import { createLogger } from '../src/platform/observability/logging.js';
import { MAX_REQUEST_BODY_BYTES } from '../src/platform/http/body-limit.js';
import { env, setupTestApp, signUp } from './helpers.js';

/** What a Sentry transport is handed to send: the events as they leave the process. */
type Envelope = Parameters<ReturnType<NonNullable<NodeOptions['transport']>>['send']>[0];

type EnvelopeItem = Envelope[1][number];

const isEventItem = (
  item: EnvelopeItem,
): item is Extract<EnvelopeItem, [{ type: 'event' }, Event]> => item[0].type === 'event';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();

    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = Schema.decodeUnknownSync(Schema.Struct({ port: Schema.Finite }))(
        probe.address(),
      );

      probe.close(() => resolve(port));
    });
  });

describe('the production server (serveApp)', () => {
  const events: Event[] = [];
  const lines: string[] = [];

  const consoleOutput = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );

  // Sign in on a working database, then serve with an unreachable one: the session lookup fails.
  const t = setupTestApp();
  const deadUrl = Redacted.make('postgres://app:app@localhost:1/nowhere');
  let cookie = '';
  let token = '';
  let base = '';
  let server: Fiber.Fiber<never, unknown> | undefined;

  beforeAll(async () => {
    await t.migrate();
    await t.reset();
    ({ cookie } = await signUp(t));
    token = decodeURIComponent(cookie.match(/session_token=([^;.]+)/)?.[1] ?? '');

    const port = await freePort();

    base = `http://127.0.0.1:${port}`;
    server = Effect.runFork(
      Layer.launch(
        serveApp({
          env: {
            ...env,
            DATABASE_URL: deadUrl,
            SENTRY_DSN: Redacted.make('https://public@o0.ingest.sentry.io/0'),
          },
          log: createLogger({ stream: { write: (line) => void lines.push(line) } }),
          // A transport, not a beforeSend: the App's own beforeSend runs, and these are the
          // events as they'd leave the process.
          errorTracking: {
            transport: () => ({
              send: async ([, items]) => {
                for (const item of items) if (isEventItem(item)) events.push(item[1]);

                return {};
              },
              flush: async () => true,
            }),
          },
          port,
          host: '127.0.0.1',
        }),
      ),
    );

    for (let attempt = 0; attempt < 50; attempt++) {
      if (
        await fetch(`${base}/api/health`).then(
          () => true,
          () => false,
        )
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error('server did not start');
  });

  afterAll(async () => {
    if (server) await Effect.runPromise(Fiber.interrupt(server));

    for (const spy of consoleOutput) spy.mockRestore();
    await t.close();
  });

  it('logs every line, request logs included, as redacted JSON, and reports the failure', async () => {
    const res = await fetch(`${base}/api/applications`, { headers: { cookie } });

    expect(res.status).toBe(500);
    await Sentry.flush(2000);

    expect(token).not.toBe('');
    // Every line is pino JSON: nothing went to Effect's own console logger.
    expect(lines.length).toBeGreaterThan(0);

    for (const line of lines) expect(JSON.parse(line)).toHaveProperty('level');
    expect(lines.some((line) => line.includes('"http.status":500'))).toBe(true);
    expect(lines.join('')).not.toContain(token);
    expect(consoleOutput.flatMap((spy) => spy.mock.calls)).toEqual([]);

    // Our ErrorReporter saw the failure inside request handling (its top error is the session
    // lookup's Effect.tryPromise wrapper), with the redaction applied.
    const reported = events.find((e) => e.exception?.values?.at(-1)?.type === 'UnknownError');

    expect(reported).toBeDefined();
    expect(JSON.stringify(reported)).not.toContain(token);
    expect(JSON.stringify(reported?.request ?? {})).not.toContain('session_token');
  });

  // The reset link carries its token in the path, and the Node server's Http integration attaches
  // the incoming request (url and transaction name) to every event from it.
  it('reports a failed reset link without the path segment after /reset-password/', async () => {
    const resetToken = 'ResetLinkPathSegment0123456789';
    const callbackURL = encodeURIComponent(`${env.BETTER_AUTH_URL}/reset-password`);
    const before = events.length;

    const res = await fetch(
      `${base}/api/auth/reset-password/${resetToken}?callbackURL=${callbackURL}`,
      { redirect: 'manual' },
    );

    expect(res.status).toBe(500);
    await Sentry.flush(2000);

    const reported = events.slice(before);

    expect(reported.length).toBeGreaterThan(0);
    expect(JSON.stringify(reported)).not.toContain(resetToken);
    expect(reported.some((e) => e.request?.url?.endsWith('/reset-password/<redacted>'))).toBe(true);
    expect(reported.some((e) => e.transaction?.endsWith('/reset-password/<redacted>'))).toBe(true);
  });

  // A Host header no URL accepts fails the request before Better Auth sees it, and Effect's error
  // message names the method and path: "RequestParseError (GET /api/auth/reset-password/…)".
  it("reports a request Effect can't read without the path segment after /reset-password/", async () => {
    const resetToken = 'UnreadableRequestPathSegment0123';
    const before = events.length;

    const status = await new Promise<number | undefined>((resolve, reject) => {
      const { hostname, port } = new URL(base);

      request(
        {
          hostname,
          port,
          path: `/api/auth/reset-password/${resetToken}`,
          headers: { host: 'a b' },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      )
        .on('error', reject)
        .end();
    });

    expect(status).toBe(400);
    await Sentry.flush(2000);

    const reported = events.slice(before);

    expect(
      reported.some((e) => e.exception?.values?.[0]?.value?.startsWith('RequestParseError (GET')),
    ).toBe(true);
    expect(JSON.stringify(reported)).not.toContain(resetToken);
  });

  // Sends a request target exactly as written: fetch would resolve `./` before sending it.
  const sendRaw = (path: string, host?: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const { hostname, port } = new URL(base);

      request({ hostname, port, path, headers: host ? { host } : {} }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      })
        .on('error', reject)
        .end();
    });

  // Better Auth resolves the `./` and runs the reset route with the token after it, which fails
  // on the dead database; Sentry's Http integration names the raw path.
  it('reports a reset link with a dot segment without anything after /reset-password/', async () => {
    const resetToken = 'DotSegmentResetPathSegment0123';
    const before = events.length;

    const status = await sendRaw(`/api/auth/reset-password/./${resetToken}?callbackURL=/`);

    expect(status).toBe(500);
    await Sentry.flush(2000);

    const reported = events.slice(before);

    expect(reported.length).toBeGreaterThan(0);
    expect(JSON.stringify(reported)).not.toContain(resetToken);
    expect(reported.some((e) => e.transaction?.endsWith('/reset-password/<redacted>'))).toBe(true);
  });

  // With a user name in the Host header, undici refuses to build the Request and its message
  // quotes the whole URL, query string included.
  it('reports a request whose Host has a user name without its query string', async () => {
    const verifyToken = 'HostUserNameVerifyToken0123456';
    const before = events.length;

    const status = await sendRaw(
      `/api/auth/verify-email?token=${verifyToken}&callbackURL=/`,
      'u:p@localhost',
    );

    expect(status).toBe(500);
    await Sentry.flush(2000);

    const reported = events.slice(before);

    expect(reported.length).toBeGreaterThan(0);
    expect(JSON.stringify(reported)).not.toContain(verifyToken);
    expect(JSON.stringify(reported)).not.toContain('u:p@');
  });

  // Better Auth routes on `new URL(request.url).pathname`, which resolves dot segments (also
  // percent-encoded) and reads a backslash as a slash, while the request log names the path as
  // it was sent. fetch normalizes a URL first, so these go out through node:http as written.
  it.each([
    ['a backslash', '/api/auth/reset-password\\PathFormToken0001'],
    ['a dot segment', '/api/auth/reset-password/x/../PathFormToken0002'],
    ['an encoded dot segment', '/api/auth/reset-password/x/%2e%2e/PathFormToken0003'],
    ['a single-dot segment', '/api/auth/reset-password/./PathFormToken0004'],
  ])('logs a reset link path written with %s without its token', async (_, path) => {
    const resetToken = path.slice(-17);
    const before = lines.length;

    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}${path}`, { path }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });

      req.on('error', reject);
      req.end();
    });

    expect(status).toBeDefined();
    const logged = lines.slice(before);

    expect(logged.some((line) => line.includes('reset-password'))).toBe(true);
    expect(logged.join('')).not.toContain(resetToken);
  });

  // The Node server reads bodies its own way (and hands Better Auth a stream): the limit holds.
  it.each([
    ['a contract endpoint', '/api/reports'],
    ["one of Better Auth's", '/api/auth/sign-in/email'],
  ])('answers 413 to a body past the size limit on %s, reporting nothing', async (_, path) => {
    const before = events.length;
    const body = JSON.stringify({ description: 'x'.repeat(MAX_REQUEST_BODY_BYTES), pagePath: '/' });
    const headers = { 'content-type': 'application/json', origin: env.BETTER_AUTH_URL };

    // With its length declared, and streamed in chunks without one.
    const declared = await fetch(`${base}${path}`, { method: 'POST', headers, body });

    const chunked = await fetch(`${base}${path}`, {
      method: 'POST',
      headers,
      body: new Blob([body]).stream(),
      // @ts-expect-error -- Node needs it for a stream body; the DOM types lack it
      duplex: 'half',
    });

    expect([declared.status, chunked.status]).toEqual([413, 413]);
    await Sentry.flush(2000);
    expect(events.slice(before)).toEqual([]);
  });

  // A client that declares a large body and sends it slowly gets its answer at once, not after
  // the server has read up to the limit.
  it.each([
    ['a contract endpoint', '/api/reports'],
    ["one of Better Auth's", '/api/auth/sign-in/email'],
  ])(
    'answers 413 to a declared length past the limit on %s before the body arrives',
    async (_, path) => {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = request(`${base}${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(100 * 1024 * 1024),
            origin: env.BETTER_AUTH_URL,
          },
        });

        const timer = setTimeout(() => {
          req.destroy();
          resolve(undefined);
        }, 2000);

        req.on('response', (res) => {
          clearTimeout(timer);
          res.resume();
          resolve(res.statusCode);
          req.destroy();
        });
        req.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        req.write('x'.repeat(1024));
      });

      expect(status).toBe(413);
    },
  );

  // Last: it stops the server.
  it('logs that it is shutting down when stopped', async () => {
    if (server) await Effect.runPromise(Fiber.interrupt(server));
    server = undefined;

    expect(lines.map((line) => JSON.parse(line).msg)).toContain('Shutting down');
  });
});

/** Whether a TCP connection to `host:port` is accepted (a refused or stalled one is not). */
const accepts = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });

    const settle = (accepted: boolean) => {
      socket.destroy();
      resolve(accepted);
    };

    socket.once('connect', () => settle(true));
    socket.once('error', () => settle(false));
    socket.once('timeout', () => settle(false));
  });

/**
 * An IPv4 address of this machine other than 127.0.0.1, which a server listening on every IPv4
 * address accepts and one listening only on 127.0.0.1 doesn't. Linux routes all of 127.0.0.0/8
 * to the loopback interface, so there 127.0.0.2 does, with no network needed; macOS routes only
 * 127.0.0.1, so there it is one of the machine's own non-loopback addresses.
 */
const otherIPv4 = () => {
  if (process.platform === 'linux') return '127.0.0.2';

  const address = Object.values(networkInterfaces())
    .flat()
    .find((info) => info?.family === 'IPv4' && !info.internal)?.address;

  if (address === undefined) throw new Error('No non-loopback IPv4 address to probe');

  return address;
};

// The container publishes the API's port, so by default it listens on every IPv4 address; given a
// host, only on that one.
describe('the address the production server listens on', () => {
  const listening = async <A>(host: string | undefined, probe: (port: number) => Promise<A>) => {
    const port = await freePort();

    return Effect.runPromise(
      Effect.scoped(
        Layer.build(
          serveApp({ env, log: createLogger({ enabled: false }), port, ...(host && { host }) }),
        ).pipe(Effect.andThen(() => Effect.promise(() => probe(port)))),
      ),
    );
  };

  it('is every IPv4 address when no host is given, and no IPv6 one', async () => {
    const reached = await listening(undefined, async (port) => ({
      ipv4: await accepts(otherIPv4(), port),
      ipv6: await accepts('::1', port),
    }));

    expect(reached).toEqual({ ipv4: true, ipv6: false });
  });

  it('is only the host it is given', async () => {
    const reached = await listening('127.0.0.1', async (port) => ({
      given: await accepts('127.0.0.1', port),
      other: await accepts(otherIPv4(), port),
    }));

    expect(reached).toEqual({ given: true, other: false });
  });
});

// A bad GitHub App key fails the deploy's health check and rolls it back (ADR-0014), instead of
// going live and losing the first user report.
describe('starting the production server with the GitHub App', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const start = async (key: string | undefined) => {
    const port = await freePort();

    // Builds the whole server, port and all, then stops it: success means it started.
    return Effect.runPromiseExit(
      Effect.scoped(
        Layer.build(
          serveApp({
            env: {
              ...env,
              ...(key !== undefined && {
                GITHUB_ISSUES_APP_ID: '123',
                GITHUB_ISSUES_INSTALLATION_ID: '42',
                GITHUB_ISSUES_PRIVATE_KEY: Redacted.make(key),
                GITHUB_ISSUES_REPOSITORY: 'owner/repo',
              }),
            },
            log: createLogger({ enabled: false }),
            port,
            host: '127.0.0.1',
          }),
        ),
      ),
    );
  };

  it.each([
    ['malformed', 'not-a-key-secret-material'],
    ['truncated partway through', pem.slice(0, pem.length / 2)],
  ])('refuses to start when the key is %s, naming it but not quoting it', async (_, key) => {
    const exit = await start(key);

    expect(Exit.isFailure(exit)).toBe(true);

    const shown = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : '';

    expect(shown).toMatch(/GITHUB_ISSUES_PRIVATE_KEY.*invalid/);
    expect(shown).not.toContain('secret-material');

    // No line of the key, beyond the PEM header every key shares.
    for (const line of key.split('\n').slice(1).filter(Boolean)) {
      expect(shown).not.toContain(line);
    }
  });

  it.each([
    ['a valid key with real newlines', pem],
    ['a valid key on one line, with \\n for its newlines', pem.replaceAll('\n', '\\n')],
    ['no GitHub App configured', undefined],
  ])('starts with %s', async (_, key) => {
    expect(Exit.isSuccess(await start(key))).toBe(true);
  });
});
