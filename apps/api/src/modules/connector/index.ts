// The connector module's public interface (ADR-0023): server.ts imports from here. The Connector
// (ADR-0096) is the MCP server at /mcp that the user's own Claude calls. It has no tables: it reads
// and makes Suggestions through applications and personas, and identity's token check says whom each request is for.
// Unlike other modules (CLAUDE.md rule 11) it has no file in packages/contract: MCP clients, not
// the web app, call it, so its tool schemas live in ./tools.ts (docs/architecture.md).
export { ConnectorLive } from './connector.js';
