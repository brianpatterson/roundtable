import { Schema } from 'effect';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { oauthAccessTokens, oauthClients, oauthConsents, oauthRefreshTokens } from './schema.js';
import { env, setupTestApp, signUp } from '#test/helpers';

// Which clients Connected apps lists, and since when (ADR-0097), from rows written straight into
// the OAuth server's tables, so each case holds exactly the consent and tokens it needs, with the
// times it needs. oauth-server.test.ts covers the same list through the real OAuth flow.

const DAY = 86_400_000;
const CLIENT_ID = 'https://client.example/oauth/metadata.json';
const ORIGIN = new URL(env.BETTER_AUTH_URL).origin;

const ConnectedAppAnswer = Schema.Struct({
  clientId: Schema.String,
  connectedAt: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
});

const readConnectedApps = Schema.decodeUnknownSync(Schema.Array(ConnectedAppAnswer));

describe('Connected apps', () => {
  const t = setupTestApp();

  let cookie = '';
  let userId = '';

  beforeAll(() => t.migrate());
  beforeEach(async () => {
    await t.reset();
    ({
      cookie,
      user: { id: userId },
    } = await signUp(t));
    await t.db.insert(oauthClients).values({
      id: 'test-client',
      clientId: CLIENT_ID,
      name: 'Test Client',
      redirectUris: ['https://client.example/callback'],
    });
  });
  afterEach(() => vi.useRealTimers());
  afterAll(() => t.close());

  const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

  const consent = (createdAt: Date | null, clientId = CLIENT_ID) =>
    t.db.insert(oauthConsents).values({
      id: crypto.randomUUID(),
      clientId,
      userId,
      scopes: ['connector'],
      createdAt,
    });

  /** A refresh token that still works. */
  const refreshToken = (createdAt: Date) =>
    t.db.insert(oauthRefreshTokens).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      clientId: CLIENT_ID,
      userId,
      scopes: ['connector'],
      createdAt,
      expiresAt: new Date(Date.now() + 30 * DAY),
    });

  const accessToken = (createdAt: Date, expiresAt: Date) =>
    t.db.insert(oauthAccessTokens).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      clientId: CLIENT_ID,
      userId,
      scopes: ['connector'],
      createdAt,
      expiresAt,
    });

  async function connectedApps() {
    const res = await t.inject({
      method: 'GET',
      url: '/api/me/connected-apps',
      headers: { cookie },
    });

    expect(res.statusCode, res.body).toBe(200);

    return readConnectedApps(res.json());
  }

  /** The one app listed, with its times as ISO strings. */
  async function theApp() {
    const apps = await connectedApps();

    expect(apps.map((app) => app.clientId)).toEqual([CLIENT_ID]);

    const [app] = apps;

    return {
      connectedAt: new Date(app?.connectedAt ?? '').toISOString(),
      lastUsedAt: app?.lastUsedAt == null ? null : new Date(app.lastUsedAt).toISOString(),
    };
  }

  it('lists a client that holds only a consent, connected when the consent was given', async () => {
    const given = daysAgo(10);

    await consent(given);

    expect(await theApp()).toEqual({ connectedAt: given.toISOString(), lastUsedAt: null });
  });

  it('lists a client that holds only a working refresh token, connected when it was issued', async () => {
    const issued = daysAgo(10);

    await refreshToken(issued);

    expect(await theApp()).toEqual({ connectedAt: issued.toISOString(), lastUsedAt: null });
  });

  it('lists a client that holds only a live access token, connected and last used when it was issued', async () => {
    const issued = daysAgo(1);

    await accessToken(issued, new Date(Date.now() + DAY));

    expect(await theApp()).toEqual({
      connectedAt: issued.toISOString(),
      lastUsedAt: issued.toISOString(),
    });
  });

  it('does not list a client whose only token has expired', async () => {
    await accessToken(daysAgo(2), daysAgo(1));

    expect(await connectedApps()).toEqual([]);
  });

  it('does not list a client whose only token expires at this very moment', async () => {
    const now = new Date();

    vi.useFakeTimers({ toFake: ['Date'], now });
    await accessToken(daysAgo(1), now);

    expect(await connectedApps()).toEqual([]);
  });

  it('dates the connection from the earliest of its consent and tokens, the refresh token first', async () => {
    const earliest = daysAgo(10);

    await consent(daysAgo(5));
    await refreshToken(earliest);
    await accessToken(daysAgo(2), new Date(Date.now() + DAY));

    expect((await theApp()).connectedAt).toBe(earliest.toISOString());
  });

  it('dates the connection from the earliest of its consent and tokens, the consent first', async () => {
    const earliest = daysAgo(10);

    await consent(earliest);
    await refreshToken(daysAgo(5));
    await accessToken(daysAgo(2), new Date(Date.now() + DAY));

    expect((await theApp()).connectedAt).toBe(earliest.toISOString());
  });

  it('lists the most recently connected client first, whatever order the clients were registered in', async () => {
    const other = (name: string) => `https://${name}.example/oauth/metadata.json`;

    await t.db.insert(oauthClients).values(
      ['second', 'third'].map((name) => ({
        id: `${name}-client`,
        clientId: other(name),
        name,
        redirectUris: [`https://${name}.example/callback`],
      })),
    );
    await consent(daysAgo(5));
    await consent(daysAgo(10), other('second'));
    await consent(daysAgo(1), other('third'));

    expect((await connectedApps()).map((app) => app.clientId)).toEqual([
      other('third'),
      CLIENT_ID,
      other('second'),
    ]);
  });

  it('lists a consent with no date of its own as connected now', async () => {
    const now = new Date();

    vi.useFakeTimers({ toFake: ['Date'], now });
    await consent(null);

    expect((await theApp()).connectedAt).toBe(now.toISOString());
  });

  describe('Disconnect', () => {
    const disconnect = () =>
      t.inject({
        method: 'DELETE',
        url: '/api/me/connected-apps/test-client',
        headers: { cookie, origin: ORIGIN },
      });

    it('disconnects a client that holds a consent and an access token but no refresh token', async () => {
      await consent(daysAgo(5));
      await accessToken(daysAgo(1), new Date(Date.now() + DAY));

      const res = await disconnect();

      expect(res.statusCode, res.body).toBe(204);
      expect(await connectedApps()).toEqual([]);
    });

    it('disconnects a client that holds an access token and a refresh token but no consent', async () => {
      await refreshToken(daysAgo(5));
      await accessToken(daysAgo(1), new Date(Date.now() + DAY));

      const res = await disconnect();

      expect(res.statusCode, res.body).toBe(204);
      expect(await connectedApps()).toEqual([]);
    });
  });
});
