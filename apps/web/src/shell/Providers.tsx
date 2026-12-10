import type { ReactNode } from 'react';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { ModeProvider, SnackbarProvider, type Snackbars } from '../design-system';
import { sessionEnded } from '../modules/identity';
import { isUnauthorized } from '../shared/api-errors';
import { errorText } from '../shared/i18n';
import './i18n';
import { LookProvider } from './look';

// What a module can say about its mutation, checked wherever `useMutation` takes `meta`.
declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Show this mutation's errors in a snackbar. The shell decides which errors that means. */
      errorSnackbar?: boolean;
    };
  }
}

// The API no longer accepts the session (`isUnauthorized`). Identity handles it; no feature module does.
const reportUnauthorized = (error: Error) => {
  if (isUnauthorized(error)) sessionEnded();
};

/**
 * The server-state cache. Every query and mutation that fails with Unauthorized goes to identity's
 * `sessionEnded`, which returns the user to sign-in (session expiry, see docs/architecture.md),
 * a Draft's autosave included: personas' `draft.ts` runs each save as a mutation of this cache.
 * A mutation that opts in with `meta: { errorSnackbar: true }` shows any other error's text from the
 * `errors` catalog (`errorText`) in `snackbars`: an ended session is never the module's to report.
 */
export function createQueryClient(snackbars: Snackbars) {
  return new QueryClient({
    queryCache: new QueryCache({ onError: reportUnauthorized }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (isUnauthorized(error)) sessionEnded();
        // Shown outside render, so `t` is fetched when it's shown, in the language of the moment.
        else if (mutation.meta?.errorSnackbar) {
          snackbars.show(errorText(error, i18next.getFixedT(null, 'errors')));
        }
      },
    }),
    defaultOptions: {
      // Asking again won't bring the session back: go to sign-in now, not after three retries.
      queries: { retry: (failures, error) => !isUnauthorized(error) && failures < 3 },
    },
  });
}

/**
 * App-wide providers every module relies on: the Mode, the Look (the Theme and its words),
 * snackbars and server-state cache.
 * The caller creates `snackbars` (`createSnackbars`) and `queryClient` (`createQueryClient`) once:
 * main.tsx for the app, `shell/testing.tsx` for each whole-shell test, which looks inside the cache.
 */
export function Providers({
  snackbars,
  queryClient,
  children,
}: {
  readonly snackbars: Snackbars;
  readonly queryClient: QueryClient;
  readonly children: ReactNode;
}) {
  return (
    <ModeProvider>
      <LookProvider>
        <SnackbarsInTheLooksWords snackbars={snackbars}>
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </SnackbarsInTheLooksWords>
      </LookProvider>
    </ModeProvider>
  );
}

/** Below the Look, so its label is in the Theme's words from the first render. */
function SnackbarsInTheLooksWords({
  snackbars,
  children,
}: {
  readonly snackbars: Snackbars;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('shell');

  return (
    <SnackbarProvider snackbars={snackbars} dismissLabel={t('dismiss')}>
      {children}
    </SnackbarProvider>
  );
}
