// An Application's Job description (GLOSSARY.md): the posting's text the user, or their Claude
// (ADR-0129), saved, kept on its own column, so the Application's list and answers never carry it:
// they select `applicationColumns` (./handlers.ts), which leaves it out. It's saved only here, and
// read here and by Fork access's `find` (./fork-access.ts), which selects it on every Fork route for
// `forkToSuggest` to return what a quote is checked against: that's how the Connector's `suggest`
// reads it with the Application's Fork. Whether Claude saved it (`job_description_by_claude`) is
// set only here: true by `saveJobDescriptionByClaude`, false by the user's `saveJobDescription`.
// Each function is one query filtered on the Application's id and its user, as every query is
// (apart from the read that explains a refusal, a second such query): a missing or another user's
// Application is the same `ApplicationNotFound`.
import { and, eq, isNull } from 'drizzle-orm';
import { Effect, ErrorReporter, Schema } from 'effect';
import { ApplicationNotFound, type JobDescription } from '@roundtable/contract';
import type { Database } from '../../platform/database/effect.js';
import { ownedBy } from './owned-by.js';
import { applications } from './schema.js';

/** What every answer selects: the text, and whether Claude saved it. */
const columns = {
  text: applications.jobDescription,
  savedByClaude: applications.jobDescriptionByClaude,
};

/** User `userId`'s Application `id`'s Job description, or null for none. */
export const readJobDescription = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<JobDescription, ApplicationNotFound> =>
  Effect.gen(function* () {
    const [row] = yield* db
      .select(columns)
      .from(applications)
      .where(ownedBy(userId, id))
      .pipe(Effect.orDie);

    if (!row) return yield* new ApplicationNotFound();

    return row;
  });

/**
 * Replaces user `userId`'s Application `id`'s Job description with `text`, already trimmed by the
 * contract: empty stores none. Either way it's the user's now, not Claude's. The update always
 * moves the Application's `updatedAt` (its `$onUpdate`), even when the text is the same, so it goes
 * to the top of the list.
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
      .set({ jobDescription: text === '' ? null : text, jobDescriptionByClaude: false })
      .where(ownedBy(userId, id))
      .returning(columns)
      .pipe(Effect.orDie);

    if (!row) return yield* new ApplicationNotFound();

    return row;
  });

/** The Application already has a Job description, the user's or Claude's: nothing changed. */
export class JobDescriptionAlreadySaved extends Schema.TaggedError<
  JobDescriptionAlreadySaved,
  { readonly brand: unique symbol }
>()('JobDescriptionAlreadySaved', {}) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The write found a Job description, or a status, that the read after it no longer did: the user
 * changed the Application in between. Nothing changed; trying again settles it.
 */
export class JobDescriptionChanged extends Schema.TaggedError<
  JobDescriptionChanged,
  { readonly brand: unique symbol }
>()('JobDescriptionChanged', {}) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * Saves `text` (trimmed, not blank, within `MAX_JOB_DESCRIPTION`: the caller decodes it) as user
 * `userId`'s Application `id`'s Job description for the Connector's `save_job_description`
 * (ADR-0129), marked as saved by Claude. It only fills a blank: one `update`, matching the user,
 * the id, `saved` status and no Job description, so a race can never overwrite one. It moves
 * `updatedAt` as the user's own save does.
 *
 * When nothing matched, a read of the same Application, filtered on the user too, explains why:
 * missing, another user's or not saved is `ApplicationNotFound`; a Job description there is
 * `JobDescriptionAlreadySaved`; neither (the user cleared it, or moved it back to saved, in
 * between) is `JobDescriptionChanged`.
 */
export const saveJobDescriptionByClaude = (
  db: Database['Service'],
  userId: string,
  id: string,
  text: string,
): Effect.Effect<
  JobDescription,
  ApplicationNotFound | JobDescriptionAlreadySaved | JobDescriptionChanged
> =>
  Effect.gen(function* () {
    const [row] = yield* db
      .update(applications)
      .set({ jobDescription: text, jobDescriptionByClaude: true })
      .where(
        and(
          ownedBy(userId, id),
          eq(applications.status, 'saved'),
          isNull(applications.jobDescription),
        ),
      )
      .returning(columns)
      .pipe(Effect.orDie);

    if (row) return row;

    const [found] = yield* db
      .select({ status: applications.status, text: applications.jobDescription })
      .from(applications)
      .where(ownedBy(userId, id))
      .pipe(Effect.orDie);

    if (!found || found.status !== 'saved') return yield* new ApplicationNotFound();

    if (found.text !== null) return yield* new JobDescriptionAlreadySaved();

    return yield* new JobDescriptionChanged();
  });
