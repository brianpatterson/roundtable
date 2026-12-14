// An Application's Job description (GLOSSARY.md): the posting's text the user pasted, kept on its
// own column, so the Application's list and answers never carry it: they select
// `applicationColumns` (./handlers.ts), which leaves it out. It's saved only here, and read here
// and by Fork access's `find` (./fork-access.ts), which selects it on every Fork route for
// `forkToSuggest` to return: that's how the Connector's `suggest` reads it with the Application's
// Fork. Each function is one query filtered on the Application's id and its user, as every query
// is: a missing or another user's Application is the same `ApplicationNotFound`.
import { Effect } from 'effect';
import { ApplicationNotFound, type JobDescription } from '@roundtable/contract';
import type { Database } from '../../platform/database/effect.js';
import { ownedBy } from './owned-by.js';
import { applications } from './schema.js';

/** User `userId`'s Application `id`'s Job description, or null for none. */
export const readJobDescription = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<JobDescription, ApplicationNotFound> =>
  Effect.gen(function* () {
    const [row] = yield* db
      .select({ text: applications.jobDescription })
      .from(applications)
      .where(ownedBy(userId, id))
      .pipe(Effect.orDie);

    if (!row) return yield* new ApplicationNotFound();

    return row;
  });

/**
 * Replaces user `userId`'s Application `id`'s Job description with `text`, already trimmed by the
 * contract: empty stores none. The update always moves the Application's `updatedAt` (its
 * `$onUpdate`), even when the text is the same, so it goes to the top of the list.
 */
export const saveJobDescription = (
  db: Database['Service'],
  userId: string,
  id: string,
  text: string,
): Effect.Effect<JobDescription, ApplicationNotFound> =>
  Effect.gen(function* () {
    const [row] = yield* db
      .update(applications)
      .set({ jobDescription: text === '' ? null : text })
      .where(ownedBy(userId, id))
      .returning({ text: applications.jobDescription })
      .pipe(Effect.orDie);

    if (!row) return yield* new ApplicationNotFound();

    return row;
  });
