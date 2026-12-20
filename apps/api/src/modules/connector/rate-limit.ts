import { Clock, Effect, Option, Schema } from 'effect';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import { ConnectorUser } from '../identity/index.js';

// Per-user limits on /mcp (ADR-0096), counted in this process's memory: there is one API process
// (docs/architecture.md §2), and a restart that forgets the counts costs nothing, as no AI spend
// is at stake. A second API process would need them in Postgres (§8).

/** Requests one user may make to /mcp in any minute: every request, initialize included. */
export const MCP_REQUESTS_PER_MINUTE = 60;

/**
 * Requests that may open an MCP session one user may make in any 10 minutes. Every session is
 * one of the server's `MAX_MCP_SESSIONS`, shared by all users, and stays until it's evicted, so
 * this bounds how fast one user (a loop, or someone hostile) fills them, not how many they hold:
 * alone, about 200 minutes, after which each new session pushes out the least recently used idle
 * one, whoever's, and its client initializes again. A client opens one and reuses it.
 */
export const MCP_NEW_SESSIONS_PER_TEN_MINUTES = 10;

/**
 * `suggest` calls one user may make in any hour, every call counted, however it ends: each makes
 * Suggestions the user has to decide, so a loop is bounded well below the minute's requests.
 */
export const SUGGEST_CALLS_PER_HOUR = 30;

const MINUTE_MS = 60_000;

const HOUR_MS = 60 * MINUTE_MS;
const TEN_MINUTES_MS = 10 * MINUTE_MS;

/**
 * A sliding window per user: the times of their counted requests in the last `windowMs`. A user's
 * entry goes once their window empties, so the map holds only users active in it.
 */
export function slidingWindow(limit: number, windowMs: number) {
  const seen = new Map<string, number[]>();

  return {
    /** Counts a request at `now`; answers how many ms until one is allowed, or 0 if this one is. */
    take(userId: string, now: number): number {
      // Stryker disable next-line ArrayDeclaration: a string is never `>` a number, so the filter drops it as it would an empty list
      const recent = (seen.get(userId) ?? []).filter((at) => at > now - windowMs);
      const oldest = recent[0];

      if (recent.length >= limit && oldest !== undefined) {
        // Stryker disable next-line CallExpression: it only drops times out of the window, which every read filters out again
        seen.set(userId, recent);

        return oldest + windowMs - now;
      }

      recent.push(now);
      seen.set(userId, recent);

      return 0;
    },
    /** Forgets every user whose window has emptied by `now`. */
    sweep(now: number) {
      for (const [userId, times] of seen) {
        if (times.every((at) => at <= now - windowMs)) seen.delete(userId);
      }
    },
  };
}

const PROTOCOL_VERSION_CLAIM = 'io.modelcontextprotocol/protocolVersion';

/** What of a JSON-RPC message says whether it opens a session; the MCP server reads the rest. */
const Message = Schema.Struct({
  method: Schema.optional(Schema.Unknown),
  params: Schema.optional(
    Schema.Struct({
      _meta: Schema.optional(
        Schema.Struct({ [PROTOCOL_VERSION_CLAIM]: Schema.optional(Schema.Unknown) }),
      ),
    }),
  ),
});

/** A request's body: one message, or a batch of them. */
const RequestBody = Schema.fromJsonString(Schema.Union([Message, Schema.Array(Message)]));

/**
 * Whether `request` opens an MCP session: a POST with no `Mcp-Session-Id` whose body is (or, in a
 * batch, holds) an `initialize` claiming no protocol version in its `_meta`. With a claim it's the
 * stateless protocol's, which opens none; the `MCP-Protocol-Version` header doesn't decide it, so
 * it isn't read. The body is read as the MCP server reads it, `request.text`, which the request
 * caches, so the server still gets it; one this can't read opens nothing, as the server refuses it.
 */
const opensSession = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  if (request.method !== 'POST' || request.headers['mcp-session-id'] !== undefined) return false;

  const body = yield* request.text.pipe(
    Effect.flatMap(Schema.decodeEffect(RequestBody)),
    Effect.option,
  );

  if (Option.isNone(body)) return false;

  const messages = Array.isArray(body.value) ? body.value : [body.value];

  return messages.some(
    (message) =>
      message.method === 'initialize' &&
      message.params?._meta?.[PROTOCOL_VERSION_CLAIM] === undefined,
  );
});

/**
 * One of the Connector's per-user limits: `limit` in any `windowMs`, `per` naming it in its log
 * line. Each call counts one for the user and answers how many ms until the next is allowed, 0 if
 * this one is; a refusal is logged with the user, as a client that keeps hitting a limit (a loop,
 * or someone hostile) is worth seeing. Users idle for a window are forgotten once a window.
 */
export function perUserLimit(limit: number, windowMs: number, per: string) {
  const window = slidingWindow(limit, windowMs);
  let lastSweep = 0;

  const take = (userId: string) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;

      if (now - lastSweep > windowMs) {
        window.sweep(now);
        lastSweep = now;
      }

      const waitMs = window.take(userId, now);

      if (waitMs > 0) {
        yield* Effect.logWarning('Connector rate limited').pipe(
          Effect.annotateLogs({ limit, per, userId }),
        );
      }

      return waitMs;
    });

  return { limit, per, take };
}

/** The 30 `suggest` calls an hour, shared by the user's sessions: `suggest` makes its own. */
export const suggestCallLimit = () =>
  perUserLimit(SUGGEST_CALLS_PER_HOUR, HOUR_MS, 'suggest calls an hour');

/** A 429 with `Retry-After` in whole seconds. */
const tooMany = (waitMs: number, limit: number, per: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: 'rate_limited', error_description: `More than ${limit} ${per}.` },
    { status: 429, headers: { 'retry-after': String(Math.ceil(waitMs / 1000)) } },
  );

/**
 * Over either limit, a 429 before the MCP server reads the request. Needs the `ConnectorUser`,
 * so it runs behind identity's `RequireConnectorToken`.
 */
export const LimitMcpRequests = HttpRouter.middleware()(
  Effect.sync(() => {
    const requests = perUserLimit(MCP_REQUESTS_PER_MINUTE, MINUTE_MS, 'requests a minute');

    const newSessions = perUserLimit(
      MCP_NEW_SESSIONS_PER_TEN_MINUTES,
      TEN_MINUTES_MS,
      'new sessions in 10 minutes',
    );

    return (httpEffect) =>
      Effect.gen(function* () {
        const user = yield* ConnectorUser;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const waitMs = yield* requests.take(user.id);

        if (waitMs > 0) return tooMany(waitMs, requests.limit, requests.per);

        if (yield* opensSession(request)) {
          const sessionWaitMs = yield* newSessions.take(user.id);

          if (sessionWaitMs > 0) return tooMany(sessionWaitMs, newSessions.limit, newSessions.per);
        }

        return yield* httpEffect;
      });
  }),
);
