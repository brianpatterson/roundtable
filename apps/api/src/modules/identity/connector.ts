// SPIKE (chore/connector-spike): the connector's authorization server (ADR-0096, ADR-0097).
// Better Auth's mcp() is @better-auth/oauth-provider configured for one MCP resource; cimd()
// lets a client identify itself by an https URL (a Client ID Metadata Document) instead of
// registering. Never merged: its findings feed one hand-built PR (SPIKE.md).
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { mcp } from '@better-auth/mcp';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import type { Env } from '../../platform/config/env.js';

export type MetadataFetch = ClientMetadataResourceFetch;

/**
 * The CIMD client id URLs the connector accepts, and the name /connect shows for each. Both
 * documents are served by Anthropic (fetched 2026-12-10): claude.ai's (web, Desktop, mobile,
 * Cowork; redirect https://claude.ai/api/mcp/auth_callback) and Claude Code's (loopback).
 */
export const CONNECTOR_CLIENT_IDS = {
  'https://claude.ai/oauth/mcp-oauth-client-metadata': 'Claude',
  'https://claude.ai/oauth/claude-code-client-metadata': 'Claude Code',
} as const satisfies Record<string, string>;

/** The allowlist, plus CONNECTOR_EXTRA_CLIENT_IDS for the spike (comma separated). */
export function allowedClientIds(env: Env): ReadonlySet<string> {
  const extra = (env.CONNECTOR_EXTRA_CLIENT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

  return new Set([...Object.keys(CONNECTOR_CLIENT_IDS), ...extra]);
}

/** What a connector token may do: everything the connector offers, for now. */
export const CONNECTOR_SCOPE = 'connector';

/** The MCP endpoint's URL, which tokens are bound to: the public origin's /mcp. */
export const connectorResource = (env: Env) => `${new URL(env.BETTER_AUTH_URL).origin}/mcp`;

/** Better Auth's issuer: its base URL, the public origin's /api/auth. */
export const connectorIssuer = (env: Env) => `${new URL(env.BETTER_AUTH_URL).origin}/api/auth`;

export function connectorPlugins(env: Env, metadataFetch?: MetadataFetch) {
  const allowed = allowedClientIds(env);

  return [
    mcp({
      resource: connectorResource(env),
      // One SPA page for both: signed out, AuthGate shows sign-in at any URL.
      loginPage: '/connect',
      consentPage: '/connect',
      scopes: [CONNECTOR_SCOPE, 'offline_access'],
      // Clients come only through CIMD: no POST /oauth2/register (its default, spelled out).
      allowDynamicClientRegistration: false,
      allowUnauthenticatedClientRegistration: false,
      // No client_credentials: a connector token always acts for a signed-in user.
      grantTypes: ['authorization_code', 'refresh_token'],
      // Advertise only public clients. Listing private_key_jwt (the derived default) lets Claude
      // present its confidential document (<id>/confidential_client) instead, which isn't on the
      // allowlist. This changes only discovery, not what the token endpoint accepts.
      advertisedMetadata: { token_endpoint_auth_methods_supported: ['none'] },
      // Opaque access tokens, looked up in oauth_access_tokens on every /mcp call. With a
      // `resource`, the provider issues a JWT unless this is set (and fails with `jwt_config`
      // when the jwt() plugin is missing): see SPIKE.md.
      disableJwtPlugin: true,
      // A token for the MCP resource is valid for an hour, Better Auth's default; refresh via
      // offline_access.
    }),
    cimd({
      fetchClientMetadataResource: metadataFetch ?? fetchClientMetadataResource,
      metadataProfile: 'mcp-2026-07-28',
      // Checked before any fetch: an id that isn't listed is never requested.
      isMetadataDocumentUrlAllowed: (clientIdUrl) => allowed.has(clientIdUrl),
    }),
  ];
}
