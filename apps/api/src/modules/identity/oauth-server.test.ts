import { createHash, randomBytes } from 'node:crypto';
import diagnostics from 'node:diagnostics_channel';
import { request } from 'node:https';
import { eq } from 'drizzle-orm';
import { Schema } from 'effect';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import {
  oauthAccessTokens,
  oauthClientResources,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  sessions,
} from './schema.js';
import { allowedClientIds, CONNECTOR_CLIENT_IDS } from './oauth-server.js';
import {
  env,
  linkPath,
  mcpPost,
  mcpSession,
  setupTestApp,
  signUp,
  takeEmail,
  type TestApp,
} from '#test/helpers';

// The Connector's OAuth server (ADR-0097), end to end through the App: discovery, the allowlist
// checked before any fetch, consent, opaque tokens, and Connected apps with Disconnect.

const ORIGIN = new URL(env.BETTER_AUTH_URL).origin;
const ISSUER = `${ORIGIN}/api/auth`;
const RESOURCE = `${ORIGIN}/mcp`;

interface ClientDocument {
  readonly client_id: string;
  readonly client_name: string;
  readonly client_uri: string;
  readonly redirect_uris: ReadonlyArray<string>;
  readonly grant_types: ReadonlyArray<string>;
  readonly response_types: ReadonlyArray<string>;
  readonly token_endpoint_auth_method: string;
}

/** A test client, allowlisted through CONNECTOR_EXTRA_CLIENT_IDS; only the fake serves it. */
const TEST_CLIENT: ClientDocument = {
  client_id: 'https://client.example/oauth/metadata.json',
  client_name: 'Test Client',
  client_uri: 'https://client.example',
  redirect_uris: ['https://client.example/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

/** claude.ai's document as Anthropic served it on 2026-12-10. */
const CLAUDE: ClientDocument = {
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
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

/** An allowlisted client whose document has no client_name, which the MCP profile requires. */
const NAMELESS: Omit<ClientDocument, 'client_name'> = {
  client_id: 'https://nameless.example/oauth/metadata.json',
  client_uri: 'https://nameless.example',
  redirect_uris: ['https://nameless.example/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

const documents = new Map<string, object>(
  [TEST_CLIENT, CLAUDE, NAMELESS].map((doc) => [doc.client_id, doc]),
);

/** Serves the documents above from memory, in place of the Node transport. */
const fakeTransport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const document = documents.get(new Request(input, init).url);

  return document
    ? Response.json(document, { headers: { 'cache-control': 'max-age=60' } })
    : new Response('not found', { status: 404 });
});

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  scope: Schema.String,
  token_type: Schema.String,
  expires_in: Schema.Finite,
});

const readTokenAnswer = Schema.decodeUnknownSync(TokenAnswer);
const readConsentAnswer = Schema.decodeUnknownSync(Schema.Struct({ url: Schema.String }));

const ConnectedAppAnswer = Schema.Struct({
  id: Schema.String,
  clientId: Schema.String,
  name: Schema.NullOr(Schema.String),
  connectedAt: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
});

const readConnectedApps = Schema.decodeUnknownSync(Schema.Array(ConnectedAppAnswer));

function pkce() {
  const verifier = randomBytes(32).toString('base64url');

  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function authorizePath(clientId: string, redirectUri: string, challenge: string) {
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

/** An authorize request from one of the documents above. */
const authorizeAs = (client: ClientDocument, challenge: string) =>
  authorizePath(client.client_id, client.redirect_uris[0] ?? '', challenge);

/** The consent page an authorize request sends the browser to, with its signed query. */
async function consentPage(t: TestApp, cookie: string, client: ClientDocument, challenge: string) {
  const authorize = await t.inject({
    method: 'GET',
    url: authorizeAs(client, challenge),
    headers: { cookie },
  });

  expect(authorize.statusCode, authorize.body).toBe(302);

  return new URL(authorize.headers['location'] ?? '', ORIGIN);
}

/** Allow or Deny on the consent page: the client's redirect URL the browser is sent to. */
async function consent(t: TestApp, cookie: string, page: URL, accept: boolean) {
  const res = await t.inject({
    method: 'POST',
    url: '/api/auth/oauth2/consent',
    headers: { cookie, origin: ORIGIN },
    payload: { accept, oauth_query: page.search.slice(1) },
  });

  expect(res.statusCode, res.body).toBe(200);

  return new URL(readConsentAnswer(res.json()).url);
}

function tokenRequest(t: TestApp, body: Record<string, string>) {
  return t.fetchAs()(`${ISSUER}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
}

/** The whole flow a client runs, signed in: authorize, Allow, and the code for tokens. */
async function connect(t: TestApp, cookie: string, client: ClientDocument = TEST_CLIENT) {
  const { verifier, challenge } = pkce();
  const back = await consent(t, cookie, await consentPage(t, cookie, client, challenge), true);

  expect(`${back.origin}${back.pathname}`).toBe(client.redirect_uris[0]);
  expect(back.searchParams.get('state')).toBe('state-123');

  const res = await tokenRequest(t, {
    grant_type: 'authorization_code',
    code: back.searchParams.get('code') ?? '',
    redirect_uri: client.redirect_uris[0] ?? '',
    client_id: client.client_id,
    code_verifier: verifier,
    resource: RESOURCE,
  });

  expect(res.status).toBe(200);

  return readTokenAnswer(await res.json());
}

function refresh(t: TestApp, refreshToken: string, client: ClientDocument = TEST_CLIENT) {
  return tokenRequest(t, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: client.client_id,
    resource: RESOURCE,
  });
}

async function connectedApps(t: TestApp, cookie: string) {
  const res = await t.inject({ method: 'GET', url: '/api/me/connected-apps', headers: { cookie } });

  expect(res.statusCode).toBe(200);

  return readConnectedApps(res.json());
}

function disconnect(t: TestApp, cookie: string, id: string) {
  return t.inject({
    method: 'DELETE',
    url: `/api/me/connected-apps/${id}`,
    headers: { cookie, origin: ORIGIN },
  });
}

// Every HTTP request Node starts, through node:http(s) or fetch, passes one of these.
const REQUEST_CHANNELS = ['http.client.request.start', 'undici:request:create'];

/** How many outgoing HTTP requests started while `run` ran. */
async function requestsStartedDuring(run: () => Promise<void>) {
  let started = 0;
  const onStart = () => void started++;

  for (const name of REQUEST_CHANNELS) diagnostics.subscribe(name, onStart);

  try {
    await run();
  } finally {
    for (const name of REQUEST_CHANNELS) diagnostics.unsubscribe(name, onStart);
  }

  return started;
}

describe("the Connector's OAuth server", () => {
  const t = setupTestApp({
    env: { CONNECTOR_EXTRA_CLIENT_IDS: [TEST_CLIENT.client_id, NAMELESS.client_id].join(',') },
    metadataFetch: fakeTransport,
  });

  beforeAll(() => t.migrate());
  beforeEach(async () => {
    await t.reset();
    fakeTransport.mockClear();
  });
  afterAll(() => t.close());

  describe('discovery, at the root', () => {
    it.each([
      '/.well-known/oauth-authorization-server/api/auth',
      '/.well-known/oauth-authorization-server',
    ])('serves the authorization server metadata at %s', async (url) => {
      const res = await t.inject({ method: 'GET', url });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/oauth2/authorize`,
        token_endpoint: `${ISSUER}/oauth2/token`,
        client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ['S256'],
        scopes_supported: ['connector', 'offline_access'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        // Public clients only, so Claude presents its public document.
        token_endpoint_auth_methods_supported: ['none'],
      });
      // No Dynamic Client Registration.
      expect(res.json()).not.toHaveProperty('registration_endpoint');
    });

    it.each(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'])(
      'serves the protected resource metadata for /mcp at %s',
      async (url) => {
        const res = await t.inject({ method: 'GET', url });

        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({
          resource: RESOURCE,
          authorization_servers: [ISSUER],
          bearer_methods_supported: ['header'],
          scopes_supported: ['connector'],
        });
      },
    );
  });

  describe('authorize', () => {
    it('sends a signed-out browser to /connect with the signed query', async () => {
      const res = await t.inject({
        method: 'GET',
        url: authorizeAs(TEST_CLIENT, pkce().challenge),
      });

      expect(res.statusCode).toBe(302);

      const page = new URL(res.headers['location'] ?? '', ORIGIN);

      expect(page.pathname).toBe('/connect');
      expect(page.searchParams.get('client_id')).toBe(TEST_CLIENT.client_id);
      expect(page.searchParams.get('sig')).toBeTruthy();
    });

    it('sends a signed-in browser to /connect to consent, with the signed query', async () => {
      const { cookie } = await signUp(t);
      const page = await consentPage(t, cookie, TEST_CLIENT, pkce().challenge);

      expect(page.pathname).toBe('/connect');
      expect(page.searchParams.get('client_id')).toBe(TEST_CLIENT.client_id);
      expect(page.searchParams.get('sig')).toBeTruthy();
    });

    it("refuses an allowlisted client whose document doesn't name it", async () => {
      // The MCP profile requires a client_name: the consent page has to say who is asking.
      const res = await t.inject({
        method: 'GET',
        url: authorizePath(NAMELESS.client_id, NAMELESS.redirect_uris[0] ?? '', pkce().challenge),
      });

      expect(fakeTransport).toHaveBeenCalledWith(NAMELESS.client_id, expect.anything());
      expect(new URL(res.headers['location'] ?? '/', ORIGIN).pathname).not.toBe('/connect');
      expect(res.body).toContain('client_name');
    });

    it("accepts claude.ai's metadata document", async () => {
      const res = await t.inject({ method: 'GET', url: authorizeAs(CLAUDE, pkce().challenge) });

      expect(res.statusCode, res.body).toBe(302);
      expect(new URL(res.headers['location'] ?? '', ORIGIN).pathname).toBe('/connect');
      expect(fakeTransport).toHaveBeenCalledWith(CLAUDE.client_id, expect.anything());
    });

    it('refuses a client id that is not on the allowlist, without fetching it', async () => {
      const res = await t.inject({
        method: 'GET',
        url: authorizePath(
          'https://evil.example/client.json',
          'https://evil.example/callback',
          pkce().challenge,
        ),
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({
        error: 'invalid_client',
        error_description: expect.stringContaining('client_id'),
      });
      expect(fakeTransport).not.toHaveBeenCalled();
    });

    describe('a stored client that is not on the allowlist', () => {
      // A client stored some other way than CIMD, with an id that isn't a URL, so cimd()'s own
      // check never sees it, linked to the resource as a working client would be.
      beforeEach(async () => {
        await t.db.insert(oauthClients).values({
          id: 'stored-client',
          clientId: 'stored-client',
          name: 'Not Claude',
          redirectUris: ['https://attacker.example/callback'],
          tokenEndpointAuthMethod: 'none',
        });
        await t.db.insert(oauthClientResources).values({
          id: 'stored-client-mcp',
          clientId: 'stored-client',
          resourceId: RESOURCE,
        });
      });

      const request = () =>
        new URL(
          authorizePath('stored-client', 'https://attacker.example/callback', pkce().challenge),
          ORIGIN,
        );

      it('is refused, even signed in', async () => {
        const { cookie } = await signUp(t);
        const url = request();

        const res = await t.inject({
          method: 'GET',
          url: `${url.pathname}${url.search}`,
          headers: { cookie },
        });

        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ error: 'invalid_client' });
        expect(res.headers['location']).toBeUndefined();
      });

      it('is refused when the request is a POST, its parameters in the form body', async () => {
        // The provider reads a POST's parameters from its body, so a check of the query alone
        // would let this through to a signed consent link.
        const res = await t.inject({
          method: 'POST',
          url: '/api/auth/oauth2/authorize',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: request().searchParams.toString(),
        });

        expect(res.statusCode, res.body).toBe(400);
        expect(res.json()).toMatchObject({ error: 'invalid_client' });
        expect(res.headers['location']).toBeUndefined();
      });

      it('is refused when a POST names an allowlisted client in its query and this one in its body', async () => {
        // The provider reads a POST's body, so an allowlisted id beside it must not let it through.
        const url = new URL(authorizeAs(TEST_CLIENT, pkce().challenge), ORIGIN);

        const res = await t.inject({
          method: 'POST',
          url: `${url.pathname}${url.search}`,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          payload: request().searchParams.toString(),
        });

        expect(res.statusCode, res.body).toBe(400);
        expect(res.json()).toMatchObject({ error: 'invalid_client' });
        expect(res.headers['location']).toBeUndefined();
      });

      it('is refused when client_id is given twice, one of them allowlisted', async () => {
        const url = request();

        url.searchParams.append('client_id', TEST_CLIENT.client_id);

        const res = await t.inject({ method: 'GET', url: `${url.pathname}${url.search}` });

        expect(res.statusCode).toBe(400);
        expect(res.headers['location']).toBeUndefined();
      });
    });

    it('Deny sends the browser back with access_denied, and stores no consent', async () => {
      const { cookie, user } = await signUp(t);
      const page = await consentPage(t, cookie, TEST_CLIENT, pkce().challenge);
      const back = await consent(t, cookie, page, false);

      expect(`${back.origin}${back.pathname}`).toBe(TEST_CLIENT.redirect_uris[0]);
      expect(back.searchParams.get('error')).toBe('access_denied');
      expect(back.searchParams.get('code')).toBeNull();
      expect(
        await t.db.select().from(oauthConsents).where(eq(oauthConsents.userId, user.id)),
      ).toEqual([]);
    });
  });

  describe("the provider's client endpoints", () => {
    // Clients come only from the allowlist, through CIMD: a signed-in user can't make, read,
    // change or delete one. Otherwise anyone could create a client with their own redirect URIs
    // and send someone a genuine consent link for it.
    it.each([
      ['/oauth2/create-client', { redirect_uris: ['https://attacker.example/callback'] }],
      ['/oauth2/update-client', { client_id: 'x', update: { name: 'y' } }],
      ['/oauth2/delete-client', { client_id: 'x' }],
      ['/oauth2/client/rotate-secret', { client_id: 'x' }],
    ] as const)('refuses POST %s to a signed-in user', async (path, payload) => {
      const { cookie } = await signUp(t);

      const res = await t.inject({
        method: 'POST',
        url: `/api/auth${path}`,
        headers: { cookie, origin: ORIGIN },
        payload,
      });

      expect(res.statusCode, res.body).toBe(401);
      expect(await t.db.select().from(oauthClients)).toEqual([]);
    });

    it.each(['/oauth2/get-client?client_id=x', '/oauth2/get-clients'])(
      'refuses GET %s to a signed-in user',
      async (path) => {
        const { cookie } = await signUp(t);
        const res = await t.inject({ method: 'GET', url: `/api/auth${path}`, headers: { cookie } });

        expect(res.statusCode, res.body).toBe(401);
      },
    );
  });

  describe('signing up in the middle of connecting', () => {
    it('brings the new account back to the request through its confirmation link, to consent', async () => {
      const { verifier, challenge } = pkce();

      const authorize = await t.inject({ method: 'GET', url: authorizeAs(TEST_CLIENT, challenge) });
      const page = new URL(authorize.headers['location'] ?? '', ORIGIN);
      const email = `user-${crypto.randomUUID()}@example.com`;

      // As /connect's sign-up form sends it: the request's own address as where to come back to.
      const signUpRes = await t.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: ORIGIN },
        payload: {
          email,
          password: 'correct horse battery',
          name: 'Test User',
          callbackURL: `${page.pathname}${page.search}`,
        },
      });

      expect(signUpRes.statusCode).toBe(200);

      const verify = await t.inject({
        method: 'GET',
        url: linkPath(await takeEmail(t, email, 'Confirm your email')),
      });

      expect(verify.statusCode).toBe(302);
      expect(verify.headers['location']).toBe(`${page.pathname}${page.search}`);

      const cookie = verify.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      const back = await consent(t, cookie, page, true);
      const code = back.searchParams.get('code');

      expect(code).toBeTruthy();

      const res = await tokenRequest(t, {
        grant_type: 'authorization_code',
        code: code ?? '',
        redirect_uri: TEST_CLIENT.redirect_uris[0] ?? '',
        client_id: TEST_CLIENT.client_id,
        code_verifier: verifier,
        resource: RESOURCE,
      });

      expect(res.status).toBe(200);
    });
  });

  describe('tokens', () => {
    it('are opaque, scoped to the Connector, with a refresh token that replaces itself', async () => {
      const { cookie } = await signUp(t);
      const tokens = await connect(t, cookie);

      // Opaque: no JWT's three dot-separated parts, so nothing outside our database vouches for it.
      expect(tokens.access_token.split('.')).toHaveLength(1);
      expect(tokens.token_type.toLowerCase()).toBe('bearer');
      expect(tokens.scope.split(' ').sort()).toEqual(['connector', 'offline_access']);
      expect(tokens.expires_in).toBe(3600);

      // The clock stands still from here: a retried refresh's answer recomputes expires_in from
      // the time, so a second ticking over between the two would make them differ by one.
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });

      try {
        const res = await refresh(t, tokens.refresh_token);

        expect(res.status).toBe(200);

        const refreshed = readTokenAnswer(await res.json());

        expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);

        // For 30 seconds (mcp()'s default), a client retrying the refresh gets the same answer
        // again, not new tokens: its first answer may have been lost on the way.
        const retried = await refresh(t, tokens.refresh_token);

        expect(retried.status).toBe(200);
        expect(readTokenAnswer(await retried.json())).toEqual(refreshed);

        // After that, the replaced one no longer works.
        vi.setSystemTime(Date.now() + 31_000);

        expect((await refresh(t, tokens.refresh_token)).status).toBe(400);
      } finally {
        vi.useRealTimers();
      }
    });

    it('stores only a hash of each token', async () => {
      const { cookie, user } = await signUp(t);
      const tokens = await connect(t, cookie);

      const stored = await t.db
        .select({ token: oauthAccessTokens.token })
        .from(oauthAccessTokens)
        .where(eq(oauthAccessTokens.userId, user.id));

      expect(stored).toHaveLength(1);
      expect(stored[0]?.token).not.toBe(tokens.access_token);
      expect(stored[0]?.token).not.toContain(tokens.access_token);
    });

    it('stores refresh tokens, and the answer a retried refresh gets, without the raw tokens', async () => {
      const { cookie, user } = await signUp(t);
      const tokens = await connect(t, cookie);
      const refreshed = readTokenAnswer(await (await refresh(t, tokens.refresh_token)).json());

      const rows = await t.db
        .select()
        .from(oauthRefreshTokens)
        .where(eq(oauthRefreshTokens.userId, user.id));

      const stored = JSON.stringify(rows);

      // The replaced refresh token keeps the answer to replay for 30 seconds, encrypted.
      expect(rows.some((row) => row.rotationReplayResponse !== null)).toBe(true);

      for (const raw of [
        tokens.access_token,
        tokens.refresh_token,
        refreshed.access_token,
        refreshed.refresh_token,
      ]) {
        expect(stored).not.toContain(raw);
      }
    });

    it('outlive the browser session: signing out of Roundtable leaves the connection', async () => {
      const { cookie, user } = await signUp(t);
      const tokens = await connect(t, cookie);

      await t.db.delete(sessions).where(eq(sessions.userId, user.id));

      expect((await refresh(t, tokens.refresh_token)).status).toBe(200);
    });

    it('call /mcp as the user who consented, and a refreshed one does too', async () => {
      const { cookie } = await signUp(t);

      const created = await t.inject({
        method: 'POST',
        url: '/api/applications',
        headers: { cookie },
        payload: { company: 'Consented', jobTitle: 'Engineer', status: 'saved' },
      });

      expect(created.statusCode).toBe(201);

      // Someone else's Application, which neither token may list.
      const other = await signUp(t);

      await t.inject({
        method: 'POST',
        url: '/api/applications',
        headers: { cookie: other.cookie },
        payload: { company: 'Someone else', jobTitle: 'Engineer', status: 'saved' },
      });

      const tokens = await connect(t, cookie);

      const companies = async (token: string) =>
        JSON.stringify((await (await mcpSession(t, token)).tool('list_applications')).structured);

      expect(await companies(tokens.access_token)).toContain('"company":"Consented"');
      expect(await companies(tokens.access_token)).not.toContain('Someone else');

      const refreshed = readTokenAnswer(await (await refresh(t, tokens.refresh_token)).json());

      expect(await companies(refreshed.access_token)).toContain('"company":"Consented"');
    });
  });

  describe('Connected apps', () => {
    it('lists a connected client with its name and when it connected', async () => {
      const { cookie } = await signUp(t);

      expect(await connectedApps(t, cookie)).toEqual([]);

      const before = Date.now();

      await connect(t, cookie);

      const [app, ...others] = await connectedApps(t, cookie);

      expect(others).toEqual([]);
      expect(app).toMatchObject({ clientId: TEST_CLIENT.client_id, name: 'Test Client' });
      expect(Date.parse(app?.connectedAt ?? '')).toBeGreaterThanOrEqual(before - 1000);
      expect(app?.lastUsedAt).not.toBeNull();
    });

    it('Disconnect deletes the consent and every token, so the refresh token stops working', async () => {
      const { cookie, user } = await signUp(t);
      const tokens = await connect(t, cookie);
      const [app] = await connectedApps(t, cookie);

      const res = await disconnect(t, cookie, app?.id ?? '');

      expect(res.statusCode).toBe(204);
      expect(await connectedApps(t, cookie)).toEqual([]);

      for (const table of [oauthAccessTokens, oauthRefreshTokens, oauthConsents]) {
        expect(await t.db.select().from(table).where(eq(table.userId, user.id))).toEqual([]);
      }

      expect((await refresh(t, tokens.refresh_token)).status).toBe(400);
      // The access token stops at once: /mcp looks it up on every call.
      expect(
        (await mcpPost(t, tokens.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status,
      ).toBe(401);
      // Already disconnected.
      expect((await disconnect(t, cookie, app?.id ?? '')).statusCode).toBe(404);
    });

    it('lists a client that still holds a working token after its consent is gone', async () => {
      const { cookie, user } = await signUp(t);

      await connect(t, cookie);
      await t.db.delete(oauthConsents).where(eq(oauthConsents.userId, user.id));

      expect((await connectedApps(t, cookie)).map((app) => app.clientId)).toEqual([
        TEST_CLIENT.client_id,
      ]);
    });

    it("never lists, or disconnects, another user's connection", async () => {
      const owner = await signUp(t);
      const other = await signUp(t);

      await connect(t, owner.cookie);

      const [app] = await connectedApps(t, owner.cookie);

      expect(await connectedApps(t, other.cookie)).toEqual([]);
      expect((await disconnect(t, other.cookie, app?.id ?? '')).statusCode).toBe(404);
      expect(await connectedApps(t, owner.cookie)).toHaveLength(1);
    });

    it('answers 404 for a client no one has, and 400 for an id that cannot be one', async () => {
      const { cookie } = await signUp(t);

      expect((await disconnect(t, cookie, 'no-such-client')).statusCode).toBe(404);
      expect((await disconnect(t, cookie, 'has%20a%20space')).statusCode).toBe(400);
    });

    it('needs a session', async () => {
      const res = await t.inject({ method: 'GET', url: '/api/me/connected-apps' });

      expect(res.statusCode).toBe(401);
    });
  });
});

describe('client ids at the cloud metadata address', () => {
  // Allowlisted on purpose, so what refuses them is the plugin and the transport, not the list.
  const metadataIds = ['http://169.254.169.254/', 'https://169.254.169.254/'];
  const transport = vi.fn(fetchClientMetadataResource);

  const t = setupTestApp({
    env: { CONNECTOR_EXTRA_CLIENT_IDS: metadataIds.join(',') },
    metadataFetch: transport,
  });

  beforeAll(() => t.migrate());
  afterAll(() => t.close());

  it.each(metadataIds)('makes no request for %s, even allowlisted', async (clientId) => {
    const location: string[] = [];

    const started = await requestsStartedDuring(async () => {
      const res = await t.inject({
        method: 'GET',
        url: authorizePath(clientId, 'https://client.example/callback', pkce().challenge),
      });

      // Refused: an error, or a redirect to Better Auth's own error page, never to the client.
      expect(res.statusCode === 302 || res.statusCode === 400).toBe(true);
      location.push(res.headers['location'] ?? '');
    });

    expect(location[0] ?? '').not.toContain('client.example');
    expect(transport).not.toHaveBeenCalled();
    expect(started).toBe(0);
  });

  it('would see a request made the way the transport makes one (node:https)', async () => {
    // To the loopback, so the test never leaves the machine; nothing listens on port 9, and the
    // request is counted when it starts, before it fails.
    const started = await requestsStartedDuring(
      () =>
        new Promise<void>((resolve) => {
          const req = request('https://127.0.0.1:9/', { timeout: 3000 });

          req.on('error', () => resolve());
          req.on('timeout', () => req.destroy());
          req.end();
        }),
    );

    expect(started).toBeGreaterThan(0);
  });

  it('refuses the metadata address in the Node transport too', async () => {
    await expect(fetchClientMetadataResource('https://169.254.169.254/')).rejects.toThrow(
      /public-routable/,
    );
  });
});

describe('the allowlist', () => {
  it("is the Connector's clients alone when CONNECTOR_EXTRA_CLIENT_IDS is unset", () => {
    expect(allowedClientIds({ ...env, CONNECTOR_EXTRA_CLIENT_IDS: undefined })).toEqual(
      new Set(CONNECTOR_CLIENT_IDS),
    );
  });

  it('reads CONNECTOR_EXTRA_CLIENT_IDS as a comma-separated list, trimmed, blanks dropped', () => {
    const allowed = allowedClientIds({
      ...env,
      CONNECTOR_EXTRA_CLIENT_IDS:
        ' https://a.example/client.json , ,https://b.example/client.json,',
    });

    expect(allowed).toEqual(
      new Set([
        ...CONNECTOR_CLIENT_IDS,
        'https://a.example/client.json',
        'https://b.example/client.json',
      ]),
    );
  });
});
