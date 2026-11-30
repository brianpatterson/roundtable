import { and, eq, sql } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  DraftChanged,
  PersonaNotFound,
  type Document,
  type DocumentKind,
  type PutDocument,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { Personas } from './personas.js';
import { documents } from './schema.js';

/**
 * A Persona's Documents (GLOSSARY.md): its resume and cover letter, each a draft saved as the next
 * revision only if it's still at the one the save was edited from. Whose they are is the Persona's:
 * every method checks it through `Personas.findOwned`, so another user's Persona, or a missing one,
 * is `PersonaNotFound`. Archived Personas' Documents are read and written all the same. Database
 * failures are defects: a 500, reported.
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
  }
>()('roundtable/Documents') {
  static readonly layer = Layer.effect(
    Documents,
    Effect.gen(function* () {
      const db = yield* Database;
      const personas = yield* Personas;

      const columns = {
        personaId: documents.personaId,
        kind: documents.kind,
        text: documents.text,
        revision: documents.revision,
        updatedAt: documents.updatedAt,
      };

      const named = (personaId: string, kind: DocumentKind) =>
        and(eq(documents.personaId, personaId), eq(documents.kind, kind));

      return Documents.of({
        get: Effect.fn('Documents.get')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
        ) {
          yield* personas.findOwned(userId, personaId);

          const [stored] = yield* db
            .select(columns)
            .from(documents)
            .where(named(personaId, kind))
            .pipe(Effect.orDie);

          return stored ?? { personaId, kind, text: '', revision: 0, updatedAt: null };
        }),

        put: Effect.fn('Documents.put')(function* (
          userId: string,
          personaId: string,
          kind: DocumentKind,
          draft: PutDocument,
        ) {
          yield* personas.findOwned(userId, personaId);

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
                  .where(and(named(personaId, kind), eq(documents.revision, draft.revision)))
                  .returning(columns)
                  .pipe(Effect.orDie);

          if (!saved) return yield* new DraftChanged();

          return saved;
        }),
      });
    }),
  );
}
