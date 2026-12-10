import { useMutation, useMutationState } from '@tanstack/react-query';
import { Theme } from '@roundtable/contract';
import { Schema } from 'effect';
import { api } from '../../shared/api';
import { useSession } from './session';

/** The cache's name for the change, so every menu sees one that is still running. */
const SET_THEME = ['identity', 'setTheme'] as const;

/** The server stored the Theme, but the session read back doesn't hold it (the read failed). */
class ThemeNotInSession extends Error {
  override name = 'ThemeNotInSession';
}

const isTheme = Schema.is(Theme);

/**
 * Sets the account's Theme (`PUT /api/me/theme`, ADR-0103), then reads the session again, which
 * carries it. Identity owns the session, so the call is its own; the shell applies the Theme from
 * the session read back, never from what it asked for, so a Theme shows only once the server has
 * stored it. Succeeds only once the session has settled holding it; a failed read shows in the
 * shell's snackbar like a failed call. A session that ended meanwhile isn't a failure: AuthGate
 * shows sign-in.
 *
 * `pending` is the Theme being set, or null: it comes from the query cache rather than this hook,
 * so a menu closed and opened again while the call runs still sees it.
 */
export function useSetTheme() {
  const session = useSession();

  const { mutate } = useMutation({
    mutationKey: SET_THEME,
    mutationFn: async (theme: Theme) => {
      await api.setTheme({ theme });

      if ((await session.refetchUntil((account) => account.theme === theme)) !== 'failed') return;

      throw new ThemeNotInSession(`The session read back doesn't hold the Theme ${theme}`);
    },
    meta: { errorSnackbar: true },
  });

  const running = useMutationState({
    filters: { mutationKey: SET_THEME, status: 'pending' },
    select: (mutation) => mutation.state.variables,
  });

  return { setTheme: mutate, pending: running.findLast(isTheme) ?? null };
}
