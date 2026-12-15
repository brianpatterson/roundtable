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
 * one of the server's `MAX_MCP_SESSIONS`, shared by all users, so this keeps one user (a loop, or
 * someone hostile) from evicting everyone else's. A client opens one and reuses it.
 */
export const MCP_NEW_SESSIONS_PER_TEN_MINUTES = 10;

const MINUTE_MS = 60_000;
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
      const recent = (seen.get(userId) ?? []).filter((at) => at > now - windowMs);
      const oldest = recent[0];

      if (recent.length >= limit && oldest !== undefined) {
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

/**
 * An `initialize` that opens a session: one whose `_meta` claims no protocol version. With a
 * claim it's the stateless protocol's, which opens none; its `MCP-Protocol-Version` header
 * doesn't decide it, so it isn't read here.
 */
const SessionInitialize = Schema.Struct({
  method: Schema.Literal('initialize'),
  params: Schema.optional(
    Schema.Struct({
      _meta: Schema.optional(
        Schema.Struct({
          'io.modelcontextprotocol/protocolVersion': Schema.optional(Schema.Unknown),
        }),
      ),
    }),
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (message) => message.params?._meta?.['io.modelcontextprotocol/protocolVersion'] === undefined,
    ),
  ),
);

const isSessionInitialize = Schema.is(SessionInitialize);

/**
 * Whether `request` opens an MCP session: a POST with no `Mcp-Session-Id` whose body is (or, in
 * a batch, holds) such an `initialize`. The body is read as the MCP server reads it,
 * `request.text`, which the request caches, so the server still gets it.
 */
const opensSession = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  if (request.method !== 'POST' || request.headers['mcp-session-id'] !== undefined) return false;

  const body = yield* request.text.pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.UnknownFromJsonString)),
    Effect.option,
  );

  if (Option.isNone(body)) return false;

  const messages = Array.isArray(body.value) ? body.value : [body.value];

  return messages.some(isSessionInitialize);
});

/** A 429 with `Retry-After` in whole seconds, and a log line: a loop, or someone hostile. */
const refuse = (userId: string, waitMs: number, limit: number, per: string) =>
  Effect.logWarning('Connector rate limited').pipe(
    Effect.annotateLogs({ limit, per, userId }),
    Effect.as(
      HttpServerResponse.jsonUnsafe(
        { error: 'rate_limited', error_description: `More than ${limit} ${per}.` },
        { status: 429, headers: { 'retry-after': String(Math.ceil(waitMs / 1000)) } },
      ),
    ),
  );

/**
 * Over either limit, a 429 before the MCP server reads the request. Needs the `ConnectorUser`,
 * so it runs behind identity's `RequireConnectorToken`.
 */
export const LimitMcpRequests = HttpRouter.middleware()(
  Effect.sync(() => {
    const requests = slidingWindow(MCP_REQUESTS_PER_MINUTE, MINUTE_MS);
    const newSessions = slidingWindow(MCP_NEW_SESSIONS_PER_TEN_MINUTES, TEN_MINUTES_MS);
    let lastSweep = 0;

    return (httpEffect) =>
      Effect.gen(function* () {
        const user = yield* ConnectorUser;
        const request = yield* HttpServerRequest.HttpServerRequest;
        const now = yield* Clock.currentTimeMillis;

        if (now - lastSweep > MINUTE_MS) {
          requests.sweep(now);
          newSessions.sweep(now);
          lastSweep = now;
        }

        const waitMs = requests.take(user.id, now);

        if (waitMs > 0) {
          return yield* refuse(user.id, waitMs, MCP_REQUESTS_PER_MINUTE, 'requests a minute');
        }

        if (yield* opensSession(request)) {
          const sessionWaitMs = newSessions.take(user.id, now);

          if (sessionWaitMs > 0) {
            return yield* refuse(
              user.id,
              sessionWaitMs,
              MCP_NEW_SESSIONS_PER_TEN_MINUTES,
              'new sessions in 10 minutes',
            );
          }
        }

        return yield* httpEffect;
      });
  }),
);
