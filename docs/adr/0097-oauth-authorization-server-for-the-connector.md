# 0097. Make Roundtable an OAuth authorization server for the Connector, with Better Auth's `mcp()` plugin

- **Status:** Accepted (2026-12-11: the spike connected claude.ai end to end; [findings](../research/2026-12-connector-spike.md))
- **Date:** 2026-12-02

## Context

The Connector ([ADR-0096](0096-ai-through-the-users-own-claude.md)) is a remote MCP server that
each user adds to their own Claude. Claude's custom connectors authenticate a user through OAuth,
following the MCP authorization spec: discovery metadata, PKCE, and a redirect to
`https://claude.ai/api/mcp/auth_callback`
([building connectors](https://claude.com/docs/connectors/building)). The other options Claude
offers, a static credential set by an organization owner or no authentication, can't tell users
apart. So Roundtable must issue OAuth tokens for its own users, which it doesn't today: identity
runs Better Auth with session cookies
([ADR-0011](0011-authentication.md)), and owns it and the `Authorization` middleware.

This is new authentication surface on a public repository: a consent screen, client registration,
access and refresh tokens, and revocation.

## Options considered

1. **Better Auth's `mcp()` plugin** (`@better-auth/mcp`), built on its OAuth Provider: serves the
   protected-resource (RFC 9728) and authorization-server (RFC 8414) metadata, requires PKCE with
   S256, stores consents a user can list and revoke, and identifies clients through Client ID
   Metadata Documents (`@better-auth/cimd`), with Dynamic Client Registration off unless enabled.
   It reuses our users, sessions and sign-in page. It adds seven tables (`oauthClient`,
   `oauthAccessToken`, `oauthRefreshToken`, `oauthConsent`, `oauthClientAssertion`,
   `oauthResource`, `oauthClientResource`), and its docs don't state its stability.
2. **Better Auth's generic `oauthProvider()`** with the MCP metadata added by hand. The same
   tables and more of our own code; the `mcp()` docs say not to register both.
3. **A separate authorization server** (a hosted identity provider, or one written by hand).
   A second user store or a federation between them, or the riskiest code in the app written by
   us.

## Decision

Option 1, with CIMD client ids and Dynamic Client Registration off. Access tokens are scoped to
the Connector: they work only on `/mcp`, and a session cookie never does. The user sees a consent
screen naming the client and what it can do, and a **Connected apps** section on their account page
listing each client, when it connected and when it was last used, with Disconnect, which revokes its
tokens.

- **Clients:** a CIMD `client_id` is a URL the authorization server fetches, sent by an
  unauthenticated caller to `/authorize`, so it's a server-side fetch of a user-supplied URL. Only
  an allowlist of client ids is accepted (claude.ai's, the one client named), checked before
  any fetch, so the server never reaches the droplet's metadata endpoint or the compose network.
  `/authorize` is rate-limited per IP like sign-in.
- **The edge:** `apps/web/Caddyfile` routes `/mcp` and the two `/.well-known/oauth-*` metadata
  paths to the API (today only `/api/*` reaches it, and every other path gets the SPA), and the
  CSP's `form-action 'self'` is checked against the consent form, whose submit redirects to the
  client's callback on claude.ai.

It starts with a spike, before any of it is built: claude.ai connects to Roundtable through a local
tunnel and completes sign-in, consent and one tool call, and the spike records which of tools,
prompts and skills claude.ai shows, whether `@better-auth/cimd` limits which `client_id` URLs it
fetches (a `client_id` of `http://169.254.169.254/` must make no request), and, behind the real
Caddyfile on a staging host, whether discovery reaches the API and consent completes in Chromium. If the plugin can't do that, this ADR is superseded rather than
worked around.

## Consequences

- Identity owns seven more tables and the consent and Connected apps pages, all owner paths built
  by hand. Its packages are pinned and upgraded with Better Auth's.
- A Better Auth bump can now change how third-party tokens are issued, so those bumps get the same
  reading as an `effect` bump: the diff, and the Connector's tests.
- Revoking access is in the user's hands from day one. A leaked token reaches only the Connector's
  three tools, for one user, until revoked or expired.
- If the MCP authorization spec moves (it has changed three times since 2025), the plugin is where
  we follow it, rather than our own code.
