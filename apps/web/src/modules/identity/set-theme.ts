import { useMutation } from '@tanstack/react-query';
import type { Theme } from '@roundtable/contract';
import { api } from '../../shared/api';
import { authClient } from './auth-client';

/**
 * Sets the account's Theme (`PUT /api/me/theme`, ADR-0103), then refetches the session, which
 * carries it. Identity owns the session, so the call is its own; the shell applies the Theme from
 * the refetched session, never from what it asked for, so a Theme shows only once the server has
 * stored it. Resolves once the session holds it. A failure shows in the shell's snackbar.
 */
export function useSetTheme() {
  const { refetch } = authClient.useSession();

  return useMutation({
    mutationFn: async (theme: Theme) => {
      await api.setTheme({ theme });
      await refetch();
    },
    meta: { errorSnackbar: true },
  });
}
