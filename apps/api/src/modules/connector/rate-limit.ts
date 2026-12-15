import { Clock, Effect } from 'effect';
import { HttpRouter, HttpServerResponse } from 'effect/http';
import { ConnectorUser } from '../identity/index.js';

// Per-user limits on /mcp (ADR-0096), counted in this process's memory: there is one API process
// (docs/architecture.md §2), and a restart that forgets the counts costs nothing, as no AI spend
// is at stake. A second API process would need them in Postgres (§8).

/** Requests one user may make to /mcp in any minute: every request, initialize included. */
export const MCP_REQUESTS_PER_MINUTE = 60;

const MINUTE_MS = 60_000;

/**
 * A sliding window per user: the times of their requests in the last minute. A user's entry goes
 * once their window empties, so the map holds only users active in the last minute.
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
 * Over the limit, a 429 with `Retry-After` in whole seconds, before the MCP server reads the
 * request. Needs the `ConnectorUser`, so it runs behind identity's `RequireConnectorToken`.
 */
export const LimitMcpRequests = HttpRouter.middleware()(
  Effect.sync(() => {
    const window = slidingWindow(MCP_REQUESTS_PER_MINUTE, MINUTE_MS);
    let lastSweep = 0;

    return (httpEffect) =>
      Effect.gen(function* () {
        const user = yield* ConnectorUser;
        const now = yield* Clock.currentTimeMillis;

        if (now - lastSweep > MINUTE_MS) {
          window.sweep(now);
          lastSweep = now;
        }

        const waitMs = window.take(user.id, now);

        if (waitMs > 0) {
          // A client that keeps hitting the limit is worth seeing: a loop, or someone hostile.
          yield* Effect.logWarning('Connector rate limited').pipe(
            Effect.annotateLogs({ limit: MCP_REQUESTS_PER_MINUTE, userId: user.id }),
          );

          return HttpServerResponse.jsonUnsafe(
            {
              error: 'rate_limited',
              error_description: `More than ${MCP_REQUESTS_PER_MINUTE} requests in a minute.`,
            },
            { status: 429, headers: { 'retry-after': String(Math.ceil(waitMs / 1000)) } },
          );
        }

        return yield* httpEffect;
      });
  }),
);
