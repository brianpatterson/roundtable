// Request bodies have one size limit for every route: the contract's endpoints, which Effect
// reads, and Better Auth's, which get the body as a Web Request. Past it, a 413 before parsing.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { MAX_REQUEST_BODY_BYTES } from '../src/platform/http/body-limit.js';
import { Sentry } from '../src/platform/observability/error-tracking.js';
import { env, setupTestApp } from './helpers.js';

describe('request body size', () => {
  // A body too large is the client's mistake, answered 413: nothing for Sentry.
  const events: ErrorEvent[] = [];
  const t = setupTestApp({ errorEvents: events });
  const tooLong = 'x'.repeat(MAX_REQUEST_BODY_BYTES);

  beforeAll(async () => {
    await t.migrate();
    await t.reset();
  });
  afterAll(() => t.close());
  beforeEach(() => {
    events.length = 0;
  });

  it.each([
    ['a contract endpoint', '/api/reports', { description: tooLong, pagePath: '/' }],
    [
      "one of Better Auth's",
      '/api/auth/sign-in/email',
      { email: 'someone@example.com', password: tooLong },
    ],
  ])('answers 413 to a body past the limit on %s', async (_, url, payload) => {
    const res = await t.inject({
      method: 'POST',
      url,
      headers: { origin: env.BETTER_AUTH_URL },
      payload,
    });

    expect(res.statusCode).toBe(413);
    await Sentry.flush(2000);
    expect(events).toEqual([]);
  });

  it('reads a body under the limit as before', async () => {
    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email: 'someone@example.com', password: 'x'.repeat(MAX_REQUEST_BODY_BYTES / 2) },
    });

    // Better Auth's own answer to a password that long: the body was read and parsed.
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'PASSWORD_TOO_LONG' });
  });

  it('reads a body that declares exactly the limit', async () => {
    const fields = { email: 'someone@example.com', password: '' };
    const padding = MAX_REQUEST_BODY_BYTES - JSON.stringify(fields).length;
    const payload = { ...fields, password: 'x'.repeat(padding) };

    expect(JSON.stringify(payload).length).toBe(MAX_REQUEST_BODY_BYTES);

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL, 'content-length': String(MAX_REQUEST_BODY_BYTES) },
      payload,
    });

    // At the limit is not past it: Better Auth read the body and refused the password itself.
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'PASSWORD_TOO_LONG' });
  });
});
