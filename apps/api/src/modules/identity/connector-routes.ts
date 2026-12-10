// SPIKE (chore/connector-spike): the connector's routes. The two discovery documents at the root,
// where MCP clients look for them (Better Auth serves them only under /api/auth), and a stub MCP
// server at /mcp behind a bearer check against the provider's opaque access tokens.
import { createHash } from 'node:crypto';
import { oauthProviderAuthServerMetadata } from '@better-auth/oauth-provider';
import { and, count, eq, gt, isNull } from 'drizzle-orm';
import { Context, Effect, Layer, Option, Schema } from 'effect';
import { McpProtocol, McpServer, Tool, Toolkit } from 'effect/ai';
import { HttpEffect, HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import type { Env } from '../../platform/config/env.js';
import { Database } from '../../platform/database/effect.js';
// SPIKE: identity reads another module's table (ADR-0023 says only through its index).
import { applications } from '../applications/schema.js';
import { BetterAuth } from './better-auth.js';
import { CONNECTOR_SCOPE, connectorResource } from './connector.js';
import { oauthAccessTokens, users } from './schema.js';

/** The user a valid connector token belongs to. */
export class ConnectorUser extends Context.Service<
  ConnectorUser,
  { readonly id: string; readonly name: string; readonly clientId: string }
>()('roundtable/ConnectorUser') {}

const protectedResourceMetadataUrl = (env: Env) =>
  `${new URL(env.BETTER_AUTH_URL).origin}/.well-known/oauth-protected-resource/mcp`;

/** The 401 that starts sign-in in an MCP client: RFC 9728's pointer to the metadata. */
const unauthorized = (env: Env, error?: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: error ?? 'invalid_token', error_description: 'A connector token is required' },
    {
      status: 401,
      headers: {
        'www-authenticate': `Bearer ${error ? `error="${error}", ` : ''}resource_metadata="${protectedResourceMetadataUrl(env)}", scope="${CONNECTOR_SCOPE}"`,
      },
    },
  );

/** How the provider stores an opaque token: SHA-256, base64url without padding ("hashed"). */
const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/**
 * The bearer token's user, if it's a live opaque access token for this resource with the
 * connector scope: looked up on every call, so a deleted or revoked token stops at once.
 */
const verifyBearer = Effect.fnUntraced(function* (env: Env, authorization: string | undefined) {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? '');

  if (!match?.[1]) return Option.none();

  const db = yield* Database;

  const [row] = yield* db
    .select({
      userId: users.id,
      name: users.name,
      clientId: oauthAccessTokens.clientId,
      scopes: oauthAccessTokens.scopes,
      resources: oauthAccessTokens.resources,
    })
    .from(oauthAccessTokens)
    .innerJoin(users, eq(users.id, oauthAccessTokens.userId))
    .where(
      and(
        eq(oauthAccessTokens.token, hashToken(match[1])),
        isNull(oauthAccessTokens.revoked),
        gt(oauthAccessTokens.expiresAt, new Date()),
      ),
    )
    .pipe(Effect.orDie);

  if (
    !row ||
    !row.scopes.includes(CONNECTOR_SCOPE) ||
    !(row.resources ?? []).includes(connectorResource(env))
  ) {
    return Option.none();
  }

  return Option.some({ id: row.userId, name: row.name, clientId: row.clientId });
});

/** Every /mcp request needs a token, initialize included: Claude signs in only on an HTTP 401. */
const RequireConnectorToken = (env: Env) =>
  HttpRouter.middleware<{ provides: ConnectorUser }>()(
    Effect.gen(function* () {
      const db = yield* Database;

      return (httpEffect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;

          const user = yield* verifyBearer(env, request.headers['authorization']).pipe(
            Effect.provideService(Database, db),
          );

          if (Option.isNone(user)) {
            return unauthorized(
              env,
              request.headers['authorization'] ? 'invalid_token' : undefined,
            );
          }

          return yield* Effect.provideService(httpEffect, ConnectorUser, user.value);
        });
    }),
  );

const WhoAmI = Tool.make('whoami', {
  description: "The signed-in Roundtable user's name and how many Applications they track.",
  success: Schema.Struct({ name: Schema.String, applications: Schema.Number }),
  dependencies: [ConnectorUser],
})
  // Effect's defaults say a tool may destroy and reach the open world: whoami only reads.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const Tools = Toolkit.make(WhoAmI);

const ToolsLive = Tools.toLayer(
  Effect.gen(function* () {
    const db = yield* Database;

    return {
      whoami: () =>
        Effect.gen(function* () {
          const user = yield* ConnectorUser;

          const [row] = yield* db
            .select({ n: count() })
            .from(applications)
            .where(eq(applications.userId, user.id))
            .pipe(Effect.orDie);

          return { name: user.name, applications: row?.n ?? 0 };
        }),
    };
  }),
);

const ReviewPrompt = McpServer.prompt({
  name: 'weekly-review',
  title: 'Weekly job-search review',
  description: 'Review this week in Roundtable: what moved, what is due, what to do next.',
  content: () =>
    Effect.succeed(
      'Use the Roundtable connector: call whoami, then summarize my job search this week and suggest three next steps.',
    ),
});

const RoundtableSkill = McpServer.skill({
  uri: 'skill://roundtable/job-search/SKILL.md',
  files: {
    'SKILL.md': `---
name: job-search
description: How to help with a job search tracked in Roundtable
---

Call the whoami tool first to learn who the user is and how many Applications they track.
`,
  },
});

// The tool's ConnectorUser is a request-level requirement: passed as `registrations`, it becomes
// an HttpRouter.Request requirement, which RequireConnectorToken provides.
const McpLive = (env: Env) =>
  McpServer.layerHttp({
    name: 'roundtable',
    version: '0.0.0-spike',
    path: '/mcp',
    protocols: [
      McpProtocol.v2026_07_28,
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
    ],
    registrations: Layer.mergeAll(McpServer.toolkit(Tools), ReviewPrompt, RoundtableSkill).pipe(
      Layer.provide(ToolsLive),
    ),
  }).pipe(Layer.provide(RequireConnectorToken(env).layer));

/**
 * The discovery documents at the root. Authorization server metadata for the issuer
 * <origin>/api/auth is at /.well-known/oauth-authorization-server/api/auth (RFC 8414 §3.1); the
 * plain root path answers the same, for clients that don't insert the issuer's path.
 * Protected resource metadata for <origin>/mcp is at /.well-known/oauth-protected-resource/mcp
 * (RFC 9728 §3.1), and at the plain path too: mcp() answers both, given the root path.
 */
const DiscoveryLive = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* BetterAuth;
    const authServer = oauthProviderAuthServerMetadata(auth);

    return Layer.mergeAll(
      HttpRouter.add(
        'GET',
        '/.well-known/oauth-authorization-server/api/auth',
        HttpEffect.fromWebHandler(authServer),
      ),
      HttpRouter.add(
        'GET',
        '/.well-known/oauth-authorization-server',
        HttpEffect.fromWebHandler(authServer),
      ),
      HttpRouter.add(
        'GET',
        '/.well-known/oauth-protected-resource/mcp',
        HttpEffect.fromWebHandler(auth.handler),
      ),
      HttpRouter.add(
        'GET',
        '/.well-known/oauth-protected-resource',
        HttpEffect.fromWebHandler(auth.handler),
      ),
    );
  }),
);

export const ConnectorLive = (env: Env) => Layer.mergeAll(DiscoveryLive, McpLive(env));
