import { useQuery } from '@tanstack/react-query';
import type { DocumentKind } from '@roundtable/contract';
import { api } from '../../shared/api';
import { isVersionNotFound } from './errors';

// The personas module's server state. Its query keys start with 'personas', so no other module's
// cache entries collide with them.
export const personasQueryKey = ['personas'] as const;

/** Every Skill of the user's, archived ones included, in the API's order (by name). */
export const skillsQueryKey = [...personasQueryKey, 'skills'] as const;

/** Every Persona of the user's, archived ones included, in the API's order (by name). */
export const personaListQueryKey = [...personasQueryKey, 'list'] as const;

/**
 * A Persona's Document of `kind`: its draft. Saving it updates this entry; something that changes
 * the draft another way (Copy to draft) sets it to the draft the API answers with, so the editor
 * opens from the new text rather than the old.
 */
export const documentQueryKey = (personaId: string, kind: DocumentKind) =>
  [...personasQueryKey, 'documents', personaId, kind] as const;

/**
 * A Persona's Document of `kind`: its Versions, newest first, without their text. Saving a
 * Version invalidates it.
 */
export const versionsQueryKey = (personaId: string, kind: DocumentKind) =>
  [...personasQueryKey, 'document-versions', personaId, kind] as const;

/** One Version, with its text. Versions never change, so it's read once. */
export const versionQueryKey = (id: string) => [...personasQueryKey, 'versions', id] as const;

/**
 * The skill library: every Skill of the user's, archived ones included, by name ignoring case.
 * The one place the browser asks for it, so a Skill added, renamed or archived on the Skills page
 * shows the same everywhere that names it (prep tasks pick from it).
 */
export function useSkills() {
  return useQuery({ queryKey: skillsQueryKey, queryFn: api.listSkills });
}

/**
 * Every Persona of the user's, archived ones included, by name ignoring case, each with its
 * `skillIds`. The one place the browser asks for them: a Persona's own page finds it here (there's
 * no `GET /api/personas/:id`), and other modules read Personas through this rather than the API.
 */
export function usePersonas() {
  return useQuery({ queryKey: personaListQueryKey, queryFn: api.listPersonas });
}

/**
 * Persona `personaId`'s Document of `kind`: the empty draft at revision 0 if it was never saved.
 * Asks only when `enabled` (the id and kind could be real), and never again on its own: the
 * editor holds the text being written, so it reads the draft again only when told to.
 */
export function useDocument(personaId: string, kind: DocumentKind, enabled: boolean) {
  return useQuery({
    queryKey: documentQueryKey(personaId, kind),
    queryFn: () => api.getDocument(personaId, kind),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}

/** Persona `personaId`'s Document of `kind`: its Versions, newest first, without their text. */
export function useVersions(personaId: string, kind: DocumentKind) {
  return useQuery({
    queryKey: versionsQueryKey(personaId, kind),
    queryFn: () => api.listVersions(personaId, kind),
  });
}

/**
 * The Version `id`, with its text, or null if the user has none with that id: a missing Version
 * and another user's both answer `VersionNotFound`, and it's an answer, not a failure, so nothing
 * retries it. A Version never changes, so it's read once.
 */
async function getVersion(id: string) {
  try {
    return await api.getVersion(id);
  } catch (error) {
    if (error instanceof Error && isVersionNotFound(error)) return null;

    throw error;
  }
}

/**
 * The Version `id` (null if it isn't the user's): the one place the browser asks for one, so
 * other modules (an Application's sent Documents) read Versions through this rather than the API.
 * Asks only when `enabled` (the id could be real).
 */
export function useVersion(id: string, enabled = true) {
  return useQuery({
    queryKey: versionQueryKey(id),
    queryFn: () => getVersion(id),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}
