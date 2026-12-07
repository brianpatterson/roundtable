// Text Postgres can't store, sent to Better Auth's routes, which the contract doesn't decode: a 400
// from refusingNul, not a 500 and a Sentry event.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { env, setupTestApp, signUp } from '#test/helpers';

describe('a NUL character in a name sent to Better Auth', () => {
  const events: ErrorEvent[] = [];
  const t = setupTestApp({ errorEvents: events });

  beforeAll(async () => {
    await t.migrate();
    await t.reset();
  });
  afterAll(() => t.close());

  it('is a 400 on sign-up and on update, and reports nothing', async () => {
    const { cookie } = await signUp(t);
    const headers = { origin: env.BETTER_AUTH_URL };

    const signUpRes = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers,
      payload: { email: 'nul@example.com', password: 'correct horse battery', name: 'a\u0000b' },
    });

    const update = await t.inject({
      method: 'POST',
      url: '/api/auth/update-user',
      headers: { ...headers, cookie },
      payload: { name: 'a\u0000b' },
    });

    expect([signUpRes.statusCode, update.statusCode]).toEqual([400, 400]);
    expect(events).toEqual([]);
  });
});
