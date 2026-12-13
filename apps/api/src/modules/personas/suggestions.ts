// Suggestions (GLOSSARY.md, ADR-0124): edits the user's Claude proposes to an Application's Fork,
// each with a Suggestion record that keeps none of its text. Whose a Suggestion is is its Fork's,
// and so its Persona's user: every lookup goes through the Fork with the Application's Persona
// (`forks.ts`). Lock order, in every transaction that writes them: the Fork's row, then
// `suggestions`, then `suggestion_records`; several Forks in `DOCUMENT_KINDS` order.
import { and, asc, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { Context, Effect, ErrorReporter, Layer, Schema } from 'effect';
import {
  ForkNotFound,
  ForkSent,
  MAX_PENDING_SUGGESTIONS,
  fitsOnce,
  type DocumentKind,
  type NewSuggestion,
  type Suggestion,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { forkOwner, namedFork } from './forks.js';
import type { Transaction } from './library.js';
import { Personas } from './personas.js';
import { documentForks, suggestionRecords, suggestions } from './schema.js';

/**
 * The most decided Suggestion records one user keeps: making Suggestions deletes the oldest past
 * it (ADR-0124). Pending ones are bounded by `MAX_PENDING_SUGGESTIONS` on each Fork.
 */
export const MAX_SUGGESTION_RECORDS = 20_000;

/**
 * Pending plus new Suggestions would pass the Fork's kind's `MAX_PENDING_SUGGESTIONS` (`max`);
 * `pending` is how many it has already. Nothing is saved.
 */
export class TooManySuggestions extends Schema.TaggedError<
  TooManySuggestions,
  { readonly brand: unique symbol }
>()('TooManySuggestions', { max: Schema.Int, pending: Schema.Int }) {
  readonly [ErrorReporter.ignore] = true;
}

/** Item `index`'s passage doesn't occur exactly once in the Fork's text. Nothing is saved. */
export class SuggestionDoesNotFit extends Schema.TaggedError<
  SuggestionDoesNotFit,
  { readonly brand: unique symbol }
>()('SuggestionDoesNotFit', { index: Schema.Int }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * Item `index`'s `jobQuote` isn't in the Application's Job description verbatim, or it has none.
 * Nothing is saved.
 */
export class JobQuoteNotFound extends Schema.TaggedError<
  JobQuoteNotFound,
  { readonly brand: unique symbol }
>()('JobQuoteNotFound', { index: Schema.Int }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A Suggestion's columns, as the contract's `Suggestion` names them. */
export const suggestionColumns = {
  id: suggestions.id,
  passage: suggestions.passage,
  replacement: suggestions.replacement,
  reason: suggestions.reason,
  jobQuote: suggestions.jobQuote,
  newClaim: suggestions.newClaim,
  createdAt: suggestions.createdAt,
};

/** Suggestion order, everywhere: when it was made, then its place in that call, then its id. */
export const suggestionOrder = [
  asc(suggestions.createdAt),
  asc(suggestions.ordinal),
  asc(suggestions.id),
] as const;

/**
 * Deletes every Suggestion of the Fork `forkId` and closes exactly their records as `expired`, in
 * `tx`, which must hold the Fork's row (`select … for update`, or the update that marks it sent).
 * Every path that deletes Suggestions unanswered or deletes Forks calls this first (ADR-0124).
 */
export const expireSuggestions = (tx: Transaction, forkId: string) =>
  Effect.gen(function* () {
    const deleted = yield* tx
      .delete(suggestions)
      .where(eq(suggestions.forkId, forkId))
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
 * Deletes the user's oldest decided records past `MAX_SUGGESTION_RECORDS`, in `tx`, without the
 * Fork's lock: no decision or expiry touches a decided record again. The rows are selected
 * `for update skip locked`, so a second transaction doing the same for the user finds them locked
 * and deletes nothing. `for update` also locks the rows `offset` skips, so the delete runs only
 * when an unlocked count says there are rows past the cap.
 */
const trimRecords = (tx: Transaction, userId: string) =>
  Effect.gen(function* () {
    const decided = and(
      eq(suggestionRecords.userId, userId),
      isNotNull(suggestionRecords.decidedAt),
    );

    const [records] = yield* tx.select({ count: count() }).from(suggestionRecords).where(decided);

    // Stryker disable next-line OptionalChaining: count(*) without group by always returns one row
    if ((records?.count ?? 0) <= MAX_SUGGESTION_RECORDS) return;

    const pastTheCap = tx
      .select({ id: suggestionRecords.id })
      .from(suggestionRecords)
      .where(decided)
      .orderBy(desc(suggestionRecords.decidedAt), desc(suggestionRecords.id))
      .offset(MAX_SUGGESTION_RECORDS)
      .for('update', { skipLocked: true });

    yield* tx.delete(suggestionRecords).where(inArray(suggestionRecords.id, pastTheCap));
  }).pipe(Effect.orDie);

/**
 * Suggestions as personas keeps them. Database failures are defects: a 500, reported.
 */
export class Suggestions extends Context.Service<
  Suggestions,
  {
    /**
     * Saves `items` as pending Suggestions on the Application `applicationId`'s Fork of `kind`, of
     * the user's Persona `personaId` (the Application's), each with its pending record, in one
     * transaction, and answers them in Suggestion order. `jobDescription` is the Application's, or
     * null for none.
     *
     * The caller decodes `items` with the contract's `NewSuggestion` (the Connector, as the
     * HttpApi does for routes), and checks the Application is the user's and saved: personas can't
     * see its status.
     *
     * Errors, the first that applies: `ForkNotFound` (no Fork of that kind, a stray only, or a
     * Persona that isn't the user's), `ForkSent`, `TooManySuggestions` (`pending` counting those
     * already pending), then each item in index order, `SuggestionDoesNotFit` (its passage
     * doesn't occur exactly once in the Fork's text as it is) before `JobQuoteNotFound` (its quote
     * isn't in `jobDescription`). Any of them saves nothing. Saving also deletes the user's oldest
     * decided records past `MAX_SUGGESTION_RECORDS`.
     */
    readonly create: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      jobDescription: string | null,
      items: ReadonlyArray<NewSuggestion>,
    ) => Effect.Effect<
      readonly Suggestion[],
      ForkNotFound | ForkSent | TooManySuggestions | SuggestionDoesNotFit | JobQuoteNotFound
    >;
  }
>()('roundtable/Suggestions') {
  static readonly layer = Layer.effect(
    Suggestions,
    Effect.gen(function* () {
      const db = yield* Database;
      const owned = yield* Personas;

      return Suggestions.of({
        create: Effect.fn('Suggestions.create')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          jobDescription: string | null,
          items: ReadonlyArray<NewSuggestion>,
        ) {
          yield* forkOwner(owned, userId, personaId);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                // The Fork's row first, held until the end: a Discard, a send or another create
                // on it waits, so the count below stays true until this commits.
                const [fork] = yield* tx
                  .select({
                    id: documentForks.id,
                    text: documentForks.text,
                    sentAt: documentForks.sentAt,
                  })
                  .from(documentForks)
                  .where(namedFork(personaId, applicationId, kind))
                  .for('update')
                  .pipe(Effect.orDie);

                if (!fork) return yield* new ForkNotFound();

                if (fork.sentAt) return yield* new ForkSent();

                const [pending] = yield* tx
                  .select({ count: count() })
                  .from(suggestions)
                  .where(eq(suggestions.forkId, fork.id))
                  .pipe(Effect.orDie);

                // Stryker disable next-line OptionalChaining: count(*) without group by always returns one row
                const pendingCount = pending?.count ?? 0;
                const max = MAX_PENDING_SUGGESTIONS[kind];

                if (pendingCount + items.length > max) {
                  return yield* new TooManySuggestions({ max, pending: pendingCount });
                }

                for (const [index, item] of items.entries()) {
                  if (!fitsOnce(fork.text, item.passage)) {
                    return yield* new SuggestionDoesNotFit({ index });
                  }

                  if (
                    item.jobQuote !== undefined &&
                    (jobDescription === null || !jobDescription.includes(item.jobQuote))
                  ) {
                    return yield* new JobQuoteNotFound({ index });
                  }
                }

                if (items.length === 0) return [];

                const saved = yield* tx
                  .insert(suggestions)
                  .values(
                    items.map((item, ordinal) => ({
                      forkId: fork.id,
                      passage: item.passage,
                      replacement: item.replacement,
                      reason: item.reason,
                      jobQuote: item.jobQuote ?? null,
                      newClaim: item.newClaim,
                      ordinal,
                    })),
                  )
                  .returning(suggestionColumns)
                  .pipe(Effect.orDie);

                yield* tx
                  .insert(suggestionRecords)
                  .values(
                    saved.map((suggestion) => ({
                      id: suggestion.id,
                      userId,
                      kind,
                      newClaim: suggestion.newClaim,
                      quotedJob: suggestion.jobQuote !== null,
                      passageLength: suggestion.passage.length,
                      replacementLength: suggestion.replacement.length,
                      createdAt: suggestion.createdAt,
                    })),
                  )
                  .pipe(Effect.orDie);

                yield* trimRecords(tx, userId);

                return yield* tx
                  .select(suggestionColumns)
                  .from(suggestions)
                  .where(
                    inArray(
                      suggestions.id,
                      saved.map(({ id }) => id),
                    ),
                  )
                  .orderBy(...suggestionOrder)
                  .pipe(Effect.orDie);
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));
        }),
      });
    }),
  );
}
