import { Layer } from 'effect';
import { McpProtocol, McpServer } from 'effect/ai';
import type { Env } from '../../platform/config/env.js';
import { RequireConnectorToken } from '../identity/index.js';
import { LimitMcpRequests } from './rate-limit.js';
import { ConnectorTools, ConnectorToolsLive } from './tools.js';

/**
 * Open MCP sessions (the older protocols') the server keeps, all users together; past it, the
 * least recently used idle one goes, and its client initializes again. Each holds its
 * `initialize` request, up to the body limit, so the cap bounds their memory: 200 × 256 KiB is
 * about 50 MB on a 1 GB server. Many more connected users would raise it (docs/architecture.md §8).
 */
export const MAX_MCP_SESSIONS = 200;

/**
 * The Connector's MCP server at /mcp (ADR-0096): its tools, behind identity's token check and
 * then the per-user limit. The tools' `ConnectorUser` is a per-request requirement the token
 * check provides. The App provides the Database and personas' services.
 */
export const ConnectorLive = (env: Env) =>
  McpServer.layerHttp({
    name: 'roundtable',
    version: env.SENTRY_RELEASE ?? 'dev',
    path: '/mcp',
    maxSessions: MAX_MCP_SESSIONS,
    // The stateless protocol's subscriptions/listen holds an SSE stream open with no end, which no
    // rate limit bounds, and the Connector's tools never change, so there's nothing to listen for.
    allowSubscriptions: false,
    // The current revision, stateless, and the older ones with sessions that clients still speak.
    protocols: [
      McpProtocol.v2026_07_28,
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
    ],
    registrations: McpServer.toolkit(ConnectorTools).pipe(Layer.provide(ConnectorToolsLive(env))),
  }).pipe(Layer.provide(LimitMcpRequests.combine(RequireConnectorToken(env)).layer));
