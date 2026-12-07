// Text Postgres can't store, in a report anyone can send: a 400 before the rate-limited insert,
// so it can't get past the hourly limit as a stream of 500s and Sentry events.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { setupTestApp } from '#test/helpers';
import { REPORTS_PER_HOUR } from './handlers.js';
import { userReports } from './schema.js';

const valid = { description: 'The page is blank', pagePath: '/' };

describe('a report with a NUL character in its text', () => {
  const events: ErrorEvent[] = [];
  const t = setupTestApp({ errorEvents: events });

  beforeAll(() => t.migrate());
  beforeEach(async () => {
    await t.reset();
    events.length = 0;
  });
  afterAll(() => t.close());

  it.each([
    ['description', { ...valid, description: 'a\u0000b' }],
    ['reply email', { ...valid, replyEmail: 'a\u0000@example.com' }],
    ['page path', { ...valid, pagePath: '/a\u0000b' }],
    [
      'diagnostics',
      { ...valid, diagnostics: { errors: [{ message: 'a\u0000b', secondsBefore: 1 }] } },
    ],
  ])('in its %s is a 400, every time, and reports nothing', async (_field, payload) => {
    const ip = '198.51.100.7';

    for (let i = 0; i <= REPORTS_PER_HOUR; i++) {
      expect(
        (
          await t.inject({
            method: 'POST',
            url: '/api/reports',
            headers: { 'x-forwarded-for': `10.0.0.1, ${ip}` },
            payload,
          })
        ).statusCode,
      ).toBe(400);
    }

    expect(await t.db.select().from(userReports)).toHaveLength(0);
    expect(events).toEqual([]);
  });
});
