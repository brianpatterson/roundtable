// Suggestions (GLOSSARY.md, ADR-0124): edits the user's Claude proposes to an Application's Fork,
// each with a Suggestion record that keeps none of its text. Whose a Suggestion is is its Fork's,
// and so its Persona's user: every lookup goes through the Fork with the Application's Persona
// (`forks.ts`), and every write locks the Fork first through its `ForkLifecycle.change`, which
// holds the lock order. Expiring Suggestions is part of ending a Fork, so it lives there too.
import { and, asc, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { Context, Effect, ErrorReporter, Layer, Schema } from 'effect';
import {
  DraftChanged,
  ForkNotFound,
  ForkSent,
  ForkTooLong,
  MAX_DOCUMENT_TEXT,
  MAX_PENDING_SUGGESTIONS,
  SuggestionNoLongerFits,
  SuggestionNotFound,
  applySuggestion,
  fitsOnce,
  passagesOverlap,
  planAcceptAll,
  type AcceptAllPlan,
  type DocumentKind,
  type Fork,
  type NewSuggestion,
  type Suggestion,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { ForkLifecycle, forkColumns, namedFork } from './forks.js';
import type { Transaction } from './library.js';
import { documentForks, suggestionRecords, suggestions } from './schema.js';

/**
 * The most decided Suggestion records one user keeps: making Suggestions deletes the oldest past
 * it (ADR-0124). Pending ones are bounded by `MAX_PENDING_SUGGESTIONS` on each Fork.
 */
export const MAX_SUGGESTION_RECORDS = 20_000;

/**
 * Pending Suggestions, minus those replaced, plus new ones would pass the Fork's kind's
 * `MAX_PENDING_SUGGESTIONS` (`max`); `pending` is how many it has already, so `max - pending` more
 * may be added that don't replace one. Nothing is saved.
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
 * Item `index`'s `jobQuote` isn't verbatim in the Job description the user saved. Nothing is
 * saved.
 */
export class JobQuoteNotFound extends Schema.TaggedError<
  JobQuoteNotFound,
  { readonly brand: unique symbol }
>()('JobQuoteNotFound', { index: Schema.Int }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * Item `index` can't replace the Suggestion its `replaces` names (ADR-0129), because:
 * `not_pending`, it isn't pending on this Fork (decided, never made, on the other document, or
 * another user's); `named_twice`, an earlier item names it too; `elsewhere`, it still fits and the
 * two passages share no character of the Fork's text. Nothing is saved or deleted.
 */
export class CannotReplace extends Schema.TaggedError<
  CannotReplace,
  { readonly brand: unique symbol }
>()('CannotReplace', {
  index: Schema.Int,
  reason: Schema.Literals(['not_pending', 'named_twice', 'elsewhere']),
}) {
  readonly [ErrorReporter.ignore] = true;
}

/** A Suggestion's columns, flat: `toSuggestion` makes the contract's `Suggestion` of them. */
const suggestionColumns = {
  id: suggestions.id,
  passage: suggestions.passage,
  replacement: suggestions.replacement,
  reason: suggestions.reason,
  jobQuote: suggestions.jobQuote,
  newClaim: suggestions.newClaim,
  replacedId: suggestions.replacedId,
  replacedPassage: suggestions.replacedPassage,
  replacedReplacement: suggestions.replacedReplacement,
  jobQuoteChecked: suggestions.jobQuoteChecked,
  createdAt: suggestions.createdAt,
};

/** A row of `suggestionColumns`. */
interface SuggestionRow extends Omit<Suggestion, 'replaced'> {
  readonly replacedId: string | null;
  readonly replacedPassage: string | null;
  readonly replacedReplacement: string | null;
}

/** A row of `suggestionColumns` as the contract's `Suggestion`. */
const toSuggestion = ({
  replacedId,
  replacedPassage,
  replacedReplacement,
  ...suggestion
}: SuggestionRow): Suggestion => ({
  ...suggestion,
  // `create` writes the three together, so one set means all are.
  replaced:
    // Stryker disable next-line LogicalOperator: the three are all null or all set, so any one null means all are
    replacedId === null || replacedPassage === null || replacedReplacement === null
      ? null
      : { id: replacedId, passage: replacedPassage, replacement: replacedReplacement },
});

/** Suggestion order, everywhere: when it was made, then its place in that call, then its id. */
export const suggestionOrder = [
  asc(suggestions.createdAt),
  asc(suggestions.ordinal),
  asc(suggestions.id),
] as const;

/**
 * Deletes the user's oldest decided records past `MAX_SUGGESTION_RECORDS`, in `tx`, without the
 * Fork's lock: no decision or expiry touches a decided record again. The rows are selected
 * `for update skip locked`, so a second transaction doing the same for the user finds them locked
 * and deletes nothing. `for update` also locks the rows `offset` skips, so the delete runs only
 * when an unlocked count says there are rows past the cap.
 *
 * `= any(array(…))`, not `in (…)`, so the select runs once whatever Postgres believes about the
 * table. With `in` and statistics taken while the rows were being inserted, it planned a join that
 * ran the select again for every row: minutes, holding their locks.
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

    yield* tx
      .delete(suggestionRecords)
      .where(sql`${suggestionRecords.id} = any(array(${pastTheCap}))`);
  }).pipe(Effect.orDie);

/**
 * Saves `text` as the Fork `forkId`'s next revision, in `tx`, which holds its row: a text save, so
 * its `updatedAt` moves. Answers the Fork.
 */
const saveForkText = (tx: Transaction, forkId: string, text: string) =>
  Effect.gen(function* () {
    const [saved] = yield* tx
      .update(documentForks)
      .set({ text, revision: sql`${documentForks.revision} + 1` })
      .where(eq(documentForks.id, forkId))
      .returning(forkColumns)
      .pipe(Effect.orDie);

    // Stryker disable next-line StringLiteral: the row is locked by this transaction, so the update always returns it and the message is never used
    if (!saved) return yield* Effect.die(new Error('the locked Fork was not updated'));

    return saved;
  });

/**
 * Deletes the Fork `forkId`'s Suggestions `ids`, in `tx`, which holds the Fork's row and those
 * Suggestions', and closes their records with `outcome`.
 */
const decide = (
  tx: Transaction,
  forkId: string,
  ids: readonly string[],
  outcome: 'accepted' | 'accepted_all' | 'dismissed' | 'replaced',
) =>
  Effect.gen(function* () {
    if (ids.length === 0) return;

    yield* tx
      .delete(suggestions)
      .where(and(eq(suggestions.forkId, forkId), inArray(suggestions.id, [...ids])));

    yield* tx
      .update(suggestionRecords)
      .set({ outcome, decidedAt: sql`now()` })
      .where(inArray(suggestionRecords.id, [...ids]));
  }).pipe(Effect.orDie);

/** What Accept all did: the Fork as it left it, and the ids it accepted and skipped, in order. */
export interface AcceptedAll {
  readonly fork: Fork;
  readonly accepted: AcceptAllPlan['accepted'];
  readonly skipped: AcceptAllPlan['skipped'];
}

/**
 * Suggestions as personas keeps them. Database failures are defects: a 500, reported.
 *
 * Its decisions (`list`, `accept`, `acceptAll`, `dismiss`) are called by applications, after
 * checking the Application is the user's and, for a write, saved: it passes the Application's
 * Persona, `personaId`, as the Fork's routes do. A Persona that isn't the user's has no Fork, so
 * each is `ForkNotFound` then; a stray isn't the Application's Fork either.
 */
export class Suggestions extends Context.Service<
  Suggestions,
  {
    /**
     * Saves `items` as pending Suggestions on the Application `applicationId`'s Fork of `kind`, of
     * the user's Persona `personaId` (the Application's), each with its pending record, in one
     * transaction. An item with `replaces` takes the place of that pending Suggestion (ADR-0129):
     * in the same transaction, the old one is deleted, its record closed `replaced`, and the new
     * one keeps what it said as `replaced`. Answers the new ones in Suggestion order as `saved`,
     * and as `pending` how many the Fork then has pending, these included, as counted under its
     * lock. `quotable` is what a `jobQuote` is checked against (applications' `forkToSuggest`):
     * the Job description the user saved, or null, when any quote is taken as given and saved with
     * `jobQuoteChecked` false (ADR-0129).
     *
     * The caller decodes `items` with the contract's `NewSuggestion` (the Connector, as the
     * HttpApi does for routes), and checks the Application is the user's and saved: personas can't
     * see its status.
     *
     * Errors, the first that applies: `ForkNotFound` (no Fork of that kind, a stray only, or a
     * Persona that isn't the user's), `ForkSent`; for each item in index order, `CannotReplace`
     * `not_pending` (it names no pending Suggestion on this Fork) or `named_twice` (an earlier
     * item names the same one); `TooManySuggestions` (the pending count, minus those replaced,
     * plus every item, past the kind's cap; `pending` is the count before); then for each item in
     * index order, `SuggestionDoesNotFit` (its passage doesn't occur exactly once in the Fork's
     * text as it is), `CannotReplace` `elsewhere` (the old one still fits and the passages don't
     * overlap, `passagesOverlap`), `JobQuoteNotFound` (its quote isn't in `quotable`, a text). Any
     * of them saves and deletes nothing. Saving also deletes the user's oldest decided records
     * past `MAX_SUGGESTION_RECORDS`.
     */
    readonly create: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      quotable: string | null,
      items: ReadonlyArray<NewSuggestion>,
    ) => Effect.Effect<
      { readonly saved: readonly Suggestion[]; readonly pending: number },
      | ForkNotFound
      | ForkSent
      | CannotReplace
      | TooManySuggestions
      | SuggestionDoesNotFit
      | JobQuoteNotFound
    >;
    /**
     * The Fork's pending Suggestions, in Suggestion order: none on a sent one, as sending expired
     * them.
     */
    readonly list: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
    ) => Effect.Effect<readonly Suggestion[], ForkNotFound>;
    /**
     * Accepts the Fork's pending Suggestion `suggestionId`, if the Fork is at `revision`: in one
     * transaction, its text becomes `applySuggestion`'s at the next revision, the Suggestion is
     * deleted and its record closed `accepted`. Answers the Fork.
     *
     * Errors, the first that applies, and any of them changes nothing: `ForkNotFound`,
     * `ForkSent`, `SuggestionNotFound` (none such pending on this Fork), `DraftChanged` (the Fork
     * isn't at `revision`), `SuggestionNoLongerFits` (`fitsOnce` fails on its text),
     * `ForkTooLong` (the text would pass `MAX_DOCUMENT_TEXT`).
     */
    readonly accept: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      suggestionId: string,
      revision: number,
    ) => Effect.Effect<
      Fork,
      | ForkNotFound
      | ForkSent
      | SuggestionNotFound
      | DraftChanged
      | SuggestionNoLongerFits
      | ForkTooLong
    >;
    /**
     * Accept all, if the Fork is at `revision`: of its pending Suggestions named in `ids`, in
     * Suggestion order, takes those `planAcceptAll` takes, in one transaction, as one revision;
     * each is deleted and its record closed `accepted_all`. Ids that aren't the Fork's pending
     * Suggestions are ignored, in neither list. With nothing accepted, the Fork is answered
     * unchanged at its revision. Errors, the first that applies, changing nothing: `ForkNotFound`,
     * `ForkSent`, `DraftChanged`.
     */
    readonly acceptAll: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      revision: number,
      ids: readonly string[],
      includeNewClaims: boolean,
    ) => Effect.Effect<AcceptedAll, ForkNotFound | ForkSent | DraftChanged>;
    /**
     * Dismisses the Fork's pending Suggestion `suggestionId`, whether or not it fits: deletes it
     * and closes its record `dismissed`. The Fork doesn't change. Errors, the first that applies:
     * `ForkNotFound`, `ForkSent`, `SuggestionNotFound`.
     */
    readonly dismiss: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      suggestionId: string,
    ) => Effect.Effect<void, ForkNotFound | ForkSent | SuggestionNotFound>;
  }
>()('roundtable/Suggestions') {
  static readonly layer = Layer.effect(
    Suggestions,
    Effect.gen(function* () {
      const db = yield* Database;
      const forks = yield* ForkLifecycle;

      return Suggestions.of({
        create: Effect.fn('Suggestions.create')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          quotable: string | null,
          items: ReadonlyArray<NewSuggestion>,
        ) {
          // The Fork's row first, held until the end: a Discard, a send or another create on it
          // waits, so the count below stays true until this commits.
          return yield* forks.change(userId, personaId, applicationId, kind, (tx, fork) =>
            Effect.gen(function* () {
              // A UUID names the same Suggestion in either case; Postgres compares them so too.
              const named = items.map((item) => item.replaces?.toLowerCase());
              // Stryker disable next-line MethodExpression: an undefined id binds as null, and `in (…, null)` matches no row, so keeping it finds the same Suggestions
              const namedIds = [...new Set(named.filter((id) => id !== undefined))];

              // The Suggestions to replace, held after the Fork and before their records (the
              // lock order), so a decision of one at once waits, or this finds it gone.
              const replaceable =
                namedIds.length === 0
                  ? []
                  : yield* tx
                      .select({
                        id: suggestions.id,
                        passage: suggestions.passage,
                        replacement: suggestions.replacement,
                      })
                      .from(suggestions)
                      .where(
                        and(eq(suggestions.forkId, fork.id), inArray(suggestions.id, namedIds)),
                      )
                      .for('update')
                      .pipe(Effect.orDie);

              const pendingById = new Map(replaceable.map((old) => [old.id, old]));
              const seen = new Set<string>();

              for (const [index, id] of named.entries()) {
                if (id === undefined) continue;

                if (!pendingById.has(id)) {
                  return yield* new CannotReplace({ index, reason: 'not_pending' });
                }

                if (seen.has(id)) return yield* new CannotReplace({ index, reason: 'named_twice' });

                seen.add(id);
              }

              const [pending] = yield* tx
                .select({ count: count() })
                .from(suggestions)
                .where(eq(suggestions.forkId, fork.id))
                .pipe(Effect.orDie);

              // Stryker disable next-line OptionalChaining: count(*) without group by always returns one row
              const pendingCount = pending?.count ?? 0;
              const max = MAX_PENDING_SUGGESTIONS[kind];
              // Each replacement takes the place of one pending, so it adds none.
              const pendingAfter = pendingCount - seen.size + items.length;

              if (pendingAfter > max) {
                return yield* new TooManySuggestions({ max, pending: pendingCount });
              }

              for (const [index, item] of items.entries()) {
                if (!fitsOnce(fork.text, item.passage)) {
                  return yield* new SuggestionDoesNotFit({ index });
                }

                const id = named[index];
                const old = id === undefined ? undefined : pendingById.get(id);

                if (
                  old !== undefined &&
                  fitsOnce(fork.text, old.passage) &&
                  !passagesOverlap(fork.text, old.passage, item.passage)
                ) {
                  return yield* new CannotReplace({ index, reason: 'elsewhere' });
                }

                if (
                  item.jobQuote !== undefined &&
                  quotable !== null &&
                  !quotable.includes(item.jobQuote)
                ) {
                  return yield* new JobQuoteNotFound({ index });
                }
              }

              if (items.length === 0) return { saved: [], pending: pendingCount };

              yield* decide(tx, fork.id, [...seen], 'replaced');

              const saved = yield* tx
                .insert(suggestions)
                .values(
                  items.map((item, ordinal) => {
                    const id = named[ordinal];
                    const old = id === undefined ? undefined : pendingById.get(id);

                    return {
                      forkId: fork.id,
                      passage: item.passage,
                      replacement: item.replacement,
                      reason: item.reason,
                      jobQuote: item.jobQuote ?? null,
                      newClaim: item.newClaim,
                      ordinal,
                      replacedId: old?.id ?? null,
                      replacedPassage: old?.passage ?? null,
                      replacedReplacement: old?.replacement ?? null,
                      // A quote with nothing to check it against was taken as given (ADR-0129).
                      jobQuoteChecked: item.jobQuote === undefined || quotable !== null,
                    };
                  }),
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

              const ordered = yield* tx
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

              return { saved: ordered.map(toSuggestion), pending: pendingAfter };
            }),
          );
        }),

        list: Effect.fn('Suggestions.list')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
        ) {
          yield* forks.owner(userId, personaId);

          const [fork] = yield* db
            .select({ id: documentForks.id })
            .from(documentForks)
            .where(namedFork(personaId, applicationId, kind))
            .pipe(Effect.orDie);

          if (!fork) return yield* new ForkNotFound();

          return yield* db
            .select(suggestionColumns)
            .from(suggestions)
            .where(eq(suggestions.forkId, fork.id))
            .orderBy(...suggestionOrder)
            .pipe(
              Effect.orDie,
              Effect.map((rows) => rows.map(toSuggestion)),
            );
        }),

        accept: Effect.fn('Suggestions.accept')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          suggestionId: string,
          revision: number,
        ) {
          return yield* forks.change(userId, personaId, applicationId, kind, (tx, fork) =>
            Effect.gen(function* () {
              const [suggestion] = yield* tx
                .select({ passage: suggestions.passage, replacement: suggestions.replacement })
                .from(suggestions)
                .where(and(eq(suggestions.id, suggestionId), eq(suggestions.forkId, fork.id)))
                .for('update')
                .pipe(Effect.orDie);

              if (!suggestion) return yield* new SuggestionNotFound();

              if (fork.revision !== revision) return yield* new DraftChanged();

              if (!fitsOnce(fork.text, suggestion.passage)) {
                return yield* new SuggestionNoLongerFits();
              }

              const text = applySuggestion(fork.text, suggestion.passage, suggestion.replacement);

              if (text.length > MAX_DOCUMENT_TEXT) {
                return yield* new ForkTooLong({ max: MAX_DOCUMENT_TEXT });
              }

              const saved = yield* saveForkText(tx, fork.id, text);

              yield* decide(tx, fork.id, [suggestionId], 'accepted');

              return saved;
            }),
          );
        }),

        acceptAll: Effect.fn('Suggestions.acceptAll')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          revision: number,
          ids: readonly string[],
          includeNewClaims: boolean,
        ) {
          return yield* forks.change(userId, personaId, applicationId, kind, (tx, fork) =>
            Effect.gen(function* () {
              if (fork.revision !== revision) return yield* new DraftChanged();

              // Only those the panel showed: one made since stays pending, unseen.
              const named =
                ids.length === 0
                  ? []
                  : yield* tx
                      .select({
                        id: suggestions.id,
                        passage: suggestions.passage,
                        replacement: suggestions.replacement,
                        newClaim: suggestions.newClaim,
                      })
                      .from(suggestions)
                      .where(
                        and(eq(suggestions.forkId, fork.id), inArray(suggestions.id, [...ids])),
                      )
                      .orderBy(...suggestionOrder)
                      .for('update')
                      .pipe(Effect.orDie);

              const plan = planAcceptAll(fork.text, named, includeNewClaims);

              if (plan.accepted.length === 0) {
                return { fork, accepted: plan.accepted, skipped: plan.skipped };
              }

              const saved = yield* saveForkText(tx, fork.id, plan.text);

              yield* decide(tx, fork.id, plan.accepted, 'accepted_all');

              return { fork: saved, accepted: plan.accepted, skipped: plan.skipped };
            }),
          );
        }),

        dismiss: Effect.fn('Suggestions.dismiss')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          suggestionId: string,
        ) {
          yield* forks.change(userId, personaId, applicationId, kind, (tx, fork) =>
            Effect.gen(function* () {
              const [suggestion] = yield* tx
                .select({ id: suggestions.id })
                .from(suggestions)
                .where(and(eq(suggestions.id, suggestionId), eq(suggestions.forkId, fork.id)))
                .for('update')
                .pipe(Effect.orDie);

              if (!suggestion) return yield* new SuggestionNotFound();

              yield* decide(tx, fork.id, [suggestion.id], 'dismissed');
            }),
          );
        }),
      });
    }),
  ).pipe(Layer.provide(ForkLifecycle.layer));
}
