import { Layer } from 'effect';
import { McpProtocol, McpServer } from 'effect/ai';
import type { Env } from '../../platform/config/env.js';
import { RequireConnectorToken } from '../identity/index.js';
import { LimitMcpRequests } from './rate-limit.js';
import { ConnectorTools, ConnectorToolsLive } from './tools.js';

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
    // The current revision, stateless, and the older ones with sessions that clients still speak.
    protocols: [
      McpProtocol.v2026_07_28,
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
    ],
    registrations: McpServer.toolkit(ConnectorTools).pipe(Layer.provide(ConnectorToolsLive(env))),
  }).pipe(Layer.provide(LimitMcpRequests.combine(RequireConnectorToken(env)).layer));
