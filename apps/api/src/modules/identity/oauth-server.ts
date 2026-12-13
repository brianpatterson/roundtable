import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { mcp } from '@better-auth/mcp';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { Option, Schema } from 'effect';
import type { Env } from '../../platform/config/env.js';

// The Connector's OAuth server (ADR-0097). Better Auth's mcp() is its OAuth provider configured
// for one protected resource, `/mcp`; cimd() lets a client identify itself by the URL of a Client
// ID Metadata Document instead of registering. What a connected client may then do is the
// connector module's (ADR-0096); this file only decides who gets a token, for what.

/** How a client's metadata document is fetched: the Node transport, or a test's fake. */
export type MetadataFetch = ClientMetadataResourceFetch;

/**
 * The Connector's clients, by CIMD client id: claude.ai's document, which claude.ai, Claude
 * Desktop and Claude's mobile apps share (redirect https://claude.ai/api/mcp/auth_callback). The
 * consent page names each from the web app's catalog.
 */
export const CONNECTOR_CLIENT_IDS: ReadonlyArray<string> = [
  'https://claude.ai/oauth/mcp-oauth-client-metadata',
];

/** The allowlist: the Connector's clients and `CONNECTOR_EXTRA_CLIENT_IDS`. */
export function allowedClientIds(env: Env): ReadonlySet<string> {
  return new Set([...CONNECTOR_CLIENT_IDS, ...extraClientIds(env.CONNECTOR_EXTRA_CLIENT_IDS)]);
}

/** `CONNECTOR_EXTRA_CLIENT_IDS` read as a list: comma separated, blanks dropped. */
const extraClientIds = (value: string | undefined): ReadonlyArray<string> =>
  (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

const Parameters = Schema.Record(Schema.String, Schema.Unknown);
const isString = Schema.is(Schema.String);

/**
 * The client ids an authorize request names: in its query, and for a POST (which the provider
 * also accepts, reading the form body) in its body. A repeated `client_id` is an array, which
 * no allowlist entry equals.
 */
const namedClientIds = (sources: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  sources.flatMap((source) =>
    Option.match(Schema.decodeUnknownOption(Parameters)(source), {
      onNone: () => [],
      onSome: (parameters) => ('client_id' in parameters ? [parameters['client_id']] : []),
    }),
  );

/**
 * Refuses `/oauth2/authorize`, GET or POST, for a client id off the allowlist, whatever kind of
 * id it is. cimd() checks only ids that are metadata-document URLs; this also covers a client
 * stored any other way, so no client but the Connector's can start a flow.
 */
const allowlistOnAuthorize = (allowed: ReadonlySet<string>): BetterAuthPlugin => ({
  // Stryker disable next-line StringLiteral: Better Auth uses a plugin's id only for trace span names and hasPlugin() lookups, and nothing looks this one up
  id: 'connector-allowlist',
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === '/oauth2/authorize',
        handler: createAuthMiddleware(async (ctx) => {
          const ids = namedClientIds([ctx.query, ctx.body]);

          // No client id: the provider refuses the request itself.
          if (ids.some((id) => !isString(id) || !allowed.has(id))) {
            throw new APIError('BAD_REQUEST', {
              error: 'invalid_client',
              error_description: 'client_id is not one of this server’s clients',
            });
          }
        }),
      },
    ],
  },
});

/** The one scope a Connector token carries: everything the Connector offers. */
export const CONNECTOR_SCOPE = 'connector';

/** The Connector's MCP endpoint, which every token is bound to: the public origin's /mcp. */
export const connectorResource = (env: Env) => `${new URL(env.BETTER_AUTH_URL).origin}/mcp`;

/** Better Auth's plugins for the OAuth server. */
export function oauthServerPlugins(env: Env, metadataFetch: MetadataFetch | undefined) {
  const allowed = allowedClientIds(env);

  return [
    mcp({
      resource: connectorResource(env),
      // One web page for both: signed out, it shows sign-in; signed in, consent.
      loginPage: '/connect',
      consentPage: '/connect',
      scopes: [CONNECTOR_SCOPE, 'offline_access'],
      // Clients come only through CIMD: no POST /oauth2/register. Both are the defaults, spelled
      // out so a change to them can't open registration unseen.
      allowDynamicClientRegistration: false,
      // Stryker disable next-line BooleanLiteral: the provider reads it only after refusing registration for the line above, and for discovery only without advertisedMetadata's auth methods
      allowUnauthenticatedClientRegistration: false,
      // Nor through the provider's session-authenticated client endpoints (create-client,
      // get-clients, update-client, delete-client, rotate-secret): without this hook any signed-in
      // user could create a client with their own redirect URIs. CIMD clients are stored without
      // a session, so they don't pass through it.
      // Stryker disable next-line ArrowFunction: the provider refuses on any falsy answer, so undefined refuses as false does
      clientPrivileges: () => false,
      // No client_credentials: a token always acts for one signed-in user.
      grantTypes: ['authorization_code', 'refresh_token'],
      // Only public clients. Advertising private_key_jwt (the default) makes Claude present its
      // confidential document (<id>/confidential_client), which isn't on the allowlist. This
      // changes discovery only, not what the token endpoint accepts.
      advertisedMetadata: { token_endpoint_auth_methods_supported: ['none'] },
      // Opaque access tokens, stored hashed and looked up on each call, so Disconnect ends them at
      // once. With a `resource`, the provider issues JWTs unless this is set.
      disableJwtPlugin: true,
    }),
    cimd({
      fetchClientMetadataResource: metadataFetch ?? fetchClientMetadataResource,
      metadataProfile: 'mcp-2026-07-28',
      // Checked before any fetch: an id that isn't listed is never requested, so the server can't
      // be made to reach the droplet's metadata endpoint or the compose network.
      isMetadataDocumentUrlAllowed: (clientIdUrl) => allowed.has(clientIdUrl),
    }),
    allowlistOnAuthorize(allowed),
  ];
}
