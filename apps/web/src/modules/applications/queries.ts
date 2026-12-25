import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import type { ApplicationStatus, DocumentKind } from '@roundtable/contract';
import { api } from '../../shared/api';
import { isApplicationNotFound, isForkNotFound } from './errors';
import { inLocalOrder, inUserTimeZone } from './format';

// The applications module's server state. Its query keys start with 'applications', so no other
// module's cache entries collide with them, and invalidating the list also refreshes every
// application's own page.
export const applicationsQueryKey = ['applications'] as const;

/**
 * The user's Applications: the Applications table's rows, and what the New application dialog
 * picks its default Persona from.
 */
export function useApplications() {
  return useQuery({ queryKey: applicationsQueryKey, queryFn: api.listApplications });
}

/** One application, for its page. */
export const applicationQueryKey = (id: string) => [...applicationsQueryKey, id] as const;

/**
 * The Agenda (ADR-0070): Rounds across applications, so under the list's key, which anything that
 * changes an application or adds a Round invalidates. Editing or deleting a Round invalidates it
 * itself.
 */
export const agendaQueryKey = [...applicationsQueryKey, 'agenda'] as const;

/** One application's Rounds: invalidating the application refreshes them too. */
export const roundsQueryKey = (id: string) => [...applicationQueryKey(id), 'rounds'] as const;

/** Application `id`'s Rounds, in Round order in the user's time zone. */
export function useRounds(id: string) {
  return useQuery({
    queryKey: roundsQueryKey(id),
    queryFn: () => api.listRounds(id),
    select: inLocalOrder,
  });
}

/**
 * One application's Fork of `kind` (GLOSSARY.md). Personas' Draft (`draft.ts`) writes it: every
 * save and Reload sets it to the Fork the API answers with, so the Fork's page opens from, and its
 * Comparison shows, the latest text. Discarding it removes it.
 */
export const forkQueryKey = (id: string, kind: DocumentKind) =>
  [...applicationQueryKey(id), 'forks', kind] as const;

/**
 * The pending Suggestions (GLOSSARY.md) of one application's Fork of `kind`, under the Fork's key.
 * Each decision asks for them again; discarding the Fork removes them with it, so a Fork tailored
 * again never shows the old one's.
 */
export const suggestionsQueryKey = (id: string, kind: DocumentKind) =>
  [...forkQueryKey(id, kind), 'suggestions'] as const;

/**
 * Application `id`'s Fork of `kind`'s pending Suggestions, in the order the API answers them. With
 * `refetchInterval`, asked for again that often while the tab is visible (`useWaitReads`).
 */
export function useSuggestions(
  id: string,
  kind: DocumentKind,
  { enabled = true, refetchInterval }: ReadOptions = {},
) {
  return useQuery({
    queryKey: suggestionsQueryKey(id, kind),
    queryFn: () => api.listSuggestions(id, kind),
    enabled,
    refetchInterval,
  });
}

interface ReadOptions {
  /** Whether this reader asks itself; either way it sees what others read. */
  readonly enabled?: boolean;
  readonly refetchInterval?: () => number | false;
}

/**
 * What one application sends, or sent, of each kind of Document (ADR-0092). Under the
 * application's key, so changing its status (which invalidates the list's) refreshes it; changing
 * its Persona, tailoring and discarding invalidate it themselves.
 */
export const applicationDocumentsQueryKey = (id: string) =>
  [...applicationQueryKey(id), 'documents'] as const;

/**
 * Application `id`'s Documents: what it will send while saved, what it sent once sent. With
 * `refetchInterval`, asked for again that often while the tab is visible (`useWaitReads`).
 */
export function useApplicationDocuments(
  id: string,
  { enabled = true, refetchInterval }: ReadOptions = {},
) {
  return useQuery({
    queryKey: applicationDocumentsQueryKey(id),
    queryFn: () => api.listApplicationDocuments(id),
    enabled,
    refetchInterval,
  });
}

/**
 * A decision on one of application `id`'s Suggestions (`SuggestionsPanel`), as a mutation key:
 * while one is being sent, with the refresh after it, the page asks for nothing on its own.
 */
export const decisionMutationKey = (id: string) => [...applicationQueryKey(id), 'decide'] as const;

/** How often the page asks while it waits for Claude's Suggestions. */
export const WAIT_READ_MS = 5_000;

/**
 * Asks for Application `id`'s query `queryKey` again whenever the window gets focus (its `focus`
 * event: TanStack Query watches only the tab's visibility, which doesn't change with Claude Desktop
 * beside it), while `enabled`. Not while a decision is being sent: its own refresh says what's
 * current. `queryKey` is one no other key extends, so only that query is asked again; the caller
 * memoizes it, or the listener is replaced on every render.
 */
function useRefetchOnFocus(id: string, queryKey: readonly unknown[], enabled: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;

    const again = () => {
      if (queryClient.isMutating({ mutationKey: decisionMutationKey(id) }) > 0) return;

      void queryClient.invalidateQueries({
        queryKey,
        // Stryker disable next-line BooleanLiteral: no query key extends the ones asked for here, so a prefix match refreshes the same one
        exact: true,
      });
    };

    window.addEventListener('focus', again);

    return () => window.removeEventListener('focus', again);
  }, [id, queryKey, enabled, queryClient]);
}

/**
 * Asks for Application `id`'s Documents again whenever the window gets focus, while `enabled`:
 * coming back from Claude, the page shows the Suggestions it made.
 */
export function useDocumentsOnFocus(id: string, enabled: boolean) {
  const queryKey = useMemo(() => applicationDocumentsQueryKey(id), [id]);

  useRefetchOnFocus(id, queryKey, enabled);
}

/**
 * While the page waits for Claude's Suggestions (Tailor with Claude), until `deadline` (a time in
 * ms, compared with the clock, as a hidden tab's timers run late): asks for Application `id`'s
 * Documents every 5 seconds while its tab is visible, and for the resume's Suggestions once the
 * Documents name its Fork; and both whenever the window gets focus. Not while a decision is being
 * sent (it drops a read on its way itself). With no deadline, or once it's passed, nothing more is
 * asked than the page asks anyway. One interval each, whatever the deadline becomes.
 *
 * Answers whether the resume has pending Suggestions, as the Documents last said.
 */
export function useWaitReads(id: string, deadline: number | null) {
  const deciding = useIsMutating({ mutationKey: decisionMutationKey(id) }) > 0;

  const every = () =>
    deadline !== null && !deciding && Date.now() < deadline ? WAIT_READ_MS : false;

  const documents = useApplicationDocuments(id, {
    enabled: deadline !== null,
    refetchInterval: every,
  });

  const resume = documents.data?.find(
    (document) => document.kind === 'resume' && document.source === 'fork',
  );

  const hasFork = resume !== undefined;

  const asking = deadline !== null && hasFork;

  useSuggestions(id, 'resume', { enabled: asking, refetchInterval: every });

  // The Documents are asked for on focus anyway (`useDocumentsOnFocus`); the Suggestions only now.
  const suggestionsKey = useMemo(() => suggestionsQueryKey(id, 'resume'), [id]);

  useRefetchOnFocus(id, suggestionsKey, asking);

  return resume?.source === 'fork' && resume.fork.pendingSuggestions > 0;
}

/**
 * One application's Job description (GLOSSARY.md). Under the application's key, so whatever
 * refreshes the application refreshes it too; a save sets it to what the API answers.
 */
export const jobDescriptionQueryKey = (id: string) =>
  [...applicationQueryKey(id), 'job-description'] as const;

/** Application `id`'s Job description: its text, or null for none. */
export function useJobDescription(id: string) {
  return useQuery({
    queryKey: jobDescriptionQueryKey(id),
    queryFn: () => api.getJobDescription(id),
  });
}

/**
 * One application, or null if there is none with that id for this user. A missing id and another
 * user's both answer ApplicationNotFound, so the page can't tell them apart either. It's an
 * answer, not a failure: nothing to retry.
 */
async function getApplication(id: string) {
  try {
    return await api.getApplication(id);
  } catch (error) {
    if (error instanceof Error && isApplicationNotFound(error)) return null;

    throw error;
  }
}

/** Application `id` (null if it isn't the user's). Asks only when `enabled` (the id could be real). */
export function useApplication(id: string, enabled: boolean) {
  return useQuery({
    queryKey: applicationQueryKey(id),
    queryFn: () => getApplication(id),
    enabled,
  });
}

/** A change of status, and, for one sent earlier than today, when (ADR-0130). */
export interface StatusChange {
  readonly status: ApplicationStatus;
  readonly appliedAt?: Date;
}

/**
 * Changes Application `id`'s status: every status change goes through here, the Next step's, the
 * status menu's and the Applications table's. It sends the user's time zone, which the API needs
 * to infer a rejection's Outcomes (ADR-0061). The list is asked again either way, which refreshes
 * the Application, its Documents, Rounds and the Agenda under its key, so a failure leaves the
 * status the server has. A failure shows in the shell's snackbar, unless `showsError` says the
 * caller shows it itself (a dialog, which stays open); each attempt is its own, so two failures
 * show two.
 */
export function useChangeStatus(id: string, { showsError = false } = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ status, appliedAt }: StatusChange) =>
      api.updateApplication(id, {
        status,
        ...(appliedAt && { appliedAt }),
        ...inUserTimeZone(),
      }),
    meta: { errorSnackbar: !showsError },
    onSuccess: (updated) => queryClient.setQueryData(applicationQueryKey(id), updated),
    onSettled: () => queryClient.invalidateQueries({ queryKey: applicationsQueryKey }),
  });
}

/** Application `id`'s Fork of `kind`, or null if it has none or isn't the user's. */
async function getFork(id: string, kind: DocumentKind) {
  try {
    return await api.getFork(id, kind);
  } catch (error) {
    if (error instanceof Error && (isApplicationNotFound(error) || isForkNotFound(error))) {
      return null;
    }

    throw error;
  }
}

/**
 * Application `id`'s Fork of `kind` (null if there's none to show). Asks only when `enabled` (the
 * id and kind could be real), and never again on its own: the editor holds the text being
 * written, and the Draft keeps this current.
 */
export function useFork(id: string, kind: DocumentKind, enabled: boolean) {
  return useQuery({
    queryKey: forkQueryKey(id, kind),
    queryFn: () => getFork(id, kind),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}
