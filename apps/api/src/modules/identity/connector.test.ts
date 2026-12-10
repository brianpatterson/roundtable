// SPIKE (chore/connector-spike): what can be checked about the connector without claude.ai.
import { createHash, randomBytes } from 'node:crypto';
import diagnostics from 'node:diagnostics_channel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { applications } from '../applications/schema.js';
import {
  sessions,
  oauthAccessTokens,
  oauthConsents,
  oauthRefreshTokens,
  oauthResources,
  users,
} from './schema.js';
import { env, setupTestApp, signUp, type TestApp } from '#test/helpers';

const ORIGIN = new URL(env.BETTER_AUTH_URL).origin;
const ISSUER = `${ORIGIN}/api/auth`;
const RESOURCE = `${ORIGIN}/mcp`;

/** A test client whose metadata document only the fake transport below serves. */
const TEST_CLIENT_ID = 'https://client.example/oauth/metadata.json';
const TEST_REDIRECT = 'https://client.example/callback';

const testClientDocument = {
  client_id: TEST_CLIENT_ID,
  client_name: 'Test Client',
  client_uri: 'https://client.example',
  redirect_uris: [TEST_REDIRECT],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

/** claude.ai's document as Anthropic served it on 2026-12-10, for the same check. */
const CLAUDE_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

const claudeDocument = {
  client_id: CLAUDE_CLIENT_ID,
  client_name: 'Claude',
  client_uri: 'https://claude.ai',
  redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
  grant_types: [
    'authorization_code',
    'refresh_token',
    'urn:ietf:params:oauth:grant-type:jwt-bearer',
  ],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

const documents: Record<string, object> = {
  [TEST_CLIENT_ID]: testClientDocument,
  [CLAUDE_CLIENT_ID]: claudeDocument,
};

/** Serves the documents above from memory, and records every URL it's asked for. */
const fakeTransport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new Request(input, init).url;
  const document = documents[url];

  return document
    ? Response.json(document, { headers: { 'cache-control': 'max-age=60' } })
    : new Response('not found', { status: 404 });
});

function pkce() {
  const verifier = randomBytes(32).toString('base64url');

  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function authorizeUrl(clientId: string, challenge: string, redirectUri = TEST_REDIRECT) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'connector offline_access',
    state: 'state-123',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: RESOURCE,
  });

  return `/api/auth/oauth2/authorize?${params}`;
}

async function mcpCall(t: TestApp, token: string | undefined, body: object, session?: string) {
  const res = await t.fetchAs()(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(session && { 'mcp-session-id': session }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });

  return res;
}

/** Reads a JSON-RPC answer whether it came as JSON or as one SSE event. */
async function rpcResult(res: Response) {
  const text = await res.text();
  const data = text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)?.[1];

  if (!data) throw new Error(`no JSON-RPC answer: ${res.status} ${text}`);

  return JSON.parse(data) as { result?: Record<string, unknown>; error?: unknown };
}

/** Signs in, authorizes, consents and exchanges the code: the whole flow a client runs. */
async function connect(t: TestApp, cookie: string) {
  const { verifier, challenge } = pkce();

  const authorize = await t.inject({
    method: 'GET',
    url: authorizeUrl(TEST_CLIENT_ID, challenge),
    headers: { cookie },
  });

  expect(authorize.statusCode, authorize.body).toBe(302);

  const consentPage = new URL(authorize.headers['location'] ?? '', ORIGIN);

  expect(consentPage.pathname).toBe('/connect');

  const consent = await t.inject({
    method: 'POST',
    url: '/api/auth/oauth2/consent',
    headers: { cookie, origin: ORIGIN },
    payload: { accept: true, oauth_query: consentPage.search.slice(1) },
  });

  expect(consent.statusCode).toBe(200);

  const back = new URL(consent.json<{ redirect: boolean; url: string }>().url);

  expect(`${back.origin}${back.pathname}`).toBe(TEST_REDIRECT);
  expect(back.searchParams.get('state')).toBe('state-123');

  const code = back.searchParams.get('code') ?? '';

  const token = await t.fetchAs()(`${ISSUER}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: TEST_REDIRECT,
      client_id: TEST_CLIENT_ID,
      code_verifier: verifier,
      resource: RESOURCE,
    }),
  });

  const body = (await token.json()) as Record<string, unknown>;

  expect(token.status, JSON.stringify(body)).toBe(200);

  return body as {
    access_token: string;
    refresh_token?: string;
    scope: string;
    token_type: string;
  };
}

describe('the connector spike', () => {
  const t = setupTestApp({
    env: { CONNECTOR_EXTRA_CLIENT_IDS: TEST_CLIENT_ID },
    metadataFetch: fakeTransport,
  });

  // reset() empties every table, oauth_resources too, which mcp() seeds once at startup: the
  // connector would answer invalid_target until a restart. So reset once, and between tests
  // delete only the users (their sessions, tokens, consents and Applications go with them).
  beforeAll(async () => {
    await t.migrate();
    // A lookup seeds the resource (if init couldn't, the table not existing yet); keep its row.
    await t.inject({ method: 'GET', url: authorizeUrl(TEST_CLIENT_ID, pkce().challenge) });
    const seeded = await t.db.select().from(oauthResources);

    expect(seeded.map((row) => row.identifier)).toEqual([RESOURCE]);
    await t.reset();
    await t.db.insert(oauthResources).values(seeded);
  });
  beforeEach(async () => {
    await t.db.delete(users);
    fakeTransport.mockClear();
  });
  afterAll(() => t.close());

  describe('discovery documents at the root', () => {
    it.each([
      '/.well-known/oauth-authorization-server/api/auth',
      '/.well-known/oauth-authorization-server',
    ])('serves authorization server metadata at %s', async (url) => {
      const res = await t.inject({ method: 'GET', url });

      expect(res.statusCode).toBe(200);

      const metadata = res.json<Record<string, unknown>>();

      expect(metadata).toMatchObject({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/oauth2/authorize`,
        token_endpoint: `${ISSUER}/oauth2/token`,
        client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ['S256'],
        scopes_supported: ['connector', 'offline_access'],
      });
      // Public clients only, so Claude uses its public CIMD document.
      expect(metadata['token_endpoint_auth_methods_supported']).toEqual(['none']);
      expect(metadata['grant_types_supported']).toEqual(['authorization_code', 'refresh_token']);
      // No Dynamic Client Registration.
      expect(metadata).not.toHaveProperty('registration_endpoint');
      console.log('AS metadata', url, JSON.stringify(metadata));
    });

    it.each(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'])(
      'serves protected resource metadata at %s',
      async (url) => {
        const res = await t.inject({ method: 'GET', url });

        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toMatchObject({
          resource: RESOURCE,
          authorization_servers: [ISSUER],
          bearer_methods_supported: ['header'],
          scopes_supported: ['connector'],
        });
        console.log('PRM', url, res.body);
      },
    );
  });

  describe('/mcp without a valid token', () => {
    it('answers 401 with a pointer to the protected resource metadata', async () => {
      const res = await mcpCall(t, undefined, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {},
      });

      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="connector"`,
      );
    });

    it('answers 401 invalid_token for a token it does not know', async () => {
      const res = await mcpCall(t, 'not-a-token', { jsonrpc: '2.0', id: 1, method: 'ping' });

      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
    });
  });

  describe('/authorize', () => {
    it('sends a signed-out browser to /connect with the signed query', async () => {
      const { challenge } = pkce();
      const res = await t.inject({ method: 'GET', url: authorizeUrl(TEST_CLIENT_ID, challenge) });

      expect(res.statusCode).toBe(302);

      const location = new URL(res.headers['location'] ?? '', ORIGIN);

      expect(location.origin + location.pathname).toBe(`${ORIGIN}/connect`);
      expect(location.searchParams.get('client_id')).toBe(TEST_CLIENT_ID);
      expect(location.searchParams.get('sig')).toBeTruthy();
      expect(location.searchParams.get('exp')).toBeTruthy();
      console.log('signed-out redirect', location.toString());

      // The allowlisted client's document, if fetched at all (it may be cached), came through
      // the transport.
      for (const [input] of fakeTransport.mock.calls) expect(String(input)).toBe(TEST_CLIENT_ID);
    });

    it("accepts claude.ai's real metadata document", async () => {
      const { challenge } = pkce();

      const res = await t.inject({
        method: 'GET',
        url: authorizeUrl(CLAUDE_CLIENT_ID, challenge, 'https://claude.ai/api/mcp/auth_callback'),
      });

      expect(res.statusCode, res.body).toBe(302);
      expect(new URL(res.headers['location'] ?? '', ORIGIN).pathname).toBe('/connect');
    });

    it('refuses a client id that is not on the allowlist before fetching it', async () => {
      const { challenge } = pkce();

      const res = await t.inject({
        method: 'GET',
        url: authorizeUrl('https://evil.example/client.json', challenge),
      });

      console.log('not allowlisted', res.statusCode, res.headers['location'], res.body);
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(fakeTransport).not.toHaveBeenCalled();
    });
    it('Deny sends the client back with access_denied and issues nothing', async () => {
      const { cookie, user } = await signUp(t);

      const authorize = await t.inject({
        method: 'GET',
        url: authorizeUrl(TEST_CLIENT_ID, pkce().challenge),
        headers: { cookie },
      });

      const consentPage = new URL(authorize.headers['location'] ?? '', ORIGIN);

      const deny = await t.inject({
        method: 'POST',
        url: '/api/auth/oauth2/consent',
        headers: { cookie, origin: ORIGIN },
        payload: { accept: false, oauth_query: consentPage.search.slice(1) },
      });

      const back = new URL(deny.json<{ url: string }>().url);

      expect(`${back.origin}${back.pathname}`).toBe(TEST_REDIRECT);
      expect(back.searchParams.get('error')).toBe('access_denied');
      expect(back.searchParams.get('code')).toBeNull();
      expect(
        await t.db.select().from(oauthConsents).where(eq(oauthConsents.userId, user.id)),
      ).toEqual([]);
    });
  });

  describe('client ids at the cloud metadata address', () => {
    // Allowlisted on purpose, so the check below is the plugin's and the transport's, not ours.
    const metadataIds = ['http://169.254.169.254/', 'https://169.254.169.254/'];
    const realTransport = vi.fn(fetchClientMetadataResource);

    const exposed = setupTestApp({
      env: { CONNECTOR_EXTRA_CLIENT_IDS: metadataIds.join(',') },
      metadataFetch: realTransport,
    });

    beforeAll(() => exposed.migrate());
    afterAll(() => exposed.close());

    it.each(metadataIds)('makes no request for %s, even allowlisted', async (clientId) => {
      const { challenge } = pkce();
      // Every HTTP request Node starts, through node:http(s) or fetch, passes these channels.
      const started: string[] = [];

      const onHttp = (message: unknown) => {
        const { request } = message as { request: { host: string; path: string } };

        started.push(`http ${request.host}${request.path}`);
      };

      const onFetch = (message: unknown) => {
        const { request } = message as { request: { origin: string; path: string } };

        started.push(`fetch ${request.origin}${request.path}`);
      };

      diagnostics.subscribe('http.client.request.start', onHttp);
      diagnostics.subscribe('undici:request:create', onFetch);

      try {
        const res = await exposed.inject({
          method: 'GET',
          url: authorizeUrl(clientId, challenge, 'https://client.example/callback'),
        });

        console.log(
          'metadata address',
          clientId,
          res.statusCode,
          res.headers['location'],
          res.body,
        );
        // Refused: an error, or a redirect to Better Auth's own error page, never the client's.
        expect(
          res.statusCode >= 400 || /\/api\/auth\/error\?/.test(res.headers['location'] ?? ''),
        ).toBe(true);
        expect(realTransport).not.toHaveBeenCalled();
        expect(started).toEqual([]);
      } finally {
        diagnostics.unsubscribe('http.client.request.start', onHttp);
        diagnostics.unsubscribe('undici:request:create', onFetch);
      }
    });

    it('the channels do see a request the transport makes', async () => {
      const started: string[] = [];

      const onHttp = (message: unknown) => {
        const { request } = message as { request: { host: string } };

        started.push(request.host);
      };

      diagnostics.subscribe('http.client.request.start', onHttp);

      try {
        // A public host that refuses quickly or answers: either way the request starts.
        await Promise.resolve(
          fetchClientMetadataResource('https://1.1.1.1/', {
            signal: AbortSignal.timeout(3000),
          }),
        ).catch(() => undefined);
      } finally {
        diagnostics.unsubscribe('http.client.request.start', onHttp);
      }

      console.log('control request hosts', started);
      expect(started.length).toBeGreaterThan(0);
    });

    it('the Node transport itself refuses the metadata address', async () => {
      await expect(fetchClientMetadataResource('https://169.254.169.254/')).rejects.toThrow(
        /public-routable/,
      );
      await expect(fetchClientMetadataResource('http://169.254.169.254/')).rejects.toThrow(/HTTPS/);
    });
  });

  describe('the round trip', () => {
    it('authorizes, consents, exchanges the code and calls whoami', async () => {
      const { cookie, user } = await signUp(t);

      await t.db.insert(applications).values([
        { userId: user.id, company: 'Acme', jobTitle: 'Engineer' },
        { userId: user.id, company: 'Globex', jobTitle: 'Engineer' },
      ]);

      const tokens = await connect(t, cookie);

      console.log(
        'token response',
        JSON.stringify({
          ...tokens,
          access_token: `${tokens.access_token.slice(0, 6)}…`,
          refresh_token: tokens.refresh_token && '…',
        }),
      );
      // Opaque: not a JWT (three base64url parts).
      expect(tokens.access_token.split('.')).toHaveLength(1);
      expect(tokens.token_type.toLowerCase()).toBe('bearer');
      expect(tokens.scope.split(' ').sort()).toEqual(['connector', 'offline_access']);
      expect(tokens.refresh_token).toBeTruthy();

      const init = await mcpCall(t, tokens.access_token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'spike-test', version: '0' },
        },
      });

      expect(init.status).toBe(200);

      const session = init.headers.get('mcp-session-id') ?? undefined;
      const initResult = await rpcResult(init);

      console.log('initialize', JSON.stringify(initResult));

      await mcpCall(
        t,
        tokens.access_token,
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        session,
      );

      const list = await rpcResult(
        await mcpCall(
          t,
          tokens.access_token,
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
          session,
        ),
      );

      console.log('tools/list', JSON.stringify(list));

      const prompts = await rpcResult(
        await mcpCall(
          t,
          tokens.access_token,
          { jsonrpc: '2.0', id: 3, method: 'prompts/list' },
          session,
        ),
      );

      console.log('prompts/list', JSON.stringify(prompts));

      const resources = await rpcResult(
        await mcpCall(
          t,
          tokens.access_token,
          { jsonrpc: '2.0', id: 4, method: 'resources/list' },
          session,
        ),
      );

      console.log('resources/list', JSON.stringify(resources));

      const call = await rpcResult(
        await mcpCall(
          t,
          tokens.access_token,
          {
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'whoami', arguments: {} },
          },
          session,
        ),
      );

      console.log('whoami', JSON.stringify(call));
      expect(JSON.stringify(call.result)).toContain('"applications\\":2');
      expect(JSON.stringify(call.result)).toContain('Test User');
    });

    it('ends /mcp access at once when the consent and tokens are deleted', async () => {
      const { cookie, user } = await signUp(t);
      const tokens = await connect(t, cookie);

      const ping = () =>
        mcpCall(t, tokens.access_token, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'spike-test', version: '0' },
          },
        });

      expect((await ping()).status).toBe(200);

      // Deleting the consent alone leaves the token working (the research's finding).
      await t.db.delete(oauthConsents).where(eq(oauthConsents.userId, user.id));
      expect((await ping()).status).toBe(200);

      // Disconnect: the client+user tokens go too.
      await t.db.delete(oauthAccessTokens).where(eq(oauthAccessTokens.userId, user.id));
      await t.db.delete(oauthRefreshTokens).where(eq(oauthRefreshTokens.userId, user.id));
      expect((await ping()).status).toBe(401);

      // And the refresh token no longer gets a new one.
      const refresh = await t.fetchAs()(`${ISSUER}/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token ?? '',
          client_id: TEST_CLIENT_ID,
          resource: RESOURCE,
        }),
      });

      console.log('refresh after disconnect', refresh.status, await refresh.text());
      expect(refresh.status).toBe(400);
    });

    it('what signing out of Roundtable does to a connection', async () => {
      const { cookie, user } = await signUp(t);
      const tokens = await connect(t, cookie);

      // Sign out of the browser: Better Auth deletes the session row.
      await t.db.delete(sessions).where(eq(sessions.userId, user.id));

      const init = await mcpCall(t, tokens.access_token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'spike-test', version: '0' },
        },
      });

      const refresh = await t.fetchAs()(`${ISSUER}/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token ?? '',
          client_id: TEST_CLIENT_ID,
          resource: RESOURCE,
        }),
      });

      const refreshBody = await refresh.text();

      console.log('after sign-out: /mcp', init.status, 'refresh', refresh.status, refreshBody);
      // The connection outlives the browser session: the token works and refreshes (SPIKE.md).
      expect(init.status).toBe(200);
      expect(refresh.status).toBe(200);
    });
  });
});
