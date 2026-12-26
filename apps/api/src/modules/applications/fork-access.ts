// Fork access: whether the signed-in user may be asked about an Application's Fork (GLOSSARY.md),
// and what personas needs to be asked. The Fork and Suggestion routes, and the Connector's
// `suggest` (through ./index.ts), resolve an Application here before they call personas, so
// personas is only ever asked about a Fork applications has vouched for. Each function is one
// query filtered on the Application's id and its user, as every query is: a missing or another
// user's Application is the same `ApplicationNotFound`, and personas is never asked. It only
// resolves: the caller asks personas, so no transaction spans two modules (ADR-0044).
//
// The rules, by what the caller means to do:
// - read (`forkToRead`): any status; no Persona is `ForkNotFound`.
// - change (`forkToChange`): `saved`, or `ApplicationSent`; no Persona is `ForkNotFound`.
// - tailor (`forkToTailor`): as a change, but no Persona is `ApplicationHasNoPersona`, as there's
//   nothing to tailor from.
// - make Suggestions (`forkToSuggest`): as a change, with what a quote is checked against: the
//   Application's Job description, if the user saved it (ADR-0129).
//
// The Connector's reads of saved Applications, listed and one by one, are in ./connector-reads.ts.
import { Effect } from 'effect';
import {
  ApplicationHasNoPersona,
  ApplicationNotFound,
  ApplicationSent,
  ForkNotFound,
  type ApplicationStatus,
} from '@roundtable/contract';
import type { Database } from '../../platform/database/effect.js';
import { ownedBy } from './owned-by.js';
import { applications } from './schema.js';

/** An Application's Fork as personas' `Documents` and `Suggestions` take it. */
export interface ForkOwner {
  readonly userId: string;
  /** The Application's Persona, whose Forks personas files the Application's under. */
  readonly personaId: string;
  readonly applicationId: string;
}

/** A Fork to make Suggestions on, with what `Suggestions.create` checks a `jobQuote` against. */
export interface ForkToSuggest extends ForkOwner {
  /**
   * What a quote is checked against (ADR-0129): the Application's Job description if the user
   * saved it, else null, for none or one their Claude saved, which proves nothing.
   */
  readonly quotable: string | null;
}

interface Found {
  readonly status: ApplicationStatus;
  readonly personaId: string | null;
  readonly jobDescription: string | null;
  readonly jobDescriptionByClaude: boolean;
}

/**
 * User `userId`'s Application `id`'s status, Persona and Job description, or
 * `ApplicationNotFound`. Every rule below starts here, so the lookup is written once.
 */
const find = (db: Database['Service'], userId: string, id: string) =>
  Effect.gen(function* () {
    const [application] = yield* db
      .select({
        status: applications.status,
        personaId: applications.personaId,
        jobDescription: applications.jobDescription,
        jobDescriptionByClaude: applications.jobDescriptionByClaude,
      })
      .from(applications)
      .where(ownedBy(userId, id))
      .pipe(Effect.orDie);

    if (!application) return yield* new ApplicationNotFound();

    return application;
  });

/** `ApplicationSent` unless `application` is saved. */
const saved = (application: Found) =>
  application.status === 'saved' ? Effect.void : Effect.fail(new ApplicationSent());

/** User `userId`'s Application `id`'s Fork, to read: the Application in any status. */
export const forkToRead = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<ForkOwner, ApplicationNotFound | ForkNotFound> =>
  Effect.gen(function* () {
    const { personaId } = yield* find(db, userId, id);

    if (personaId === null) return yield* new ForkNotFound();

    return { userId, personaId, applicationId: id };
  });

/** User `userId`'s Application `id`'s Fork, to edit, discard or decide a Suggestion on. */
export const forkToChange = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<ForkOwner, ApplicationNotFound | ApplicationSent | ForkNotFound> =>
  Effect.gen(function* () {
    const application = yield* find(db, userId, id);

    yield* saved(application);

    if (application.personaId === null) return yield* new ForkNotFound();

    return { userId, personaId: application.personaId, applicationId: id };
  });

/** User `userId`'s Application `id`'s Fork, to tailor: it needs a Persona to tailor from. */
export const forkToTailor = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<ForkOwner, ApplicationNotFound | ApplicationSent | ApplicationHasNoPersona> =>
  Effect.gen(function* () {
    const application = yield* find(db, userId, id);

    yield* saved(application);

    if (application.personaId === null) return yield* new ApplicationHasNoPersona();

    return { userId, personaId: application.personaId, applicationId: id };
  });

/**
 * User `userId`'s Application `id`'s Fork, to make Suggestions on (the Connector's `suggest`), as
 * for a change, with what a quote is checked against (`quotable`): what personas'
 * `Suggestions.create` takes. Whether the Fork exists is personas' to answer.
 */
export const forkToSuggest = (
  db: Database['Service'],
  userId: string,
  id: string,
): Effect.Effect<ForkToSuggest, ApplicationNotFound | ApplicationSent | ForkNotFound> =>
  Effect.gen(function* () {
    const application = yield* find(db, userId, id);

    yield* saved(application);

    if (application.personaId === null) return yield* new ForkNotFound();

    return {
      userId,
      personaId: application.personaId,
      applicationId: id,
      quotable: application.jobDescriptionByClaude ? null : application.jobDescription,
    };
  });
