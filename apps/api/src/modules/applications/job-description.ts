// An Application's Job description (GLOSSARY.md): the posting's text the user pasted, kept on its
// own column and read only here, so the Application's list and answers never carry it. Each
// function is one query filtered on the Application's id and its user, as every query is: a
// missing or another user's Application is the same `ApplicationNotFound`. The Connector will read
// it through `readJobDescription`, exported from ./index.ts when it needs it.
import { and, eq } from 'drizzle-orm';
import { Effect } from 'effect';
import { ApplicationNotFound, type JobDescription } from '@roundtable/contract';
import type { Database } from '../../platform/database/effect.js';
import { applications } from './schema.js';

const ownedBy = (userId: string, id: string) =>
  and(eq(applications.id, id), eq(applications.userId, userId));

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
