import { and, eq, gt, inArray, isNull, max, min } from 'drizzle-orm';
import { Effect } from 'effect';
import { ConnectedAppNotFound, type ConnectedApp } from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { oauthAccessTokens, oauthClients, oauthConsents, oauthRefreshTokens } from './schema.js';

// Connected apps (ADR-0097): the clients a user has connected as the Connector, and Disconnect.
// A client counts as connected while it holds the user's consent or a token that still works, so
// nothing that can act for the user is ever missing from the list.

/** The user's connected apps, most recently connected first. */
export const listConnectedApps = Effect.fn('ConnectedApps.list')(function* (userId: string) {
  const db = yield* Database;
  const now = new Date();

  const consents = yield* db
    .select({ clientId: oauthConsents.clientId, at: min(oauthConsents.createdAt) })
    .from(oauthConsents)
    .where(eq(oauthConsents.userId, userId))
    .groupBy(oauthConsents.clientId)
    .pipe(Effect.orDie);

  // A refresh token that still works, kept for a client whose consent is gone.
  const refreshes = yield* db
    .select({ clientId: oauthRefreshTokens.clientId, at: min(oauthRefreshTokens.createdAt) })
    .from(oauthRefreshTokens)
    .where(
      and(
        eq(oauthRefreshTokens.userId, userId),
        isNull(oauthRefreshTokens.revoked),
        gt(oauthRefreshTokens.expiresAt, now),
      ),
    )
    .groupBy(oauthRefreshTokens.clientId)
    .pipe(Effect.orDie);

  // Every access token issued, live or not: the latest says when the client last got one.
  const accesses = yield* db
    .select({
      clientId: oauthAccessTokens.clientId,
      first: min(oauthAccessTokens.createdAt),
      last: max(oauthAccessTokens.createdAt),
      live: max(oauthAccessTokens.expiresAt),
    })
    .from(oauthAccessTokens)
    .where(and(eq(oauthAccessTokens.userId, userId), isNull(oauthAccessTokens.revoked)))
    .groupBy(oauthAccessTokens.clientId)
    .pipe(Effect.orDie);

  const connectedAt = new Map<string, Date>();

  const connectedSince = (clientId: string, at: Date | null) => {
    const known = connectedAt.get(clientId);

    if (at && (!known || at < known)) connectedAt.set(clientId, at);
    else if (!known) connectedAt.set(clientId, now);
  };

  for (const { clientId, at } of consents) connectedSince(clientId, at);

  for (const { clientId, at } of refreshes) connectedSince(clientId, at);

  for (const { clientId, first, live } of accesses) {
    if (live && live > now) connectedSince(clientId, first);
  }

  if (connectedAt.size === 0) return [];

  const lastUsedAt = new Map(accesses.map(({ clientId, last }) => [clientId, last]));

  const clients = yield* db
    .select({ id: oauthClients.id, clientId: oauthClients.clientId, name: oauthClients.name })
    .from(oauthClients)
    .where(inArray(oauthClients.clientId, [...connectedAt.keys()]))
    .pipe(Effect.orDie);

  return clients
    .map((client): ConnectedApp => ({
      ...client,
      connectedAt: connectedAt.get(client.clientId) ?? now,
      lastUsedAt: lastUsedAt.get(client.clientId) ?? null,
    }))
    .sort((a, b) => b.connectedAt.getTime() - a.connectedAt.getTime());
});

/**
 * Disconnects the client with id `id` from the user: deletes their consent and every token it
 * holds for them, in one transaction, so it can do nothing more until they connect it again.
 * Fails with ConnectedAppNotFound if it held nothing of theirs, someone else's client included.
 */
export const disconnectApp = Effect.fn('ConnectedApps.disconnect')(function* (
  userId: string,
  id: string,
) {
  const db = yield* Database;

  const deleted = yield* db
    .transaction((tx) =>
      Effect.gen(function* () {
        const [client] = yield* tx
          .select({ clientId: oauthClients.clientId })
          .from(oauthClients)
          .where(eq(oauthClients.id, id));

        if (!client) return 0;

        // Access tokens first: each may point at the refresh token it was issued with.
        const accesses = yield* tx
          .delete(oauthAccessTokens)
          .where(
            and(
              eq(oauthAccessTokens.userId, userId),
              eq(oauthAccessTokens.clientId, client.clientId),
            ),
          )
          .returning({ id: oauthAccessTokens.id });

        const refreshes = yield* tx
          .delete(oauthRefreshTokens)
          .where(
            and(
              eq(oauthRefreshTokens.userId, userId),
              eq(oauthRefreshTokens.clientId, client.clientId),
            ),
          )
          .returning({ id: oauthRefreshTokens.id });

        const consents = yield* tx
          .delete(oauthConsents)
          .where(and(eq(oauthConsents.userId, userId), eq(oauthConsents.clientId, client.clientId)))
          .returning({ id: oauthConsents.id });

        return accesses.length + refreshes.length + consents.length;
      }),
    )
    .pipe(Effect.orDie);

  if (deleted === 0) return yield* new ConnectedAppNotFound();
});
