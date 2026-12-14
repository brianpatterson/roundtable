import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PASSWORD_MIN_LENGTH, type AuthProvider } from '@roundtable/contract';
import { Alert, Button, PasswordField, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import {
  authErrorKey,
  isEmailNotVerified,
  redirectErrorKey,
  type AuthErrorKey,
  type RedirectErrorKey,
} from './auth-errors';
import { authClient } from './auth-client';
import styles from './auth.module.css';

type Mode = 'sign-in' | 'sign-up' | 'forgot';

const modeKey = { 'sign-in': 'signIn', 'sign-up': 'signUp', forgot: 'forgot' } as const;

// Names, not words to translate.
const providerLabels: Record<AuthProvider, string> = { github: 'GitHub', google: 'Google' };

/**
 * What went wrong, kept as a key or the error itself and translated when rendering, so the text
 * follows a language change: one identity has words for, or any other (the `errors` namespace's
 * `generic`).
 */
type Problem = AuthErrorKey | RedirectErrorKey | Error;

/** A notice and the email it names, if any: the one typed when the form was sent. */
type Notice =
  | { readonly key: 'signInPage.notice.sessionEnded' | 'signInPage.notice.resetSent' }
  | {
      readonly key: 'signInPage.notice.emailNotVerified' | 'signInPage.notice.checkEmail';
      readonly email: string;
    };

/** Whether sign-in is on the Connector's consent page, in the middle of an app's request. */
const connecting = () => window.location.pathname === '/connect';

/**
 * Where an emailed or provider's link brings the user back to, signed in: the app's request on
 * /connect, with its signed query, so connecting goes on; else the home page.
 */
const returnTo = () => (connecting() ? window.location.pathname + window.location.search : '/');

/** `sessionEnded`: the user is here because their session expired, not because they signed out. */
export function SignInPage({ sessionEnded }: { sessionEnded: boolean }) {
  const { t } = useTranslation('identity');
  const errorText = useErrorText();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Failed redirects from the API land on /?error=…: a bad confirmation link, or a GitHub/Google
  // sign-in that couldn't complete.
  const [error, setError] = useState<Problem | null>(() =>
    redirectErrorKey(new URLSearchParams(window.location.search).get('error')),
  );

  // Shown when the API stopped accepting the session, so the user knows why they're here.
  const [notice, setNotice] = useState<Notice | null>(
    sessionEnded ? { key: 'signInPage.notice.sessionEnded' } : null,
  );

  const [pending, setPending] = useState(false);

  useEffect(
    () => {
      // Drop ?error=… from the address bar so a reload doesn't show it again. Not on /connect,
      // whose query is an app's signed request (ADR-0097), which signing in carries on.
      // Stryker disable next-line StringLiteral: browsers ignore replaceState's title argument
      if (window.location.search && !connecting()) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    },
    // Stryker disable next-line ArrayDeclaration: any constant dependency list runs the effect once
    [],
  );

  // Stryker disable next-line ArrayDeclaration,StringLiteral: any key no other query uses caches the same
  const config = useQuery({ queryKey: ['auth-config'], queryFn: api.authConfig });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPending(true);

    const result =
      mode === 'sign-in'
        ? await authClient.signIn.email({ email, password })
        : mode === 'sign-up'
          ? await authClient.signUp.email({ email, password, name, callbackURL: returnTo() })
          : await authClient.requestPasswordReset({ email, redirectTo: '/reset-password' });

    setPending(false);

    if (result.error) {
      if (isEmailNotVerified(result.error)) {
        return setNotice({ key: 'signInPage.notice.emailNotVerified', email });
      }

      return setError(
        authErrorKey(result.error) ??
          new Error(result.error.message ?? `Better Auth error ${result.error.status}`),
      );
    }

    if (mode === 'sign-up') {
      setPassword('');
      setNotice({ key: 'signInPage.notice.checkEmail', email });
    }

    if (mode === 'forgot') setNotice({ key: 'signInPage.notice.resetSent' });
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  return (
    // The page's `main` and its `h1` (the wordmark) are the Frame's, around it (AuthGate's `frame`).
    <div className={styles.page}>
      <h2>{t(`signInPage.title.${modeKey[mode]}`)}</h2>

      {mode !== 'forgot' && config.data && config.data.providers.length > 0 && (
        <>
          <div className={styles.stack}>
            {config.data.providers.map((provider) => (
              <Button
                key={provider}
                variant="outlined"
                onClick={() =>
                  // Back to the page the user opened (an application's, say) once signed in.
                  // A failure lands on /?error=…, which this page explains.
                  authClient.signIn.social({
                    provider,
                    callbackURL: connecting() ? returnTo() : window.location.pathname,
                    errorCallbackURL: '/',
                  })
                }
              >
                {t('signInPage.continueWith', { provider: providerLabels[provider] })}
              </Button>
            ))}
          </div>
          <p className={styles.divider}>{t('signInPage.or')}</p>
        </>
      )}

      <form className={styles.stack} onSubmit={onSubmit}>
        {mode === 'sign-up' && (
          <TextField
            label={t('signInPage.name')}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        )}
        <TextField
          label={t('signInPage.email')}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        {mode !== 'forgot' && (
          <PasswordField
            // A new field per mode, so a password shown on one is hidden again on the other.
            key={mode}
            label={t('signInPage.password')}
            showLabel={t('common.showPassword')}
            description={
              mode === 'sign-up'
                ? t('common.passwordHint', { min: PASSWORD_MIN_LENGTH })
                : undefined
            }
            autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
            minLength={PASSWORD_MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        )}
        <Button type="submit" disabled={pending}>
          {t(`signInPage.submit.${modeKey[mode]}`)}
        </Button>
        {error && (
          <Alert tone="error">{error instanceof Error ? errorText(error) : t(error)}</Alert>
        )}
        {notice && (
          <Alert>
            {'email' in notice ? t(notice.key, { email: notice.email }) : t(notice.key)}
          </Alert>
        )}
      </form>

      <p className={styles.links}>
        {mode === 'sign-in' ? (
          <>
            <Button variant="text" onClick={() => switchMode('sign-up')}>
              {t('signInPage.createAccount')}
            </Button>
            <Button variant="text" onClick={() => switchMode('forgot')}>
              {t('signInPage.forgotPassword')}
            </Button>
          </>
        ) : (
          <Button variant="text" onClick={() => switchMode('sign-in')}>
            {t('signInPage.backToSignIn')}
          </Button>
        )}
      </p>
    </div>
  );
}
