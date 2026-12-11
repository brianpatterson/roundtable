import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Button } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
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
export function ConnectPage() {
  const { t } = useTranslation('identity');
  const errorText = useErrorText();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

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
    setError(null);

    // The client plugin adds the signed request, `oauth_query`, from this page's address.
    const result = await authClient.oauth2.consent({ accept });

    // Answered: Better Auth's client sends the browser to the app's callback, and the page stays
    // pending until the app's page replaces it.
    if (!result.error) return;

    setPending(false);
    setError(new Error(result.error.message ?? `Consent failed (${result.error.status})`));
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
      {error && <Alert tone="error">{errorText(error)}</Alert>}
      <div className={styles.links}>
        <Button disabled={pending} onClick={() => void answer(true)}>
          {t('connectPage.allow')}
        </Button>
        <Button variant="outlined" disabled={pending} onClick={() => void answer(false)}>
          {t('connectPage.deny')}
        </Button>
      </div>
    </div>
  );
}
