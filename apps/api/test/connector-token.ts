import { createHash } from 'node:crypto';
import type pg from 'pg';

/**
 * The Connector's client the tokens below are issued to: a stand-in for claude.ai's. Its row's id
 * is a plain one, as the OAuth server's are, so Disconnect's `/api/me/connected-apps/:id` takes it.
 */
const CONNECTOR_TEST_CLIENT = {
  id: 'connector-test-client',
  clientId: 'https://connector-test.example/client-metadata',
};

export interface ConnectorTokenOptions {
  /** Default: an hour from now. */
  readonly expiresAt?: Date;
  readonly revoked?: boolean;
  /** Default: `connector` and `offline_access`, as the OAuth server grants. */
  readonly scopes?: readonly string[];
}

/**
 * A Connector access token for user `userId` on `resource` (the app's `<origin>/mcp`), inserted
 * into `pool`'s database the way the OAuth server stores one (its SHA-256, base64url), so a test
 * can call /mcp without the authorize, consent and token round trip, which identity's
 * oauth-server.test.ts covers. Written with SQL: identity's tables are its own. Used by the API's
 * tests (`#test/helpers`) and by the browser tests' token listener (`browser-server.ts`), so
 * Better Auth's storage format stays here.
 */
export async function connectorToken(
  pool: Pick<pg.Pool, 'query'>,
  userId: string,
  resource: string,
  options: ConnectorTokenOptions = {},
): Promise<string> {
  const token = crypto.randomUUID().replaceAll('-', '');
  const hashed = createHash('sha256').update(token).digest('base64url');

  await pool.query(
    `insert into oauth_clients (id, client_id, redirect_uris, created_at, updated_at)
     values ($1, $2, array['https://connector-test.example/callback'], now(), now())
     on conflict (client_id) do nothing`,
    [CONNECTOR_TEST_CLIENT.id, CONNECTOR_TEST_CLIENT.clientId],
  );

  await pool.query(
    `insert into oauth_access_tokens
       (id, token, client_id, user_id, resources, scopes, expires_at, created_at, revoked)
     values ($1, $2, $3, $4, $5, $6, $7, now(), $8)`,
    [
      crypto.randomUUID(),
      hashed,
      CONNECTOR_TEST_CLIENT.clientId,
      userId,
      [resource],
      options.scopes ?? ['connector', 'offline_access'],
      options.expiresAt ?? new Date(Date.now() + 3_600_000),
      options.revoked ? new Date() : null,
    ],
  );

  return token;
}
