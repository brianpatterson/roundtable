import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Button } from '../../design-system';
import { authClient } from './auth-client';
import styles from './auth.module.css';
import { clientName, connectorScopes } from './clients';

/**
 * The Connector's consent page (ADR-0097), at /connect. An app such as Claude sends the browser to
 * Roundtable's authorize endpoint, which sends it here with the request signed in the address:
 * signed out, AuthGate shows sign-in instead, which carries the request on; signed in, this asks
 * whether to let the app in. Allow or Deny goes back to the app either way: the answer names the
 * app's callback, and Better Auth's client sends the browser there.
 */
export interface ConnectPageProps {
  /** The signed-in account's email: the account the app would act for. */
  readonly email: string;
  /** Signs out, keeping the request: sign-in then shows on this page, for another account. */
  readonly onSwitchAccount: () => void;
  /** Why signing out failed, from the catalog, or null. */
  readonly switchAccountError: string | null;
}

/** Why an answer failed: the signed request no longer stands, or the server wasn't reached. */
type Failure = 'expired' | 'unreachable';

export function ConnectPage({ email, onSwitchAccount, switchAccountError }: ConnectPageProps) {
  const { t } = useTranslation('identity');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const query = new URLSearchParams(window.location.search);
  const client = clientName(query.get('client_id') ?? '');
  const scopes = connectorScopes(query.get('scope'));
  const redirectUri = query.get('redirect_uri') ?? '';
  const host = URL.canParse(redirectUri) ? new URL(redirectUri).host : null;

  // Without the signature, it wasn't opened by an app's request: nothing to answer.
  if (!query.get('sig')) {
    return (
      <div className={styles.page}>
        <Alert tone="error">{t('connectPage.noRequest')}</Alert>
      </div>
    );
  }

  async function answer(accept: boolean) {
    setPending(true);
    setFailure(null);

    // The client plugin adds the signed request, `oauth_query`, from this page's address.
    const status = await authClient.oauth2.consent({ accept }).then(
      (result) => (result.error ? result.error.status : null),
      // Stryker disable next-line ArrowFunction: undefined, like 0, is neither null nor a 4xx, so it reads as unreachable too
      () => 0,
    );

    // Answered: Better Auth's client sends the browser to the app's callback, and the page stays
    // pending until the app's page replaces it.
    if (status === null) return;

    setPending(false);
    // Refused (4xx): the request expired or was already answered, so answering again can't work.
    setFailure(status >= 400 && status < 500 ? 'expired' : 'unreachable');
  }

  return (
    <div className={styles.page}>
      <h2>{t('connectPage.title', { client })}</h2>
      <p>{t('connectPage.canDo', { client })}</p>
      <ul>
        {scopes.map((scope) => (
          <li key={scope}>{t(`connectPage.scope.${scope}`)}</li>
        ))}
      </ul>
      <p>
        <Trans
          t={t}
          i18nKey="connectPage.privacy"
          // Trans fills the link's text from the catalog. A new tab keeps this request open.
          components={{ privacy: <a href="/privacy" target="_blank" rel="noreferrer" /> }}
        />
      </p>
      {host && <p>{t('connectPage.returnTo', { host })}</p>}
      <p>{t('connectPage.signedInAs', { email })}</p>
      {failure && <Alert tone="error">{t(`connectPage.failed.${failure}`)}</Alert>}
      {switchAccountError && <Alert tone="error">{switchAccountError}</Alert>}
      <div className={styles.links}>
        <Button disabled={pending || failure === 'expired'} onClick={() => void answer(true)}>
          {t('connectPage.allow')}
        </Button>
        <Button
          variant="outlined"
          disabled={pending || failure === 'expired'}
          onClick={() => void answer(false)}
        >
          {t('connectPage.deny')}
        </Button>
        <Button variant="text" disabled={pending} onClick={onSwitchAccount}>
          {t('connectPage.switchAccount')}
        </Button>
      </div>
    </div>
  );
}
