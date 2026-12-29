// Sending an Application (GLOSSARY.md, ADR-0092): moving it out of `saved`, and back. Personas
// writes first (marks its Forks sent and freezes its Persona's drafts, or unmarks them) and
// applications records second, because no transaction spans two modules (ADR-0044): a send or a
// move back to saved that fails between the two is finished by repeating it. create and update
// call this module for what a send freezes and records; listDocuments for what an Application
// sends or sent. Only the handlers use it: it isn't part of the module's interface.
import { sql } from 'drizzle-orm';
import { Effect } from 'effect';
import {
  ApplicationHasForks,
  ApplicationNotFound,
  DOCUMENT_KINDS,
  PersonaArchived,
  type ApplicationDocument,
  type ApplicationStatus,
  type DocumentKind,
} from '@roundtable/contract';
import type { Database } from '../../platform/database/effect.js';
import type { Documents, OwnedPersona as Persona } from '../personas/index.js';
import { ownedBy } from './owned-by.js';
import { applications } from './schema.js';

/** What sending needs: the Effect `Database`, personas' `Documents`, and the signed-in user. */
export interface Sender {
  readonly db: Database['Service'];
  readonly documents: Documents['Service'];
  readonly userId: string;
}

/** A change to an Application's status or Persona, as a create or an update asks for it. */
export interface Change {
  /** The status it moves to; undefined leaves it as it is. */
  readonly status: ApplicationStatus | undefined;
  /** The Persona it picks; `null` clears it, undefined leaves it as it is. */
  readonly personaId: string | null | undefined;
  /** The Persona `personaId` names, found as the user's; undefined when it names none. */
  readonly picked: Persona | undefined;
  /** When the user says it was sent (ADR-0130); undefined for now. Only on a send. */
  readonly appliedAt?: Date | undefined;
}

/** The Versions (or Forks) an Application is sent with, as its columns record them. */
interface SentColumns {
  readonly sentResumeId: string | null;
  readonly sentCoverLetterId: string | null;
}

/** What a send froze before the transaction: its Versions, and the Persona they're from. */
export interface Frozen {
  readonly personaId: string | null;
  readonly columns: SentColumns;
}

/** The part of the Application's row the transaction holds, as it reads it there. */
export interface Locked {
  readonly status: ApplicationStatus;
  readonly personaId: string | null;
}

/** Any status but `saved` is sent. */
const sends = (status: ApplicationStatus | undefined) => status !== undefined && status !== 'saved';

/**
 * Fails with `PersonaArchived` if the `picked` Persona is archived, unless it's the one the
 * Application has already (`current`): that one stays, even if it was archived since. Only a newly
 * picked Persona must be active.
 */
const checkPicked = (picked: Persona | undefined, current: string | null) =>
  picked === undefined || picked.archivedAt === null || picked.id === current
    ? Effect.void
    : Effect.fail(new PersonaArchived());

/**
 * What the Application `id` is sent with: its Forks, marked sent, and its Persona's Documents frozen
 * for each kind without one, through personas' `Documents.freezeForSend`; none without a Persona.
 */
const freeze = (sender: Sender, id: string, personaId: string | null) =>
  Effect.gen(function* () {
    // Stryker disable next-line ObjectLiteral: a row it's sent from holds no Versions (created without them, cleared when moved back to saved), so leaving the columns out records the same nulls
    if (personaId === null) return { sentResumeId: null, sentCoverLetterId: null };

    const frozen = yield* sender.documents.freezeForSend(sender.userId, personaId, id);

    return { sentResumeId: frozen.resume, sentCoverLetterId: frozen.coverLetter };
  });

/**
 * The columns a new Application `id` is inserted with, for its status and the `picked` Persona,
 * which must be active: a saved one isn't sent (no applied date); any other status was sent now
 * (applied_at's default), with its Persona's Documents frozen. Its id is chosen before it's
 * inserted, so it can be sent first: it has no Forks yet.
 */
export const sendOnCreate = (
  sender: Sender,
  id: string,
  status: ApplicationStatus | undefined,
  picked: Persona | undefined,
) =>
  Effect.gen(function* () {
    // A new Application has no Persona yet, so an archived one is never the one it keeps.
    yield* checkPicked(picked, null);

    if (status === 'saved') return { appliedAt: null };

    return yield* freeze(sender, id, picked?.id ?? null);
  });

/**
 * Personas' half of an update to the Application `id`, run before the update's transaction: it
 * reads the row once and, if it's there,
 *
 * 1. refuses a change or clearing of its Persona while it has Forks (`ApplicationHasForks`), before
 *    anything is frozen, so a refused change freezes nothing;
 * 2. on a send of a saved one, refuses a newly picked archived Persona (`PersonaArchived`), then
 *    freezes for the Persona it will have, and answers what it froze;
 * 3. on a move back to saved of a sent one, unmarks its Forks. One that reads as saved unmarks
 *    nothing: Forks a failed send marked stay marked, for sending again to record.
 *
 * Answers undefined when it froze nothing. A missing row, or another user's, does nothing: the
 * transaction answers the 404. The transaction is the authority, and checks again against the row
 * it holds (`recordOnUpdate`).
 */
export const prepareUpdate = (sender: Sender, id: string, change: Change) =>
  Effect.gen(function* () {
    if (change.status === undefined && change.personaId === undefined) return undefined;

    const [current] = yield* sender.db
      .select({ status: applications.status, personaId: applications.personaId })
      .from(applications)
      .where(ownedBy(sender.userId, id))
      .pipe(Effect.orDie);

    if (!current) return undefined;

    // A tailoring racing the change can leave a stray, which personas ignores (ADR-0092).
    if (
      change.personaId !== undefined &&
      current.personaId !== null &&
      current.personaId !== change.personaId &&
      (yield* sender.documents.hasForks(sender.userId, current.personaId, id))
    ) {
      return yield* new ApplicationHasForks();
    }

    if (sends(change.status) && current.status === 'saved') {
      yield* checkPicked(change.picked, current.personaId);

      const personaId =
        change.personaId === undefined ? current.personaId : (change.picked?.id ?? null);

      return { personaId, columns: yield* freeze(sender, id, personaId) } satisfies Frozen;
    }

    if (change.status === 'saved' && current.status !== 'saved') {
      yield* sender.documents.unmarkSent(sender.userId, id);
    }

    return undefined;
  });

/**
 * Applications' half of an update, inside its transaction: the columns to record for the `locked`
 * row, which the picked Persona must be allowed for. Back to saved means not sent: no applied date,
 * no Versions. Any other status was sent: one moving out of `saved` gets its applied date now,
 * from Postgres's clock, or the change's `appliedAt` when that's earlier (ADR-0130), and what
 * `prepareUpdate` froze, if it froze for the Persona the row keeps;
 * one already sent keeps both. So a send that lost a race records nothing, its frozen Versions
 * staying unused (ADR-0044 rule 4), and so does one whose Persona changed in between, which froze
 * the wrong Documents. (One read as sent before the transaction but saved again in it froze
 * nothing, so it keeps the none its move back to saved left.)
 */
export const recordOnUpdate = (locked: Locked, change: Change, frozen: Frozen | undefined) =>
  Effect.gen(function* () {
    yield* checkPicked(change.picked, locked.personaId);

    if (change.status === 'saved') {
      return { appliedAt: null, sentResumeId: null, sentCoverLetterId: null };
    }

    if (!sends(change.status)) return {};

    const keeps = change.personaId === undefined ? locked.personaId : change.personaId;

    // The row's own applied date wins: one already sent keeps it, whatever `appliedAt` says.
    const sentAt =
      change.appliedAt === undefined
        ? sql`now()`
        : sql`least(${change.appliedAt.toISOString()}::timestamptz, now())`;

    return {
      appliedAt: sql`coalesce(${applications.appliedAt}, ${sentAt})`,
      ...(locked.status === 'saved' && frozen?.personaId === keeps && frozen.columns),
    };
  });

/**
 * What the Application `id` sends, one entry per kind in `DOCUMENT_KINDS` order, or
 * `ApplicationNotFound`: a saved one, what sending it would record now (personas'
 * `Documents.toSend`), none without a Persona; a sent one, what it recorded, resolved by personas,
 * which knows whether each id is a Fork's or a Version's (ADR-0092).
 */
export const documentsOf = (sender: Sender, id: string) =>
  Effect.gen(function* () {
    const [application] = yield* sender.db
      .select({
        status: applications.status,
        personaId: applications.personaId,
        sentResumeId: applications.sentResumeId,
        sentCoverLetterId: applications.sentCoverLetterId,
      })
      .from(applications)
      .where(ownedBy(sender.userId, id))
      .pipe(Effect.orDie);

    if (!application) return yield* new ApplicationNotFound();

    if (application.status === 'saved') {
      if (application.personaId === null) {
        return DOCUMENT_KINDS.map((kind): ApplicationDocument => ({ kind, source: 'none' }));
      }

      return yield* sender.documents.toSend(sender.userId, application.personaId, id).pipe(
        // The Application's Persona was the user's when it was picked, and Personas are never
        // deleted.
        // Stryker disable next-line StringLiteral: PersonaNotFound can't happen here, and listDocuments doesn't declare it, so one let through is a 500 as the defect is
        Effect.catchTag('PersonaNotFound', Effect.die),
      );
    }

    const recorded = {
      resume: application.sentResumeId,
      'cover-letter': application.sentCoverLetterId,
    } satisfies Record<DocumentKind, string | null>;

    return yield* Effect.forEach(DOCUMENT_KINDS, (kind) =>
      Effect.gen(function* () {
        const sentId = recorded[kind];

        const sent =
          sentId === null ? undefined : yield* sender.documents.findSent(sender.userId, sentId);

        return sent ?? ({ kind, source: 'none' } satisfies ApplicationDocument);
      }),
    );
  });
