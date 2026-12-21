import {
  QueryClient,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { PaperSize as ContractPaperSize } from '@roundtable/contract';
import { Schema } from 'effect';
import { PAPER_SIZES, type PaperSize } from '../../design-system';
import { api } from '../../shared/api';
import { useSessionState } from './session';

// The account's preferences (ADR-0126): only the Paper size so far. The API fills in every
// default, so nothing here assumes one while the read is pending. Every hook speaks the design
// system's `PaperSize`; the contract's appears only in this file.

// The two lists of Paper sizes are the same set: each of these fails `tsc` if a size is in one
// list and not the other.
const fromContract = (size: ContractPaperSize): PaperSize => size;
const toContract = (size: PaperSize): ContractPaperSize => size;

/** The preferences as the web holds them. */
interface Preferences {
  readonly paperSize: PaperSize;
}

/**
 * No user id in the key: AuthGate clears the cache whenever a session ends, so one user's answer
 * never reaches another's.
 */
const PREFERENCES = ['identity', 'preferences'] as const;

/** The cache's name for a Paper size change, so every menu sees one that is still running. */
const SET_PAPER_SIZE = ['identity', 'setPaperSize'] as const;

const preferencesQuery = {
  queryKey: PREFERENCES,
  // A read that failed (after the client's retries) stays failed for what mounts next, such as
  // the account menu's items: read again on mount, it would be pending for those retries once
  // more, and the menu would offer no choice meanwhile. A window focus or sign-in reads again.
  retryOnMount: false,
  queryFn: async (): Promise<Preferences> => {
    const { paperSize } = await api.getPreferences();

    return { paperSize: fromContract(paperSize) };
  },
};

const isPaperSize = Schema.is(Schema.Literals(PAPER_SIZES));

/**
 * Starts reading the preferences without waiting for them, so they're almost always there before
 * a Document shows. A failure is kept for `usePreferences` to report.
 */
export function prefetchPreferences(queryClient: QueryClient) {
  return queryClient.prefetchQuery(preferencesQuery);
}

/** What `usePreferences` answers: the Paper size to use, and why the read failed, if it did. */
export interface PaperSizeRead {
  readonly paperSize: PaperSize | undefined;
  readonly error: Error | null;
}

/** What `useSetPaperSize` gives: the change, and the size it's setting, or null. */
export interface PaperSizeChange {
  readonly setPaperSize: (size: PaperSize) => void;
  readonly pending: PaperSize | null;
}

/**
 * The account's Paper size: undefined while the read is pending (nothing is assumed), the
 * answer's once it answers. If the read failed (after the client's usual retries), `error` is why
 * and `paperSize` is Letter: show the error (`useErrorText`) and go on with Letter.
 */
export function usePreferences(): PaperSizeRead {
  const { data, error } = useQuery(preferencesQuery);

  if (data) return { paperSize: data.paperSize, error: null };

  if (error) return { paperSize: 'letter', error };

  return { paperSize: undefined, error: null };
}

/**
 * Changes the account's Paper size (`PATCH /api/me/preferences`), as `useSetTheme` changes the
 * Theme: never shown before the server answers (not optimistic), then the answer goes straight
 * into the preferences query. A failure shows in the shell's snackbar and leaves the query as it
 * was.
 *
 * `pending` is the size being set, or null: it comes from the query cache rather than this hook,
 * so a menu closed and opened again while the call runs still sees it.
 */
export function useSetPaperSize(): PaperSizeChange {
  const queryClient = useQueryClient();

  const { mutate } = useMutation({
    mutationKey: SET_PAPER_SIZE,
    mutationFn: (size: PaperSize) => api.updatePreferences({ paperSize: toContract(size) }),
    onSuccess: ({ paperSize }) => {
      queryClient.setQueryData<Preferences>(PREFERENCES, { paperSize: fromContract(paperSize) });
    },
    meta: { errorSnackbar: true },
  });

  const running = useMutationState({
    filters: { mutationKey: SET_PAPER_SIZE, status: 'pending' },
    select: (mutation) => mutation.state.variables,
  });

  return { setPaperSize: mutate, pending: running.findLast(isPaperSize) ?? null };
}

/** A hook that needs a signed-in account was called where there is none. */
class NoAccount extends Error {
  override name = 'NoAccount';
}

/**
 * The signed-in account's name, as the session holds it: what Export's file names use. Only for
 * the signed-in tree inside `AuthGate`; anywhere else it throws rather than answer "".
 */
export function useAccountName(): string {
  const { account } = useSessionState();

  if (!account)
    throw new NoAccount('useAccountName needs a signed-in account: call it inside AuthGate');

  return account.name;
}
