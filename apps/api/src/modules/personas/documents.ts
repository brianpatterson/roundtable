import { and, count, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { Context, Effect, Layer, Schema } from 'effect';
import {
  DOCUMENT_KINDS,
  fitsOnce,
  DocumentEmpty,
  DraftChanged,
  ForkNotFound,
  ForkSent,
  MAX_VERSIONS,
  PersonaNotFound,
  TooManyVersions,
  VersionNotFound,
  type ApplicationDocument,
  type CreateVersion,
  type Document,
  type DocumentKind,
  type Fork,
  type ImportDocument,
  type ImportedDocument,
  type PutDocument,
  type Version,
  type VersionSummary,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import {
  ForkLifecycle,
  applicationsForks,
  forkColumns,
  keepUpdatedAt,
  namedFork,
} from './forks.js';
import type { Reader, Transaction } from './library.js';
import { Personas } from './personas.js';
import { documentForks, documentVersions, documents, personas, suggestions } from './schema.js';
import { suggestionOrder } from './suggestions.js';

/** A Version's columns, as the contract's `Version` names them. */
const versionColumns = {
  id: documentVersions.id,
  personaId: documentVersions.personaId,
  kind: documentVersions.kind,
  number: documentVersions.number,
  label: documentVersions.label,
  text: documentVersions.text,
  createdAt: documentVersions.createdAt,
};

/** A Version's columns without its text, as the contract's `VersionSummary` names them. */
const summaryColumns = {
  id: documentVersions.id,
  personaId: documentVersions.personaId,
  kind: documentVersions.kind,
  number: documentVersions.number,
  label: documentVersions.label,
  createdAt: documentVersions.createdAt,
};

/** A Document's columns, as the contract's `Document` names them. */
const columns = {
  personaId: documents.personaId,
  kind: documents.kind,
  text: documents.text,
  revision: documents.revision,
  updatedAt: documents.updatedAt,
};

const namedDocument = (personaId: string, kind: DocumentKind) =>
  and(eq(documents.personaId, personaId), eq(documents.kind, kind));

/**
 * Saves the draft of the Persona `personaId`'s Document `kind` as `draft.revision + 1`, through
 * `reader`, if it's still at `draft.revision`; at any other, `DraftChanged` and nothing is written.
 * Every write of a draft goes through it, so a lost race is `DraftChanged` in one place. Whose
 * Persona it is is the caller's to check first.
 *
 * It's one statement that checks the revision as it writes: a row exists only from revision 1, so
 * revision 0 is an insert that a stored row refuses, and any other is an update of the row at that
 * revision. Postgres makes a second save from the same revision wait for the first, then finds no
 * row still at it.
 */
const saveDraft = (reader: Reader, personaId: string, kind: DocumentKind, draft: PutDocument) =>
  Effect.gen(function* () {
    const [saved] =
      draft.revision === 0
        ? yield* reader
            .insert(documents)
            .values({ personaId, kind, text: draft.text, revision: 1 })
            .onConflictDoNothing()
            .returning(columns)
            .pipe(Effect.orDie)
        : yield* reader
            .update(documents)
            .set({ text: draft.text, revision: sql`${documents.revision} + 1` })
            .where(and(namedDocument(personaId, kind), eq(documents.revision, draft.revision)))
            .returning(columns)
            .pipe(Effect.orDie);

    if (!saved) return yield* new DraftChanged();

    return saved;
  });

const versionsOf = (personaId: string, kind: DocumentKind) =>
  and(eq(documentVersions.personaId, personaId), eq(documentVersions.kind, kind));

/** A pending Suggestion as `textsFor` reads it, for the Connector (ADR-0129). */
const PendingSuggestion = Schema.Struct({
  id: Schema.String,
  passage: Schema.String,
  replacement: Schema.String,
  reason: Schema.String,
  jobQuote: Schema.NullOr(Schema.String),
  newClaim: Schema.Boolean,
});

/** A pending Suggestion with whether it fits the text read with it (`fitsOnce`). */
export interface PendingSuggestion extends Schema.Schema.Type<typeof PendingSuggestion> {
  readonly fits: boolean;
}

/** An Application's document as `textsFor` reads it: where its text comes from, and the text. */
export interface ApplicationText {
  readonly source: 'fork' | 'draft' | 'none';
  /** Null for none. */
  readonly text: string | null;
  /** The Fork's pending Suggestions, in Suggestion order; none without a Fork. */
  readonly suggestions: readonly PendingSuggestion[];
  /** How many `suggestions` there are. */
  readonly pendingSuggestions: number;
}

/** An Application's document with no text: no Persona, or neither a Fork nor a non-empty draft. */
export const NO_TEXT: ApplicationText = {
  source: 'none',
  text: null,
  suggestions: [],
  pendingSuggestions: 0,
};

/**
 * The Fork's pending Suggestions, in Suggestion order, as a subquery of a select from
 * `document_forks`: so its text and its Suggestions are read in one statement, at one moment.
 */
const pendingSuggestionsOf = sql`(
  select coalesce(
    json_agg(
      json_build_object(
        'id', ${suggestions.id},
        'passage', ${suggestions.passage},
        'replacement', ${suggestions.replacement},
        'reason', ${suggestions.reason},
        'jobQuote', ${suggestions.jobQuote},
        'newClaim', ${suggestions.newClaim}
      )
      order by ${sql.join([...suggestionOrder], sql`, `)}
    ),
    '[]'::json
  )
  from ${suggestions}
  where ${suggestions.forkId} = ${documentForks.id}
)`.mapWith(Schema.decodeUnknownSync(Schema.Array(PendingSuggestion)));

/**
 * A Fork as `ApplicationDocument` names it, without its text: with the number of the Version it
 * was tailored from and how many Suggestions it has pending. Selected from `document_forks`
 * joined to its Version.
 */
const forkSummaryColumns = {
  kind: documentForks.kind,
  fork: {
    id: documentForks.id,
    versionId: documentForks.versionId,
    versionNumber: documentVersions.number,
    sentAt: documentForks.sentAt,
    updatedAt: documentForks.updatedAt,
    // Sending expires every Suggestion (ADR-0124), so a sent Fork counts 0.
    pendingSuggestions:
      sql<number>`(select count(*) from ${suggestions} where ${suggestions.forkId} = ${documentForks.id})`.mapWith(
        Number,
      ),
  },
};

/**
 * The Fork `where` names, if there is one, as `ApplicationDocument` names it, read through
 * `reader`. `where` may also filter on its Persona, as `findSent`'s does.
 */
const findForkSummary = (reader: Reader, where: SQL | undefined) =>
  reader
    .select(forkSummaryColumns)
    .from(documentForks)
    .innerJoin(documentVersions, eq(documentVersions.id, documentForks.versionId))
    .innerJoin(personas, eq(personas.id, documentForks.personaId))
    .where(where)
    .pipe(
      Effect.orDie,
      Effect.map(([fork]) => (fork ? { ...fork, source: 'fork' as const } : undefined)),
    );

/** The Fork `namedFork` names, if there is one, read through `reader`. */
const findFork = (
  reader: Reader,
  personaId: string,
  applicationId: string,
  kind: DocumentKind,
): Effect.Effect<Fork | undefined> =>
  reader
    .select(forkColumns)
    .from(documentForks)
    .where(namedFork(personaId, applicationId, kind))
    .pipe(
      Effect.orDie,
      Effect.map(([fork]) => fork),
    );

/** Where a document with no Fork takes its text from: the Persona's draft, if it isn't empty; else none. */
const draftSource = (reader: Reader, personaId: string, kind: DocumentKind) =>
  Effect.gen(function* () {
    const [draft] = yield* reader
      .select({ text: documents.text })
      .from(documents)
      .where(namedDocument(personaId, kind))
      .pipe(Effect.orDie);

    if (!draft || draft.text === '') return { source: 'none' as const };

    return { source: 'draft' as const, text: draft.text };
  });

/**
 * Where the Application's document of `kind`, with the Persona `personaId`, takes its text from:
 * its Fork, with the text; else the Persona's draft, if it isn't empty; else none. `toSend` decides
 * through it, and `textsFor` through the same `namedFork` and `draftSource`, so what the Connector
 * reads is what a send would record.
 */
const sourceOf = (reader: Reader, personaId: string, applicationId: string, kind: DocumentKind) =>
  Effect.gen(function* () {
    const [fork] = yield* reader
      .select({ ...forkSummaryColumns, text: documentForks.text })
      .from(documentForks)
      .innerJoin(documentVersions, eq(documentVersions.id, documentForks.versionId))
      .where(namedFork(personaId, applicationId, kind))
      .pipe(Effect.orDie);

    if (fork) return { source: 'fork' as const, fork: fork.fork, text: fork.text };

    return yield* draftSource(reader, personaId, kind);
  });

/**
 * What freezing a draft's `text` makes of it (GLOSSARY.md), given the Document's latest Version,
 * read through `reader`: that Version, `unchanged`, when the text equals it, otherwise a new one
 * numbered one more (1 for the first). `freezeDraft` and `toSend`'s would-be number both decide
 * through it, so what the web app is told a send records is what it does record.
 */
const frozenAs = (reader: Reader, personaId: string, kind: DocumentKind, text: string) =>
  reader
    .select(versionColumns)
    .from(documentVersions)
    .where(versionsOf(personaId, kind))
    .orderBy(desc(documentVersions.number))
    .limit(1)
    .pipe(
      Effect.orDie,
      Effect.map(([latest]) =>
        latest && latest.text === text
          ? { latest, unchanged: true as const, number: latest.number }
          : { latest: undefined, unchanged: false as const, number: (latest?.number ?? 0) + 1 },
      ),
    );

/**
 * Takes the user's Versions lock, held until `tx` ends: a transaction that may freeze a draft
 * (`freezeDraft`) takes it as its first statement, before any row lock, so two at once can't both
 * pass `MAX_VERSIONS`, and every such transaction takes this lock before any row (a Fork's, then a
 * Document's, for those that lock both), so their locks come in one order and can't deadlock.
 */
export const lockVersions = (tx: Transaction, userId: string) =>
  tx
    .execute(sql`select pg_advisory_xact_lock(hashtext('versions'), hashtext(${userId}))`)
    .pipe(Effect.orDie);

/**
 * Freezes the draft of the user's Persona `personaId`'s Document `kind` as a Version (GLOSSARY.md),
 * in `tx`: the Document's latest Version if the draft's text equals it (unchanged, its label too),
 * otherwise a new one, numbered one more than the latest (1 for the first) and labeled `label`. An
 * empty draft, never written or `""`, is `null`, and nothing is created: a caller that freezes
 * several Documents skips it, and the endpoint answers `DocumentEmpty`. A new Version when the
 * user has `MAX_VERSIONS` already, across all their Personas, is `TooManyVersions`, and the caller
 * lets `tx` roll back; reusing the latest is never refused.
 *
 * `tx` must hold the user's Versions lock (`lockVersions`), taken first, so the count it checks
 * stays true until it commits. It holds the Document's row `for update` until `tx` ends, so a save
 * of the draft or another freeze waits for it: two freezes at once number distinct, consecutive
 * Versions, and the unique index on `(persona_id, kind, number)` refuses anything else. Whose
 * Persona it is is the caller's to check first.
 */
export const freezeDraft = (
  tx: Transaction,
  userId: string,
  personaId: string,
  kind: DocumentKind,
  label: string | null,
) =>
  Effect.gen(function* () {
    const [draft] = yield* tx
      .select({ text: documents.text })
      .from(documents)
      .where(namedDocument(personaId, kind))
      .for('update')
      .pipe(Effect.orDie);

    if (!draft || draft.text === '') return null;

    const frozen = yield* frozenAs(tx, personaId, kind, draft.text);

    if (frozen.latest) return frozen.latest;

    const [versions] = yield* tx
      .select({ count: count() })
      .from(documentVersions)
      .innerJoin(personas, eq(personas.id, documentVersions.personaId))
      .where(eq(personas.userId, userId))
      .pipe(Effect.orDie);

    // Stryker disable next-line OptionalChaining: a count() with no group by always returns one row
    if ((versions?.count ?? 0) >= MAX_VERSIONS) return yield* new TooManyVersions();

    const [created] = yield* tx
      .insert(documentVersions)
      .values({ personaId, kind, number: frozen.number, label, text: draft.text })
      .returning(versionColumns)
      .pipe(Effect.orDie);

    // Stryker disable next-line StringLiteral: an insert with returning always returns its row, so the message is never used
    if (!created) return yield* Effect.die(new Error('insert returned no row'));

    return created;
  });

/**
 * What an Application is sent with, of each kind: a Fork's id or a Version's (ADR-0092), `null`
 * for an empty Document with no Fork.
 */
export interface SentVersions {
  readonly resume: string | null;
  readonly coverLetter: string | null;
}

/** What a sent Application recorded of one kind, as `ApplicationDocument` says it. */
export type SentDocument = Extract<ApplicationDocument, { readonly source: 'fork' | 'version' }>;

/**
 * A Persona's Documents (GLOSSARY.md): its resume and cover letter, each a draft saved as the next
 * revision only if it's still at the one the save was edited from, and the Versions it's frozen
 * as. Whose they are is the Persona's: every method checks it through `Personas.findOwned`, so
 * another user's Persona, or a missing one, is `PersonaNotFound`. Archived Personas' Documents are
 * read and written all the same. Database failures are defects: a 500, reported.
 */
export class Documents extends Context.Service<
  Documents,
  {
    /**
     * The draft of the user's Persona `personaId` of `kind`. One never written is the empty draft
     * at revision 0, and reading it creates nothing.
     */
    readonly get: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
    ) => Effect.Effect<Document, PersonaNotFound>;
    /**
     * Saves the draft as `revision + 1`, if it's at `revision`; at any other, `DraftChanged` and the
     * stored draft is unchanged. Of two saves from the same revision, exactly one succeeds.
     */
    readonly put: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
      draft: PutDocument,
    ) => Effect.Effect<Document, PersonaNotFound | DraftChanged>;
    /**
     * Imports a file (GLOSSARY.md), in one transaction: freezes the draft as a Version
     * (`freezeDraft`, labeled `payload.label`; a blank label is none), then saves `payload.text` as
     * `put` does. Answers the saved draft and the Version without its text: the new one, or the
     * latest when the draft equalled it, its own label kept; `null` for an empty draft, which
     * freezes nothing. `DraftChanged` or `TooManyVersions` rolls it all back.
     */
    readonly importDraft: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
      payload: ImportDocument,
    ) => Effect.Effect<ImportedDocument, PersonaNotFound | DraftChanged | TooManyVersions>;
    /**
     * Freezes the draft as a Version (`freezeDraft`); a blank label is none. An empty draft is
     * `DocumentEmpty`; a new Version past the user's `MAX_VERSIONS` is `TooManyVersions`.
     */
    readonly createVersion: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
      version: CreateVersion,
    ) => Effect.Effect<Version, PersonaNotFound | DocumentEmpty | TooManyVersions>;
    /** The Document's Versions, newest first, without their text. */
    readonly listVersions: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
    ) => Effect.Effect<readonly VersionSummary[], PersonaNotFound>;
    /** The user's Version `id`, with its text; another user's, or a missing one, is not found. */
    readonly getVersion: (userId: string, id: string) => Effect.Effect<Version, VersionNotFound>;
    /**
     * For the Application `applicationId` being sent with the user's Persona `personaId` (archived
     * or not), in one transaction holding the rows: marks its Fork of each kind sent (`sentAt`, kept
     * if it's marked already), and freezes the draft of each kind without one (`freezeDraft`,
     * unlabeled). Answers each kind's Fork's or Version's id, `null` for an empty draft, which
     * freezes nothing. Strays are neither marked nor answered. Every Fork's pending Suggestions,
     * strays' included, expire (ADR-0124). A new Application, with no Forks yet, passes the id it
     * will be created with. A new Version past the user's `MAX_VERSIONS` is `TooManyVersions`, and
     * nothing is marked, frozen or expired.
     */
    readonly freezeForSend: (
      userId: string,
      personaId: string,
      applicationId: string,
    ) => Effect.Effect<SentVersions, PersonaNotFound | TooManyVersions>;
    /**
     * For an Application moving back to saved: clears `sentAt` on every Fork of the user's filed
     * under `applicationId`, so they can be edited again. Applications clears its record after it
     * (ADR-0092), so a retry after a failure in between finishes it.
     */
    readonly unmarkSent: (userId: string, applicationId: string) => Effect.Effect<void>;
    /**
     * The Fork or the Version with the id `id`, of the user's, as a sent Application recorded it
     * (ADR-0092: one column holds either): without text. Undefined if it's neither.
     */
    readonly findSent: (userId: string, id: string) => Effect.Effect<SentDocument | undefined>;
    /**
     * What the saved Application `applicationId` would send with the user's Persona `personaId`, one
     * entry per kind in `DOCUMENT_KINDS` order: its Fork; else the non-empty draft, with the number
     * of the Version freezing it would record (`freezeDraft`'s rule, nothing written); else none.
     */
    readonly toSend: (
      userId: string,
      personaId: string,
      applicationId: string,
    ) => Effect.Effect<readonly ApplicationDocument[], PersonaNotFound>;
    /**
     * The text of each of the saved Application `applicationId`'s documents, with the user's
     * Persona `personaId`, by kind: for the Connector's `get_application`. Each is taken from
     * where `toSend` would send it (its Fork; else the non-empty draft; else none), with the
     * Suggestions pending on the Fork, read in the same statement as its text, each with whether it
     * fits it, and how many (none without a Fork).
     */
    readonly textsFor: (
      userId: string,
      personaId: string,
      applicationId: string,
    ) => Effect.Effect<Record<DocumentKind, ApplicationText>, PersonaNotFound>;

    // Forks (GLOSSARY.md, ADR-0092): an Application's own copy of a Version of its Persona's
    // Document. Only applications calls these, after checking the Application is the user's: it
    // passes the Application's Persona, `personaId`, and its id, which personas files Forks under
    // and never resolves (ADR-0044 rule 4). Whose a Fork is goes through `personaId`: a Persona
    // that isn't the user's has no Forks. A Fork of another Persona than the one passed is a stray,
    // which every method but `deleteForks` ignores.

    /** The Application's Fork of `kind`, or `ForkNotFound`. */
    readonly getFork: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
    ) => Effect.Effect<Fork, ForkNotFound>;
    /**
     * The Application's Fork of `kind`: the one it has, unchanged, or a new one at revision 1,
     * copied from the Persona's draft frozen (`freezeDraft`, unlabeled) in the same transaction,
     * which replaces a stray of that kind, expiring its Suggestions. An empty draft is `DocumentEmpty`, and a new Version past
     * the user's `MAX_VERSIONS` is `TooManyVersions`: either way, nothing changes.
     * Two at once create one Fork, and both answer it. One at once of another Persona, before a
     * Persona change, leaves a stray that this one replaces. `tailored` says whether this call
     * made the Fork it answers: of two at once, only the one that made it says so.
     */
    readonly tailor: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
    ) => Effect.Effect<
      { readonly fork: Fork; readonly tailored: boolean },
      PersonaNotFound | DocumentEmpty | TooManyVersions
    >;
    /**
     * Saves the Fork as `revision + 1`, if it's at `revision`; at any other, `DraftChanged` and it's
     * unchanged. Of two saves from the same revision, exactly one succeeds. A Fork marked sent is
     * `ForkSent`, and unchanged.
     */
    readonly putFork: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
      draft: PutDocument,
    ) => Effect.Effect<Fork, ForkNotFound | ForkSent | DraftChanged>;
    /**
     * Deletes the Fork, expiring its Suggestions. The Version it came from stays. A Fork marked
     * sent is `ForkSent`.
     */
    readonly discardFork: (
      userId: string,
      personaId: string,
      applicationId: string,
      kind: DocumentKind,
    ) => Effect.Effect<void, ForkNotFound | ForkSent>;
    /** Whether the Application has a Fork of either kind; strays don't count. */
    readonly hasForks: (
      userId: string,
      personaId: string,
      applicationId: string,
    ) => Effect.Effect<boolean>;
    /**
     * Which kinds of Fork each of `owners`' Applications has, in one query: for the Connector's
     * list of Applications. Strays, and Forks of a Persona that isn't the user's, don't count; an
     * Application with none is left out of the map.
     */
    readonly forkKinds: (
      userId: string,
      owners: ReadonlyArray<{ readonly personaId: string; readonly applicationId: string }>,
    ) => Effect.Effect<ReadonlyMap<string, ReadonlySet<DocumentKind>>>;
    /**
     * Deletes every Fork of the user's filed under `applicationId`, strays included, expiring
     * their Suggestions: for an Application that was deleted.
     */
    readonly deleteForks: (userId: string, applicationId: string) => Effect.Effect<void>;
  }
>()('roundtable/Documents') {
  static readonly layer = Layer.effect(
    Documents,
    Effect.gen(function* () {
      const db = yield* Database;
      const owned = yield* Personas;
      const forks = yield* ForkLifecycle;

      return Documents.of({
        get: Effect.fn('Documents.get')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
        ) {
          yield* owned.findOwned(userId, personaId);

          const [stored] = yield* db
            .select(columns)
            .from(documents)
            .where(namedDocument(personaId, kind))
            .pipe(Effect.orDie);

          return stored ?? { personaId, kind, text: '', revision: 0, updatedAt: null };
        }),

        put: Effect.fn('Documents.put')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
          draft: PutDocument,
        ) {
          yield* owned.findOwned(userId, personaId);

          return yield* saveDraft(db, personaId, kind, draft);
        }),

        importDraft: Effect.fn('Documents.importDraft')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
          payload: ImportDocument,
        ) {
          yield* owned.findOwned(userId, personaId);

          // The contract trims the label, so a blank one arrives as "".
          const label = payload.label ? payload.label : null;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* lockVersions(tx, userId);

                // The freeze holds the draft's row, so a save at once waits for the import, then
                // finds the revision moved on.
                const frozen = yield* freezeDraft(tx, userId, personaId, kind, label);
                const document = yield* saveDraft(tx, personaId, kind, payload);

                if (!frozen) return { document, version: null };

                const version: VersionSummary = {
                  id: frozen.id,
                  personaId: frozen.personaId,
                  kind: frozen.kind,
                  number: frozen.number,
                  label: frozen.label,
                  createdAt: frozen.createdAt,
                };

                return { document, version };
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));
        }),

        createVersion: Effect.fn('Documents.createVersion')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
          version: CreateVersion,
        ) {
          yield* owned.findOwned(userId, personaId);

          // The contract trims the label, so a blank one arrives as "".
          const label = version.label ? version.label : null;

          const frozen = yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* lockVersions(tx, userId);

                return yield* freezeDraft(tx, userId, personaId, kind, label);
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));

          if (!frozen) return yield* new DocumentEmpty();

          return frozen;
        }),

        listVersions: Effect.fn('Documents.listVersions')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
        ) {
          yield* owned.findOwned(userId, personaId);

          return yield* db
            .select(summaryColumns)
            .from(documentVersions)
            .where(versionsOf(personaId, kind))
            .orderBy(desc(documentVersions.number))
            .pipe(Effect.orDie);
        }),

        getVersion: Effect.fn('Documents.getVersion')(function* (userId: string, id: string) {
          const [version] = yield* db
            .select(versionColumns)
            .from(documentVersions)
            .innerJoin(personas, eq(personas.id, documentVersions.personaId))
            .where(and(eq(documentVersions.id, id), eq(personas.userId, userId)))
            .pipe(Effect.orDie);

          if (!version) return yield* new VersionNotFound();

          return version;
        }),

        freezeForSend: Effect.fn('Documents.freezeForSend')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
        ) {
          yield* owned.findOwned(userId, personaId);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* lockVersions(tx, userId);

                // A sent Application keeps no Suggestions, a stray's included (ADR-0124). The Forks'
                // rows are held from here, in the order tailoring takes its locks (the Versions
                // lock, the Fork, then the draft), so an edit, a discard or a new Suggestion waits
                // for the send and then finds the Fork marked. A refused freeze
                // (`TooManyVersions`) rolls back the Forks it marked and the Suggestions it expired.
                const locked = yield* forks.lockApplication(tx, userId, applicationId);
                const marked = yield* forks.end(tx, locked, { sentWith: personaId });

                const sendKind = (kind: DocumentKind) =>
                  Effect.gen(function* () {
                    const fork = marked.find((sent) => sent.fork.kind === kind);

                    if (fork) return fork.fork.id;

                    const frozen = yield* freezeDraft(tx, userId, personaId, kind, null);

                    return frozen?.id ?? null;
                  });

                const resume = yield* sendKind('resume');
                const coverLetter = yield* sendKind('cover-letter');

                return { resume, coverLetter };
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));
        }),

        unmarkSent: Effect.fn('Documents.unmarkSent')(function* (
          userId: string,
          applicationId: string,
        ) {
          yield* db
            .update(documentForks)
            .set({ sentAt: null, updatedAt: keepUpdatedAt })
            .where(applicationsForks(db, userId, applicationId))
            .pipe(Effect.orDie);
        }),

        findSent: Effect.fn('Documents.findSent')(function* (userId: string, id: string) {
          const fork = yield* findForkSummary(
            db,
            and(eq(documentForks.id, id), eq(personas.userId, userId)),
          );

          if (fork) return fork;

          const [version] = yield* db
            .select(summaryColumns)
            .from(documentVersions)
            .innerJoin(personas, eq(personas.id, documentVersions.personaId))
            .where(and(eq(documentVersions.id, id), eq(personas.userId, userId)));

          if (!version) return undefined;

          return { kind: version.kind, source: 'version' as const, version };
        }, Effect.orDie),

        toSend: Effect.fn('Documents.toSend')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
        ) {
          yield* owned.findOwned(userId, personaId);

          const toSendKind = (kind: DocumentKind) =>
            Effect.gen(function* () {
              const found = yield* sourceOf(db, personaId, applicationId, kind);

              if (found.source === 'fork')
                return { kind, source: 'fork' as const, fork: found.fork };

              if (found.source === 'none') return { kind, source: 'none' as const };

              const frozen = yield* frozenAs(db, personaId, kind, found.text);

              return {
                kind,
                source: 'draft' as const,
                personaId,
                versionNumber: frozen.number,
                unchanged: frozen.unchanged,
              };
            });

          return yield* Effect.forEach(DOCUMENT_KINDS, toSendKind);
        }),

        textsFor: Effect.fn('Documents.textsFor')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
        ) {
          yield* owned.findOwned(userId, personaId);

          const textOf = (kind: DocumentKind) =>
            Effect.gen(function* () {
              // The text and its Suggestions in one statement, so `fits` compares one moment.
              const [fork] = yield* db
                .select({ text: documentForks.text, suggestions: pendingSuggestionsOf })
                .from(documentForks)
                .where(namedFork(personaId, applicationId, kind))
                .pipe(Effect.orDie);

              if (fork) {
                const pending = fork.suggestions.map((suggestion) => ({
                  ...suggestion,
                  fits: fitsOnce(fork.text, suggestion.passage),
                }));

                return {
                  source: 'fork',
                  text: fork.text,
                  suggestions: pending,
                  pendingSuggestions: pending.length,
                } satisfies ApplicationText;
              }

              const draft = yield* draftSource(db, personaId, kind);

              if (draft.source === 'none') return NO_TEXT;

              return { ...NO_TEXT, source: 'draft', text: draft.text } satisfies ApplicationText;
            });

          const resume = yield* textOf('resume');
          const coverLetter = yield* textOf('cover-letter');

          return { resume, 'cover-letter': coverLetter };
        }),

        getFork: Effect.fn('Documents.getFork')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
        ) {
          yield* forks.owner(userId, personaId);

          const fork = yield* findFork(db, personaId, applicationId, kind);

          if (!fork) return yield* new ForkNotFound();

          return fork;
        }),

        tailor: Effect.fn('Documents.tailor')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
        ) {
          yield* owned.findOwned(userId, personaId);

          const tailored = yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* lockVersions(tx, userId);

                // The Application is the user's (applications checks it), so every Fork filed
                // under it, a stray's included, is of one of the user's Personas.
                const lockFork = forks.lockApplication(tx, userId, applicationId, [kind]);

                const [existing] = yield* lockFork;

                if (existing?.personaId === personaId) {
                  return { fork: existing.fork, tailored: false };
                }

                const version = yield* freezeDraft(tx, userId, personaId, kind, null);

                // Nothing was written: a stray stays until a tailoring replaces it.
                if (!version) return undefined;

                const insertFork = tx
                  .insert(documentForks)
                  .values({
                    applicationId,
                    personaId,
                    versionId: version.id,
                    kind,
                    text: version.text,
                    revision: 1,
                  })
                  .onConflictDoNothing()
                  .returning(forkColumns)
                  .pipe(Effect.orDie);

                // A stray, left by a Persona change racing a tailoring: the new Fork replaces it,
                // its Suggestions expired (ADR-0124).
                // Stryker disable next-line ArrayDeclaration: ending none leaves the stray, so the insert conflicts with it and the re-lock below finds and ends the same stray before inserting again, to the same result
                if (existing) yield* forks.end(tx, [existing], 'delete');

                // A tailoring at once inserts first: this one waits for it to commit, then reads
                // what it left. Postgres re-reads committed rows for the select that follows.
                const [created] = yield* insertFork;

                if (created) return { fork: created, tailored: true };

                const [raced] = yield* lockFork;

                // A tailoring of this Persona: both answer its Fork.
                if (raced?.personaId === personaId) return { fork: raced.fork, tailored: false };

                // A tailoring of the Persona before a change, which committed a stray: replace it.
                if (raced) yield* forks.end(tx, [raced], 'delete');

                const [replaced] = yield* insertFork;

                // Stryker disable next-line BlockStatement: unreachable, as every tailoring holds the user's Versions lock, so no other Fork can be inserted between this transaction's lock and its insert
                if (!replaced) {
                  // Stryker disable next-line StringLiteral: unreachable, as above, so the message is never used
                  return yield* Effect.die(new Error('tailorings at once left no Fork to answer'));
                }

                return { fork: replaced, tailored: true };
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));

          if (!tailored) return yield* new DocumentEmpty();

          return tailored;
        }),

        putFork: Effect.fn('Documents.putFork')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
          draft: PutDocument,
        ) {
          yield* forks.owner(userId, personaId);

          // One statement that checks the revision and that it isn't sent as it writes, as a
          // draft's save does: one waiting on a send's lock finds it marked.
          const [saved] = yield* db
            .update(documentForks)
            .set({ text: draft.text, revision: sql`${documentForks.revision} + 1` })
            .where(
              and(
                namedFork(personaId, applicationId, kind),
                eq(documentForks.revision, draft.revision),
                isNull(documentForks.sentAt),
              ),
            )
            .returning(forkColumns)
            .pipe(Effect.orDie);

          if (saved) return saved;

          const stored = yield* findFork(db, personaId, applicationId, kind);

          if (!stored) return yield* new ForkNotFound();

          if (stored.sentAt) return yield* new ForkSent();

          return yield* new DraftChanged();
        }),

        discardFork: Effect.fn('Documents.discardFork')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
          kind: DocumentKind,
        ) {
          // The Fork's row first, so a new Suggestion on it waits, or this waits for it, and its
          // Suggestions expire with it (ADR-0124).
          yield* forks.change(userId, personaId, applicationId, kind, (tx, fork) =>
            forks.end(tx, [{ personaId, fork }], 'delete'),
          );
        }),

        hasForks: Effect.fn('Documents.hasForks')(function* (
          userId: string,
          personaId: string,
          applicationId: string,
        ) {
          // Stryker disable ObjectLiteral: only whether a row comes back is read, and selecting no columns still returns the row
          const [fork] = yield* db
            .select({ id: documentForks.id })
            .from(documentForks)
            .innerJoin(personas, eq(personas.id, documentForks.personaId))
            .where(
              and(
                eq(documentForks.applicationId, applicationId),
                eq(documentForks.personaId, personaId),
                eq(personas.userId, userId),
              ),
            )
            .limit(1)
            .pipe(Effect.orDie);

          // Stryker restore ObjectLiteral
          return fork !== undefined;
        }),

        forkKinds: Effect.fn('Documents.forkKinds')(function* (
          userId: string,
          owners: ReadonlyArray<{ readonly personaId: string; readonly applicationId: string }>,
        ) {
          const kinds = new Map<string, Set<DocumentKind>>();

          if (owners.length === 0) return kinds;

          const personaOf = new Map(owners.map((owner) => [owner.applicationId, owner.personaId]));

          const rows = yield* db
            .select({
              applicationId: documentForks.applicationId,
              personaId: documentForks.personaId,
              kind: documentForks.kind,
            })
            .from(documentForks)
            .innerJoin(personas, eq(personas.id, documentForks.personaId))
            .where(
              and(
                inArray(documentForks.applicationId, [...personaOf.keys()]),
                eq(personas.userId, userId),
              ),
            )
            .pipe(Effect.orDie);

          // A Fork of another Persona than its Application's is a stray: it doesn't count.
          for (const row of rows) {
            if (personaOf.get(row.applicationId) !== row.personaId) continue;

            const found = kinds.get(row.applicationId) ?? new Set<DocumentKind>();

            found.add(row.kind);
            kinds.set(row.applicationId, found);
          }

          return kinds;
        }),

        deleteForks: Effect.fn('Documents.deleteForks')(function* (
          userId: string,
          applicationId: string,
        ) {
          yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                const locked = yield* forks.lockApplication(tx, userId, applicationId);

                yield* forks.end(tx, locked, 'delete');
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));
        }),
      });
    }),
  ).pipe(Layer.provide(ForkLifecycle.layer));
}
