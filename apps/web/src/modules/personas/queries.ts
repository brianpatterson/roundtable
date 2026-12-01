import { useQuery } from '@tanstack/react-query';
import type { DocumentKind } from '@roundtable/contract';
import { api } from '../../shared/api';

// The personas module's server state. Its query keys start with 'personas', so no other module's
// cache entries collide with them.
export const personasQueryKey = ['personas'] as const;

/** Every Skill of the user's, archived ones included, in the API's order (by name). */
export const skillsQueryKey = [...personasQueryKey, 'skills'] as const;

/** Every Persona of the user's, archived ones included, in the API's order (by name). */
export const personaListQueryKey = [...personasQueryKey, 'list'] as const;

/**
 * A Persona's Document of `kind`: its draft. Saving it updates this entry; something that changes
 * the draft another way (Copy to draft) invalidates it.
 */
export const documentQueryKey = (personaId: string, kind: DocumentKind) =>
  [...personasQueryKey, 'documents', personaId, kind] as const;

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
