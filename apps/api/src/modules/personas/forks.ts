// The Fork helpers personas' services share (ADR-0092): `documents.ts`, which owns Forks, and
// `suggestions.ts`, whose Suggestions hang off them, both find a Fork through these, so whose a
// Fork is is decided in one place. Internal to personas: not exported from index.ts.
import { and, eq } from 'drizzle-orm';
import { Effect } from 'effect';
import { ForkNotFound, type DocumentKind } from '@roundtable/contract';
import type { Personas } from './personas.js';
import { documentForks } from './schema.js';

/** A Fork's columns, as the contract's `Fork` names them. */
export const forkColumns = {
  id: documentForks.id,
  applicationId: documentForks.applicationId,
  kind: documentForks.kind,
  versionId: documentForks.versionId,
  text: documentForks.text,
  revision: documentForks.revision,
  sentAt: documentForks.sentAt,
  updatedAt: documentForks.updatedAt,
};

/** Application `applicationId`'s Fork of `kind`, strays included. */
export const forkOf = (applicationId: string, kind: DocumentKind) =>
  and(eq(documentForks.applicationId, applicationId), eq(documentForks.kind, kind));

/**
 * Application `applicationId`'s Fork of `kind` of Persona `personaId`, its Application's: a stray,
 * of another Persona, isn't it (ADR-0092).
 */
export const namedFork = (personaId: string, applicationId: string, kind: DocumentKind) =>
  and(forkOf(applicationId, kind), eq(documentForks.personaId, personaId));

/**
 * Checks Persona `personaId` is the user's, through `personas`, as a Fork's owner: one that isn't
 * has none, so it's `ForkNotFound`.
 */
export const forkOwner = (personas: Personas['Service'], userId: string, personaId: string) =>
  personas
    .findOwned(userId, personaId)
    .pipe(Effect.catchTag('PersonaNotFound', () => Effect.fail(new ForkNotFound())));
