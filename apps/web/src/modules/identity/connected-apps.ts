import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api';

// The apps the user has connected as the Connector (ADR-0097). Identity's own query keys start
// with 'identity', so no other module's cache entries collide with them.
const connectedAppsQueryKey = ['identity', 'connectedApps'] as const;

/** The user's connected apps, most recently connected first. */
export function useConnectedApps() {
  return useQuery({ queryKey: connectedAppsQueryKey, queryFn: api.listConnectedApps });
}

/**
 * Disconnects an app: the API deletes the user's consent and the app's tokens, so it can do
 * nothing more until they connect it again. An app already gone (404) leaves the list as it is
 * read back. A failure shows in the shell's snackbar.
 */
export function useDisconnectApp() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: api.disconnectApp,
    onSettled: () => queryClient.invalidateQueries({ queryKey: connectedAppsQueryKey }),
    meta: { errorSnackbar: true },
  });
}
