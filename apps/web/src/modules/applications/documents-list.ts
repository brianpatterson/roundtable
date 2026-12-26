import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { Application, ApplicationDocument, DocumentKind } from '@roundtable/contract';
import { api } from '../../shared/api';
import type { Read } from './next-step';
import {
  applicationQueryKey,
  decisionMutationKey,
  suggestionsQueryKey,
  useRefetchOnFocus,
  useSuggestions,
  WAIT_READ_MS,
} from './queries';

// The Documents list (GLOSSARY.md, ADR-0092): what an Application will send of each kind of
// Document while saved, or what it sent once sent, as the API lists it. Every reader goes through
// here: the page reads it only once it describes the Application's current status and Persona
// (`useDocumentsList`), a send reads the pending Suggestions fresh (`useReadPending`), and whatever
// changes what it sends refreshes it (`useDocumentsCache`). Its query key stays here.

/** A Document the list says is a Fork. */
export type ForkDocument = Extract<ApplicationDocument, { source: 'fork' }>;

/** The list, with what its readers look for named. */
export interface DocumentsList {
  /** Every Document, in the order the API lists them. */
  readonly documents: readonly ApplicationDocument[];
  readonly resume: ApplicationDocument | undefined;
  readonly coverLetter: ApplicationDocument | undefined;
  /** How many Suggestions wait on the Application's Forks, of either kind. */
  readonly pending: number;
}

/** The list the API answered, with its resume, cover letter and pending count named. */
export function documentsList(documents: readonly ApplicationDocument[]): DocumentsList {
  return {
    documents,
    resume: documents.find((document) => document.kind === 'resume'),
    coverLetter: documents.find((document) => document.kind === 'cover-letter'),
    pending: documents.reduce(
      (sum, document) => sum + (document.source === 'fork' ? document.fork.pendingSuggestions : 0),
      0,
    ),
  };
}

/** `document` if it's a Fork. */
export const forkOf = (document: ApplicationDocument | undefined): ForkDocument | undefined =>
  document?.source === 'fork' ? document : undefined;

/**
 * Under the application's key, so changing its status (which invalidates the list's) refreshes it;
 * changing its Persona, tailoring, discarding and deciding refresh it themselves. No other key
 * extends it.
 */
const documentsQueryKey = (id: string) => [...applicationQueryKey(id), 'documents'] as const;

/**
 * Application `id`'s list. With `refetchInterval`, asked for again that often while the tab is
 * visible (`useWaitReads`); `enabled` says whether this reader asks itself, and either way it sees
 * what others read.
 */
function useDocumentsQuery(
  id: string,
  {
    enabled = true,
    refetchInterval,
  }: { readonly enabled?: boolean; readonly refetchInterval?: () => number | false } = {},
) {
  return useQuery({
    queryKey: documentsQueryKey(id),
    queryFn: () => api.listApplicationDocuments(id),
    enabled,
    refetchInterval,
  });
}

/**
 * Whether the list fits the status: a saved Application has no recorded Version, and a sent one
 * has no draft to send.
 */
const describes = (saved: boolean, documents: readonly ApplicationDocument[]) => {
  const other = saved ? 'version' : 'draft';

  return documents.every((document) => document.source !== other);
};

/**
 * `application`'s Documents list, as the page shows it: one read from before a change of its status
 * or Persona is still loading (or failed, if asking again did), and so is one that doesn't fit its
 * status, which a refetch is still bringing up to date. A read that failed but holds a list that's
 * current is ready with it.
 */
export function useDocumentsList(
  application: Pick<Application, 'id' | 'status' | 'personaId'>,
): Read<DocumentsList> {
  const query = useDocumentsQuery(application.id);
  const basis = `${application.status}:${application.personaId}`;
  const at = query.dataUpdatedAt;
  const [seen, setSeen] = useState({ at, basis });

  // A new list was read for the Application as it is now (React's "adjusting state while
  // rendering"): later changes to it leave this list behind until it's read again.
  if (seen.at !== at) setSeen({ at, basis });

  const readFor = seen.at === at ? seen.basis : basis;
  const { data, error } = query;

  if (data !== undefined && readFor === basis && describes(application.status === 'saved', data)) {
    return { state: 'ready', data: documentsList(data) };
  }

  return error ? { state: 'failed', error } : { state: 'loading' };
}

/**
 * Reads Application `id`'s list again and answers how many Suggestions wait, or null when it can't
 * be read: a send then says some may.
 */
export function useReadPending(id: string) {
  const queryClient = useQueryClient();

  return async () => {
    try {
      const documents = await queryClient.fetchQuery({
        queryKey: documentsQueryKey(id),
        queryFn: () => api.listApplicationDocuments(id),
        staleTime: 0,
      });

      return documentsList(documents).pending;
    } catch {
      return null;
    }
  };
}

/**
 * How many Suggestions wait on Application `id`'s Forks, read again as the caller mounts (a dialog
 * opening): while that read runs, the cached list answers, since a send meanwhile still deletes
 * them. Null once the read failed, undefined before any list is known.
 */
export function usePendingOnOpen(id: string): number | null | undefined {
  const query = useQuery({
    queryKey: documentsQueryKey(id),
    queryFn: () => api.listApplicationDocuments(id),
    refetchOnMount: 'always',
  });

  if (query.isError && !query.isFetching) return null;

  return query.data && documentsList(query.data).pending;
}

/** What changes Application `id`'s Documents does to the cached list. */
export function useDocumentsCache(id: string) {
  const queryClient = useQueryClient();

  return useMemo(() => {
    const queryKey = documentsQueryKey(id);

    return {
      /** Asks for the list again: what the Application sends changed. */
      refresh: () =>
        queryClient.invalidateQueries({
          queryKey,
          // Stryker disable next-line BooleanLiteral: no other query's key starts with the documents list's, so a prefix match refreshes the same one
          exact: true,
        }),
      /** Drops a read on its way: it answers from before a change the caller is making. */
      cancel: () =>
        queryClient.cancelQueries({
          queryKey,
          // Stryker disable next-line BooleanLiteral: no other query's key starts with the documents list's, so a prefix match cancels the same one
          exact: true,
        }),
      /** Says the cached list's Fork of `kind` has no pending Suggestions, until it's read again. */
      clearPending: (kind: DocumentKind) =>
        queryClient.setQueryData<readonly ApplicationDocument[]>(queryKey, (documents) =>
          documents?.map((document) =>
            document.kind === kind && document.source === 'fork'
              ? { ...document, fork: { ...document.fork, pendingSuggestions: 0 } }
              : document,
          ),
        ),
    };
  }, [id, queryClient]);
}

/**
 * Asks for Application `id`'s Documents again whenever the window gets focus, while `enabled`:
 * coming back from Claude, the page shows the Suggestions it made.
 */
export function useDocumentsOnFocus(id: string, enabled: boolean) {
  const queryKey = useMemo(() => documentsQueryKey(id), [id]);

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

  const query = useDocumentsQuery(id, { enabled: deadline !== null, refetchInterval: every });
  const resume = forkOf(query.data && documentsList(query.data).resume);
  const asking = deadline !== null && resume !== undefined;

  useSuggestions(id, 'resume', { enabled: asking, refetchInterval: every });

  // The Documents are asked for on focus anyway (`useDocumentsOnFocus`); the Suggestions only now.
  const suggestionsKey = useMemo(() => suggestionsQueryKey(id, 'resume'), [id]);

  useRefetchOnFocus(id, suggestionsKey, asking);

  return (resume?.fork.pendingSuggestions ?? 0) > 0;
}
