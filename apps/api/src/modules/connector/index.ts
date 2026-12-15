// The connector module's public interface (ADR-0023): server.ts imports from here. The Connector
// (ADR-0096) is the MCP server at /mcp that the user's own Claude calls. It has no tables: it reads
// through applications and personas, and identity's token check says whom each request is for.
export { ConnectorLive } from './connector.js';
