// What the Connector reads of Applications (ADR-0096): only saved ones, the ones a Fork can still be
// tailored for and Suggestions made on. Each function is one query filtered on the user, as every
// query is; the connector module calls them through ./index.ts and asks personas for the rest.
import { and, desc, eq, sql } from 'drizzle-orm';
import { Effect } from 'effect';
import { ApplicationNotFound } from '@roundtable/contract';
import type { Database } from '../../platform/database/effect.js';
import { ownedBy } from './owned-by.js';
import { applications } from './schema.js';

/** A saved Application, as the Connector's `list_applications` starts from it. */
export interface SavedApplication {
  readonly id: string;
  readonly company: string;
  readonly jobTitle: string;
  readonly jobUrl: string | null;
  /** Its Persona, whose Documents its Forks are tailored from; null for none. */
  readonly personaId: string | null;
  readonly hasJobDescription: boolean;
}

/** A saved Application with its Job description, for `get_application`. */
export interface SavedApplicationWithJob extends Omit<SavedApplication, 'hasJobDescription'> {
  /** The posting's text as the user or their Claude saved it, or null for none. */
  readonly jobDescription: string | null;
  /** Whether the user's Claude saved it (ADR-0129); false for none. */
  readonly jobDescriptionByClaude: boolean;
}

const columns = {
  id: applications.id,
  company: applications.company,
  jobTitle: applications.jobTitle,
  jobUrl: applications.jobUrl,
  personaId: applications.personaId,
};

/** User `userId`'s saved Applications, most recently updated first, as the app lists them. */
export const savedApplications = (
  db: Database['Service'],
  userId: string,
): Effect.Effect<readonly SavedApplication[]> =>
  db
    .select({
      ...columns,
      hasJobDescription: sql<boolean>`${applications.jobDescription} is not null`,
    })
    .from(applications)
    .where(and(eq(applications.userId, userId), eq(applications.status, 'saved')))
    .orderBy(desc(applications.updatedAt))
    .pipe(Effect.orDie);

/**
 * User `userId`'s Application `id` with its Job description, if it's saved. A missing one,
 * another user's and one that isn't saved are all `ApplicationNotFound`: the Connector reads only
 * saved Applications.
 */
export const savedApplication = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<SavedApplicationWithJob, ApplicationNotFound> =>
  Effect.gen(function* () {
    const [application] = yield* db
      .select({
        ...columns,
        jobDescription: applications.jobDescription,
        jobDescriptionByClaude: applications.jobDescriptionByClaude,
      })
      .from(applications)
      .where(and(ownedBy(userId, id), eq(applications.status, 'saved')))
      .pipe(Effect.orDie);

    if (!application) return yield* new ApplicationNotFound();

    return application;
  });
