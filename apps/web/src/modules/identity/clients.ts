// The Connector's clients (ADR-0097), as the consent and account pages show them.

/** The scopes a Connector token can carry; the consent page says what each allows. */
export const CONNECTOR_SCOPES = ['connector', 'offline_access'] as const;

export type ConnectorScope = (typeof CONNECTOR_SCOPES)[number];

const isConnectorScope = (scope: string): scope is ConnectorScope =>
  CONNECTOR_SCOPES.some((known) => known === scope);

/** The known scopes in a space-separated `scope` parameter, in order, each once. */
export function connectorScopes(scope: string | null): ConnectorScope[] {
  return [...new Set((scope ?? '').split(' ').filter(isConnectorScope))];
}

// Names, not words to translate: the clients the API's allowlist names, by their client id.
const CLIENT_NAMES = new Map([['https://claude.ai/oauth/mcp-oauth-client-metadata', 'Claude']]);

/**
 * What to call a client: its name if it's one we know, else the name its metadata document gave
 * (`documentName`), else its id's host, so an app is never shown nameless.
 */
export function clientName(clientId: string, documentName: string | null = null): string {
  const known = CLIENT_NAMES.get(clientId);

  if (known) return known;

  if (documentName) return documentName;

  return URL.canParse(clientId) ? new URL(clientId).host : clientId;
}
