import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { text } from 'node:stream/consumers';
import pg from 'pg';
import { Redacted, Schema } from 'effect';
import { createDb } from '../src/platform/database/promise.js';
import { runMigrations } from '../src/platform/database/migrate.js';
import { connectorToken } from './connector-token.js';

/**
 * The API for the browser tests (ADR-0065), started by `apps/web/playwright.config.ts`. Drops and
 * recreates its own database, `DATABASE_URL` (`app_browser`, never the dev or the Vitest one),
 * migrates it, then runs the same entry point as production. Emails go to the log, where the
 * tests read the confirmation link.
 *
 * Beside it, on `CONNECTOR_TOKEN_PORT` and bound to 127.0.0.1, a listener for the tests only: a
 * POST of `{ "userId": "…" }` answers `{ "token": "…" }`, a Connector access token for that user
 * inserted into this database (`connector-token.ts`), so a test can call /mcp as the Connector
 * without claude.ai's authorize, consent and token round trip. It isn't part of the App, and
 * production never starts it.
 */
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) throw new Error('DATABASE_URL is required');

const name = new URL(databaseUrl).pathname.slice(1);

if (!name.startsWith('app_browser'))
  throw new Error(`Refusing to reset ${name}: the browser tests only reset app_browser`);

// The server's maintenance database, to drop and create the test one from outside it.
const maintenance = new URL(databaseUrl);

maintenance.pathname = '/postgres';

const client = new pg.Client({ connectionString: maintenance.href });

await client.connect();

try {
  await client.query(`drop database if exists ${client.escapeIdentifier(name)} with (force)`);
  await client.query(`create database ${client.escapeIdentifier(name)}`);
} finally {
  await client.end();
}

const { db, pool } = createDb(Redacted.make(databaseUrl), 'roundtable-browser-admin');

try {
  await runMigrations(db);
} finally {
  await pool.end();
}

const tokenPort = Number(process.env.CONNECTOR_TOKEN_PORT);

if (!Number.isInteger(tokenPort)) throw new Error('CONNECTOR_TOKEN_PORT is required');

const authUrl = process.env.BETTER_AUTH_URL;

if (!authUrl) throw new Error('BETTER_AUTH_URL is required');

const resource = `${new URL(authUrl).origin}/mcp`;
const tokenPool = new pg.Pool({ connectionString: databaseUrl, max: 1 });

const readTokenRequest = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ userId: Schema.String })),
);

/** Answers one request to the listener: a token for a POSTed `{ userId }`, else a 4xx. */
async function answerTokenRequest(request: IncomingMessage, response: ServerResponse) {
  if (request.method !== 'POST') {
    response.writeHead(405).end();

    return;
  }

  try {
    const { userId } = readTokenRequest(await text(request));
    const token = await connectorToken(tokenPool, userId, resource);

    response.writeHead(201, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ token }));
  } catch {
    // Not `{ userId }`, or no such user (the token's foreign key).
    response.writeHead(400).end();
  }
}

createServer((request, response) => void answerTokenRequest(request, response)).listen(
  tokenPort,
  '127.0.0.1',
);

await import('../src/main.js');
