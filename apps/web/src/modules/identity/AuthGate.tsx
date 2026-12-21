import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { authClient } from './auth-client';
import { ConnectPage } from './ConnectPage';
import { prefetchPreferences } from './preferences';
import { ResetPasswordPage } from './ResetPasswordPage';
import { useSession, useSessionState } from './session';
import { onSessionEnded } from './session-ended';
import { SignInPage } from './SignInPage';

/** What the signed-in part of the app gets from identity. */
export interface SignedIn {
  readonly userName: string;
  readonly userEmail: string;
  /**
   * The account's Theme as the session returns it, null for the default. Not decoded: identity
   * doesn't know which Themes the design system has, so the shell checks it.
   */
  readonly theme: string | null;
  readonly signOut: () => Promise<void>;
  /** Why the last sign-out didn't happen (the user is still signed in), or null. */
  readonly signOutError: string | null;
}

/**
 * A session the app no longer shows as signed in. Better Auth may still hold it until its re-check
 * answers, so it's compared by id: a new sign-in is a different session. `expired`: the API
 * stopped accepting it (`sessionEnded()`), rather than the user signing out.
 */
interface EndedSession {
  readonly id: string;
  readonly expired: boolean;
}

/**
 * Shows the sign-in and password-reset pages until there's a session, then renders `children`
 * with the signed-in user, or, at /connect, the Connector's consent page. The shell decides what that is, so identity never imports the shell.
 * When the API stops accepting the session (`sessionEnded()`), it goes back to sign-in.
 * `frame` lays out what's shown before there's a session (the sign-in and password-reset pages,
 * and the loading state): the shell passes the Theme's signed-out Frame (ADR-0112), so identity
 * needn't know what it is. Without one, they're shown as they are.
 */
export function AuthGate({
  children,
  frame = (content) => content,
}: {
  children: (signedIn: SignedIn) => ReactNode;
  frame?: (content: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation('identity');
  const queryClient = useQueryClient();
  const { refetch } = useSession();
  const { account, pending } = useSessionState();
  // The client re-checks the session after sign-in/sign-up calls. Showing "Loading…" for those
  // re-checks would unmount the sign-in page and lose its state (like "check your email").
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [ended, setEnded] = useState<EndedSession>();
  // The session a sign-out request is ending. Set from a click, which React renders (and
  // re-subscribes the listener for) before any request's answer can call `sessionEnded()`.
  const [signingOut, setSigningOut] = useState<string>();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const sessionId = account?.sessionId;

  useEffect(
    () =>
      onSessionEnded(() => {
        // No session, one already ended, or one the user is signing out of: nothing more to do.
        if (sessionId === undefined) return;

        if (sessionId === ended?.id || sessionId === signingOut) return;

        setEnded({ id: sessionId, expired: true });
        // An earlier failed sign-out no longer applies to the next session.
        setSignOutFailed(false);
        // Before the signed-in view unmounts, so none of its queries refetch into another 401.
        queryClient.clear();
      }),
    [sessionId, ended, signingOut, queryClient],
  );

  // Each signed-in session reads the preferences straight away, without waiting for them, so the
  // Paper size is almost always known before a Document shows. A sign-in after the cache was
  // cleared reads them again.
  useEffect(() => {
    if (sessionId !== undefined) void prefetchPreferences(queryClient);
  }, [sessionId, queryClient]);

  // Once per expired session, however many requests failed: Better Auth then forgets it too.
  useEffect(() => {
    // A read that fails shows as signed in still; the API's next 401 ends the session again. It
    // rejects only for a session store of a shape identity doesn't know (session.ts).
    if (ended?.expired) refetch().catch(() => {});
  }, [ended, refetch]);

  if (!pending && !loadedOnce) setLoadedOnce(true);

  // Signed in again: the old session, and the notice about it, no longer apply.
  if (ended && sessionId !== undefined && sessionId !== ended.id) setEnded(undefined);

  if (window.location.pathname === '/reset-password') return frame(<ResetPasswordPage />);

  if (pending && !loadedOnce) return frame(<p>{t('common.loading')}</p>);

  if (!account || account.sessionId === ended?.id) {
    return frame(<SignInPage sessionEnded={ended?.expired ?? false} />);
  }

  const signedInId = account.sessionId;

  async function signOut() {
    // Before the request goes out: a query that answers 401 meanwhile isn't an expiry.
    setSigningOut(signedInId);
    setSignOutFailed(false);

    const succeeded = await authClient.signOut().then(
      (result) => !result.error,
      // Stryker disable next-line ArrowFunction: undefined is falsy too, so `!succeeded` takes the same branch
      () => false,
    );

    // The server may still accept the session: keep showing it as signed in, never fail open.
    if (!succeeded) {
      setSigningOut(undefined);
      setSignOutFailed(true);

      return;
    }

    setEnded({ id: signedInId, expired: false });
    queryClient.clear();
  }

  const signOutError = signOutFailed ? t('authGate.signOutFailed') : null;

  // The Connector's consent page (ADR-0097): an app's request, answered outside the app's pages.
  if (window.location.pathname === '/connect') {
    return frame(
      <ConnectPage
        email={account.email}
        onSwitchAccount={() => void signOut()}
        switchAccountError={signOutError}
      />,
    );
  }

  return children({
    userName: account.name,
    userEmail: account.email,
    theme: account.theme,
    signOut,
    // Built here from identity's catalog: the shell renders it as it is.
    signOutError,
  });
}
