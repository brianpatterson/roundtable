import { eq } from 'drizzle-orm';
import { Effect, Layer } from 'effect';
import { HttpEffect, HttpRouter } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';
import { CurrentUser, RoundtableApi } from '@roundtable/contract';
import type { Env } from '../../platform/config/env.js';
import { Database } from '../../platform/database/effect.js';
import type { Log } from '../../platform/observability/logging.js';
import { AuthorizationLive, OptionalSessionLive } from './authorization.js';
import { BetterAuth, configuredProviders } from './better-auth.js';
import type { MetadataFetch } from './connector.js';
import { ConnectorLive } from './connector-routes.js';
import { users } from './schema.js';

/** The identity group of the contract: which sign-in providers this deployment offers. */
const IdentityApiLive = (env: Env) =>
  HttpApiBuilder.group(RoundtableApi, 'identity', (handlers) =>
    handlers.handleAll({
      authConfig: () =>
        Effect.succeed({ providers: configuredProviders(env).map(({ name }) => name) }),
    }),
  );

/**
 * The me group: the signed-in user's own settings that Better Auth doesn't set. Its Theme
 * (ADR-0103) is one update of the CurrentUser's row, so it's written here rather than in a
 * service. The session's user exists, so an update that matches no row is a defect, not a 404.
 */
const MeApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'me',
  Effect.fn(function* (handlers) {
    const db = yield* Database;

    return handlers.handle('setTheme', ({ payload }) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;

        const [row] = yield* db
          .update(users)
          .set({ theme: payload.theme })
          .where(eq(users.id, user.id))
          .returning({ theme: users.theme })
          .pipe(Effect.orDie);

        if (!row) {
          return yield* Effect.die(new Error('The signed-in user has no users row'));
        }

        return row;
      }),
    );
  }),
);

/**
 * Better Auth's own endpoints under /api/auth/*, as a plain route: its handler is already
 * Request → Response. BetterAuth is resolved while the route is built, because a route handler's
 * own requirements are per request and Layer.provide on the router wouldn't satisfy them.
 */
const BetterAuthRoute = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* BetterAuth;

    return HttpRouter.add('*', '/api/auth/*', HttpEffect.fromWebHandler(auth.handler));
  }),
);

/**
 * Everything identity gives the App, provided once: its endpoints (auth-config and the me group), the
 * Authorization middleware every protected group relies on, the OptionalSession middleware
 * public endpoints use to see who's calling, and Better Auth's routes, with
 * Better Auth built inside from the App's Mailer and Promise database. If identity ever becomes
 * its own service, this layer is what gets swapped for one that asks it over the network.
 */
export const IdentityLive = (
  env: Env,
  log: Log,
  options: {
    readonly onBackgroundSend?: (sent: Promise<void>) => void;
    readonly metadataFetch?: MetadataFetch;
  } = {},
) =>
  Layer.mergeAll(
    IdentityApiLive(env),
    // Behind identity's own Authorization, which the rest of the App gets from this merge.
    MeApiLive.pipe(Layer.provide(AuthorizationLive)),
    AuthorizationLive,
    OptionalSessionLive,
    BetterAuthRoute,
    // SPIKE: the connector's discovery documents and /mcp.
    ConnectorLive(env),
  ).pipe(Layer.provide(BetterAuth.layer(env, log, options)));
