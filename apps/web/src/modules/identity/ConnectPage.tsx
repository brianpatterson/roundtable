// SPIKE (chore/connector-spike): the connector's login and consent page (ADR-0097). Signed out,
// AuthGate shows sign-in here instead, and sign-in carries the signed query back to Better Auth.
// Signed in, Better Auth sends the browser here to ask for consent. Inline English instead of a
// catalog: a spike shortcut (SPIKE.md).
import { useState } from 'react';
import { Alert, Button } from '../../design-system';
import { authClient } from './auth-client';
import styles from './auth.module.css';

/** Mirrors the API's CONNECTOR_CLIENT_IDS: the web app never imports API code. */
const CLIENT_NAMES = new Map([
  ['https://claude.ai/oauth/mcp-oauth-client-metadata', 'Claude'],
  ['https://claude.ai/oauth/claude-code-client-metadata', 'Claude Code'],
]);

const SCOPE_TEXT = new Map([
  ['connector', 'See your Roundtable account: your name and your Applications.'],
  ['offline_access', 'Stay connected until you disconnect it, without asking you again.'],
]);

export function ConnectPage() {
  const query = new URLSearchParams(window.location.search);
  const clientId = query.get('client_id') ?? '';
  const scopes = (query.get('scope') ?? '').split(' ').filter(Boolean);

  const redirectHost = URL.canParse(query.get('redirect_uri') ?? '')
    ? new URL(query.get('redirect_uri') ?? '').host
    : '';

  const name =
    CLIENT_NAMES.get(clientId) ?? (URL.canParse(clientId) ? new URL(clientId).host : clientId);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(accept: boolean) {
    setPending(true);
    setError(null);

    // oauthProviderClient() adds `oauth_query` from this page's URL.
    const result = await authClient.oauth2.consent({ accept });

    if (result.error) {
      setPending(false);
      setError(result.error.message ?? `Consent failed (${result.error.status})`);

      return;
    }

    // Better Auth's redirect plugin usually navigates already; this makes sure.
    window.location.href = result.data.url;
  }

  if (!query.get('sig')) {
    return (
      <div className={styles.page}>
        <h2>Connect an app</h2>
        <Alert tone="error">
          This page opens from an app asking to connect to Roundtable. Start again from the app.
        </Alert>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <h2>Connect {name} to Roundtable?</h2>
      <p>
        {name} ({clientId}) asks to:
      </p>
      <ul>
        {scopes.map((scope) => (
          <li key={scope}>{SCOPE_TEXT.get(scope) ?? scope}</li>
        ))}
      </ul>
      {redirectHost && <p>You will be sent back to {redirectHost}.</p>}
      <div className={styles.links}>
        <Button disabled={pending} onClick={() => void answer(true)}>
          Allow
        </Button>
        <Button variant="outlined" disabled={pending} onClick={() => void answer(false)}>
          Deny
        </Button>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
    </div>
  );
}
