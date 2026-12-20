import { createHash } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { Context, Effect, Option } from 'effect';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import type { Env } from '../../platform/config/env.js';
import { Database } from '../../platform/database/effect.js';
import { CONNECTOR_SCOPE, connectorResource } from './oauth-server.js';
import { oauthAccessTokens } from './schema.js';

// Who a request to the Connector's MCP endpoint is for (ADR-0097): a live access token the OAuth
// server issued, for `/mcp`, with the `connector` scope. Identity owns the tokens, so it alone
// reads them; the connector module mounts its server behind `RequireConnectorToken` and sees only
// the `ConnectorUser` it provides.

/** The user a valid Connector token acts for. */
export class ConnectorUser extends Context.Service<ConnectorUser, { readonly id: string }>()(
  'roundtable/ConnectorUser',
) {}

/** How the provider stores an opaque access token: SHA-256, base64url without padding. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/**
 * The user a bearer token acts for, if `authorization` carries a live, unrevoked access token for
 * `/mcp` with the connector scope. Looked up on every request, so Disconnect ends it at once.
 */
const verifyBearer = Effect.fn('ConnectorToken.verify')(function* (
  env: Env,
  authorization: string | undefined,
) {
  // Stryker disable next-line StringLiteral: no header and any other text that isn't "Bearer <token>" are both no match
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? '');

  if (!match?.[1]) return Option.none<string>();

  const db = yield* Database;

  const [row] = yield* db
    .select({
      userId: oauthAccessTokens.userId,
      scopes: oauthAccessTokens.scopes,
      resources: oauthAccessTokens.resources,
    })
    .from(oauthAccessTokens)
    .where(
      and(
        eq(oauthAccessTokens.token, hashToken(match[1])),
        isNull(oauthAccessTokens.revoked),
        gt(oauthAccessTokens.expiresAt, new Date()),
      ),
    )
    .pipe(Effect.orDie);

  if (
    !row?.userId ||
    !row.scopes.includes(CONNECTOR_SCOPE) ||
    // Stryker disable next-line ArrayDeclaration: any list without the /mcp resource is refused, empty or not
    !(row.resources ?? []).includes(connectorResource(env))
  ) {
    return Option.none<string>();
  }

  return Option.some(row.userId);
});

/**
 * The 401 that starts sign-in in an MCP client: RFC 9728's pointer to the protected resource's
 * metadata, and `invalid_token` when a token was sent but isn't one (RFC 6750 §3.1).
 */
const unauthorized = (env: Env, tokenSent: boolean) => {
  const metadata = `${new URL(env.BETTER_AUTH_URL).origin}/.well-known/oauth-protected-resource/mcp`;
  const error = tokenSent ? 'error="invalid_token", ' : '';

  // The body says what the header does: `invalid_token` only when a token was sent.
  return HttpServerResponse.jsonUnsafe(
    tokenSent
      ? { error: 'invalid_token', error_description: 'The Connector token is not valid.' }
      : { error_description: 'A Connector token is required.' },
    {
      status: 401,
      headers: {
        'www-authenticate': `Bearer ${error}resource_metadata="${metadata}", scope="${CONNECTOR_SCOPE}"`,
      },
    },
  );
};

/**
 * Every request to the routes it's provided to needs a Connector token, `initialize` included:
 * an MCP client starts sign-in only on an HTTP 401. Provides the token's `ConnectorUser`.
 */
export const RequireConnectorToken = (env: Env) =>
  HttpRouter.middleware<{ provides: ConnectorUser }>()(
    Effect.gen(function* () {
      const db = yield* Database;

      return (httpEffect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const authorization = request.headers['authorization'];

          const userId = yield* verifyBearer(env, authorization).pipe(
            Effect.provideService(Database, db),
          );

          if (Option.isNone(userId)) return unauthorized(env, authorization !== undefined);

          return yield* Effect.provideService(httpEffect, ConnectorUser, { id: userId.value });
        });
    }),
  );
