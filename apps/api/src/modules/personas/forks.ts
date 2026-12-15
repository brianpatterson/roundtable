// A Fork's lifecycle inside a transaction (ADR-0092, ADR-0124): `documents.ts`, which owns Forks,
// and `suggestions.ts`, whose Suggestions hang off them, both find, lock and end a Fork through
// this module, so whose a Fork is, the order its rows are locked in and what ending it expires are
// decided in one place. Internal to personas: not exported from index.ts.
//
// Lock order, in every transaction that writes a Fork's Suggestions or ends a Fork: the Fork's
// row, then `suggestions`, then `suggestion_records`; several Forks in `DOCUMENT_KINDS` order. Only
// this module selects `document_forks` `for update` or expires Suggestions.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  DOCUMENT_KINDS,
  ForkNotFound,
  ForkSent,
  type DocumentKind,
  type Fork,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import type { Reader, Transaction } from './library.js';
import { Personas } from './personas.js';
import { documentForks, personas, suggestionRecords, suggestions } from './schema.js';

/** A Fork's columns, as the contract's `Fork` names them. */
export const forkColumns = {
  id: documentForks.id,
  applicationId: documentForks.applicationId,
  kind: documentForks.kind,
  versionId: documentForks.versionId,
  text: documentForks.text,
  revision: documentForks.revision,
  sentAt: documentForks.sentAt,
  updatedAt: documentForks.updatedAt,
};

/** Application `applicationId`'s Fork of `kind`, strays included. */
const forkOf = (applicationId: string, kind: DocumentKind) =>
  and(eq(documentForks.applicationId, applicationId), eq(documentForks.kind, kind));

/**
 * Every Fork of the user's filed under `applicationId`, strays included: whose a Fork is, by its
 * Persona. `reader` builds the subquery of the user's Personas.
 */
export const applicationsForks = (reader: Reader, userId: string, applicationId: string) =>
  and(
    eq(documentForks.applicationId, applicationId),
    inArray(
      documentForks.personaId,
      reader.select({ id: personas.id }).from(personas).where(eq(personas.userId, userId)),
    ),
  );

/**
 * Application `applicationId`'s Fork of `kind` of Persona `personaId`, its Application's: a stray,
 * of another Persona, isn't it (ADR-0092).
 */
export const namedFork = (personaId: string, applicationId: string, kind: DocumentKind) =>
  and(forkOf(applicationId, kind), eq(documentForks.personaId, personaId));

/**
 * A Fork's `updatedAt` as it is: it's when its text was last saved, so marking it sent or unsent
 * doesn't move it.
 */
export const keepUpdatedAt = sql`${documentForks.updatedAt}`;

/** A Fork as locking it answers it: with its Persona, which a stray's isn't its Application's. */
export interface LockedFork {
  readonly personaId: string;
  readonly fork: Fork;
}

/**
 * How `end` ends Forks: `'delete'` deletes them; `{ sentWith }` marks those of Persona `sentWith`
 * sent (`sentAt`, kept if it's marked already) and leaves strays as they are.
 */
export type Ending = 'delete' | { readonly sentWith: string };

/**
 * Deletes every Suggestion of the Forks `forkIds` and closes exactly their records as `expired`, in
 * `tx`, which holds the Forks' rows.
 */
const expireSuggestions = (tx: Transaction, forkIds: readonly string[]) =>
  Effect.gen(function* () {
    if (forkIds.length === 0) return;

    const deleted = yield* tx
      .delete(suggestions)
      .where(inArray(suggestions.forkId, [...forkIds]))
      .returning({ id: suggestions.id });

    if (deleted.length === 0) return;

    yield* tx
      .update(suggestionRecords)
      .set({ outcome: 'expired', decidedAt: sql`now()` })
      .where(
        inArray(
          suggestionRecords.id,
          deleted.map(({ id }) => id),
        ),
      );
  }).pipe(Effect.orDie);

/**
 * A Fork's lifecycle, as personas' services drive it. Every entry point that locks a Fork for a
 * change checks its owner first; one that locks or ends several takes a transaction its caller
 * already holds, so it can come after the user's Versions lock (`lockVersions`). Database failures
 * are defects: a 500, reported.
 */
export class ForkLifecycle extends Context.Service<
  ForkLifecycle,
  {
    /**
     * Checks Persona `personaId` is the user's, as a Fork's owner: one that isn't has none, so
     * it's `ForkNotFound`. For reads and `putFork`'s single-statement save, which take no lock.
     */
    readonly owner: (userId: string, personaId: string) => Effect.Effect<void, ForkNotFound>;
    /**
     * Runs `body` on the Application's Fork of `kind` of the user's Persona `personaId`, in a
     * transaction that locks the Fork's row first (`for update`), held until `body` ends: the
     * owner is checked before (`owner`), then no such Fork (a stray isn't it) is `ForkNotFound`
     * and one marked sent `ForkSent`, and `body` doesn't run. `body`'s failure rolls back
     * everything it wrote.
     */
    readonly change: <A, E>(
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      body: (tx: Transaction, fork: Fork) => Effect.Effect<A, E>,
    ) => Effect.Effect<A, E | ForkNotFound | ForkSent>;
    /**
     * Locks every Fork of the user's filed under `applicationId`, strays included, of each of
     * `kinds` (all, by default), one kind at a time in `DOCUMENT_KINDS` order, in `tx`, and
     * answers them in that order. The Application is the caller's to check first.
     */
    readonly lockApplication: (
      tx: Transaction,
      userId: string,
      applicationId: string,
      kinds?: readonly DocumentKind[],
    ) => Effect.Effect<readonly LockedFork[]>;
    /**
     * Ends `forks`, locked in `tx` (`change` or `lockApplication`): deletes their Suggestions and
     * closes exactly those records `expired` (ADR-0124), then ends the Forks as `ending` says.
     * Answers the Forks it marked sent, as they are now; none when deleting.
     */
    readonly end: (
      tx: Transaction,
      forks: readonly LockedFork[],
      ending: Ending,
    ) => Effect.Effect<readonly LockedFork[]>;
  }
>()('roundtable/ForkLifecycle') {
  static readonly layer = Layer.effect(
    ForkLifecycle,
    Effect.gen(function* () {
      const db = yield* Database;
      const owned = yield* Personas;

      const owner = (userId: string, personaId: string) =>
        owned.findOwned(userId, personaId).pipe(
          Effect.asVoid,
          Effect.catchTag('PersonaNotFound', () => Effect.fail(new ForkNotFound())),
        );

      const lockedColumns = { personaId: documentForks.personaId, fork: forkColumns };

      return ForkLifecycle.of({
        owner,

        change: <A, E>(
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          body: (tx: Transaction, fork: Fork) => Effect.Effect<A, E>,
        ) =>
          Effect.gen(function* () {
            yield* owner(userId, personaId);

            return yield* db
              .transaction((tx) =>
                Effect.gen(function* () {
                  const [fork] = yield* tx
                    .select(forkColumns)
                    .from(documentForks)
                    .where(namedFork(personaId, applicationId, kind))
                    .for('update')
                    .pipe(Effect.orDie);

                  if (!fork) return yield* new ForkNotFound();

                  if (fork.sentAt) return yield* new ForkSent();

                  return yield* body(tx, fork);
                }),
              )
              .pipe(Effect.catchTag('SqlError', Effect.die));
          }).pipe(Effect.withSpan('ForkLifecycle.change')),

        lockApplication: (
          tx: Transaction,
          userId: string,
          applicationId: string,
          kinds: readonly DocumentKind[] = DOCUMENT_KINDS,
        ) =>
          Effect.forEach(
            DOCUMENT_KINDS.filter((kind) => kinds.includes(kind)),
            (kind) =>
              tx
                .select(lockedColumns)
                .from(documentForks)
                .where(
                  and(applicationsForks(tx, userId, applicationId), eq(documentForks.kind, kind)),
                )
                .for('update')
                .pipe(Effect.orDie),
          ).pipe(Effect.map((locked) => locked.flat())),

        end: (tx: Transaction, forks: readonly LockedFork[], ending: Ending) =>
          Effect.gen(function* () {
            const ids = forks.map(({ fork }) => fork.id);

            yield* expireSuggestions(tx, ids);

            if (ending === 'delete') {
              if (ids.length > 0) {
                yield* tx
                  .delete(documentForks)
                  .where(inArray(documentForks.id, ids))
                  .pipe(Effect.orDie);
              }

              return [];
            }

            const sending = forks.flatMap(({ personaId, fork }) =>
              personaId === ending.sentWith ? [fork.id] : [],
            );

            if (sending.length === 0) return [];

            const marked = yield* tx
              .update(documentForks)
              .set({
                sentAt: sql`coalesce(${documentForks.sentAt}, now())`,
                updatedAt: keepUpdatedAt,
              })
              .where(inArray(documentForks.id, sending))
              .returning(lockedColumns)
              .pipe(Effect.orDie);

            return marked;
          }),
      });
    }),
  );
}
