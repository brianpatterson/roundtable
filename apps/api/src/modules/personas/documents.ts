import { and, desc, eq, sql } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  DocumentEmpty,
  DraftChanged,
  PersonaNotFound,
  VersionNotFound,
  type CreateVersion,
  type Document,
  type DocumentKind,
  type PutDocument,
  type Version,
  type VersionSummary,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import type { Transaction } from './library.js';
import { Personas } from './personas.js';
import { documentVersions, documents, personas } from './schema.js';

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

const namedDocument = (personaId: string, kind: DocumentKind) =>
  and(eq(documents.personaId, personaId), eq(documents.kind, kind));

const versionsOf = (personaId: string, kind: DocumentKind) =>
  and(eq(documentVersions.personaId, personaId), eq(documentVersions.kind, kind));

/**
 * Freezes the draft of Persona `personaId`'s Document `kind` as a Version (GLOSSARY.md), in `tx`:
 * the Document's latest Version if the draft's text equals it (unchanged, its label too), otherwise
 * a new one, numbered one more than the latest (1 for the first) and labeled `label`. An empty
 * draft, never written or `""`, is `null`, and nothing is created: a caller that freezes several
 * Documents skips it, and the endpoint answers `DocumentEmpty`.
 *
 * It holds the Document's row `for update` until `tx` ends, so a save of the draft or another
 * freeze waits for it: two freezes at once number distinct, consecutive Versions, and the unique
 * index on `(persona_id, kind, number)` refuses anything else. Whose Persona it is is the caller's
 * to check first.
 */
export const freezeDraft = (
  tx: Transaction,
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

    const [latest] = yield* tx
      .select(versionColumns)
      .from(documentVersions)
      .where(versionsOf(personaId, kind))
      .orderBy(desc(documentVersions.number))
      .limit(1)
      .pipe(Effect.orDie);

    if (latest && latest.text === draft.text) return latest;

    const [created] = yield* tx
      .insert(documentVersions)
      .values({ personaId, kind, number: (latest?.number ?? 0) + 1, label, text: draft.text })
      .returning(versionColumns)
      .pipe(Effect.orDie);

    if (!created) return yield* Effect.die(new Error('insert returned no row'));

    return created;
  });

/** The Versions an Application is sent with: their ids, `null` for an empty Document. */
export interface SentVersions {
  readonly resume: string | null;
  readonly coverLetter: string | null;
}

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
     * Freezes the draft as a Version (`freezeDraft`); a blank label is none. An empty draft is
     * `DocumentEmpty`.
     */
    readonly createVersion: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
      version: CreateVersion,
    ) => Effect.Effect<Version, PersonaNotFound | DocumentEmpty>;
    /** The Document's Versions, newest first, without their text. */
    readonly listVersions: (
      userId: string,
      personaId: string,
      kind: DocumentKind,
    ) => Effect.Effect<readonly VersionSummary[], PersonaNotFound>;
    /** The user's Version `id`, with its text; another user's, or a missing one, is not found. */
    readonly getVersion: (userId: string, id: string) => Effect.Effect<Version, VersionNotFound>;
    /**
     * Freezes the resume and the cover letter of the user's Persona `personaId` (archived or not)
     * for an Application being sent, in one transaction: each `freezeDraft`, unlabeled. Answers the
     * two Versions' ids, `null` for an empty draft, which freezes nothing.
     */
    readonly freezeForSend: (
      userId: string,
      personaId: string,
    ) => Effect.Effect<SentVersions, PersonaNotFound>;
  }
>()('roundtable/Documents') {
  static readonly layer = Layer.effect(
    Documents,
    Effect.gen(function* () {
      const db = yield* Database;
      const owned = yield* Personas;

      const columns = {
        personaId: documents.personaId,
        kind: documents.kind,
        text: documents.text,
        revision: documents.revision,
        updatedAt: documents.updatedAt,
      };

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

          // Each save is one statement that checks the revision as it writes: a row exists only
          // from revision 1, so revision 0 is an insert that a stored row refuses, and any other is
          // an update of the row at that revision. Postgres makes a second save from the same
          // revision wait for the first, then finds no row still at it.
          const [saved] =
            draft.revision === 0
              ? yield* db
                  .insert(documents)
                  .values({ personaId, kind, text: draft.text, revision: 1 })
                  .onConflictDoNothing()
                  .returning(columns)
                  .pipe(Effect.orDie)
              : yield* db
                  .update(documents)
                  .set({ text: draft.text, revision: sql`${documents.revision} + 1` })
                  .where(
                    and(namedDocument(personaId, kind), eq(documents.revision, draft.revision)),
                  )
                  .returning(columns)
                  .pipe(Effect.orDie);

          if (!saved) return yield* new DraftChanged();

          return saved;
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
            .transaction((tx) => freezeDraft(tx, personaId, kind, label))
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
        ) {
          yield* owned.findOwned(userId, personaId);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                const resume = yield* freezeDraft(tx, personaId, 'resume', null);
                const coverLetter = yield* freezeDraft(tx, personaId, 'cover-letter', null);

                return { resume: resume?.id ?? null, coverLetter: coverLetter?.id ?? null };
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));
        }),
      });
    }),
  );
}
