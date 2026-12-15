// The identity module's public interface (ADR-0023): other modules and server.ts import from here,
// never from the files behind it. Owns sign-in (Better Auth), the session check behind every
// protected group, the Connector's OAuth server and the token check in front of its MCP endpoint,
// and the auth tables. The App provides IdentityLive once.
export { ConnectorUser, RequireConnectorToken } from './connector-token.js';

export { IdentityLive } from './identity.js';

export type { MetadataFetch } from './oauth-server.js';

export { accounts, sessions, users, verifications } from './schema.js';
