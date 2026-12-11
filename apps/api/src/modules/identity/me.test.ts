import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { eq, sql } from 'drizzle-orm';
import { Sentry } from '../../platform/observability/error-tracking.js';
import { users } from './schema.js';
import { env, setupTestApp, signUp, type TestApp } from '#test/helpers';

/** The user's `theme` column, read from the row rather than through the API. */
async function themeColumn(t: TestApp, id: string) {
  const [row] = await t.db.select({ theme: users.theme }).from(users).where(eq(users.id, id));

  return row?.theme;
}

/** The session's `user.theme`, as Better Auth returns it to the web app. */
async function sessionTheme(t: TestApp, cookie: string) {
  const res = await t.inject({ method: 'GET', url: '/api/auth/get-session', headers: { cookie } });

  return res.json<{ user: { theme: string | null } }>().user.theme;
}

describe('the Theme on the account', () => {
  const t = setupTestApp();

  beforeAll(() => t.migrate());
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  describe('Better Auth', () => {
    it('returns the session user with theme null until it is set', async () => {
      const { cookie } = await signUp(t);
      expect(await sessionTheme(t, cookie)).toBeNull();
    });

    it('refuses a theme on sign-up and creates no user', async () => {
      const email = `user-${crypto.randomUUID()}@example.com`;

      const res = await t.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: {
          email,
          password: 'correct horse battery',
          name: 'Test User',
          theme: 'corporate',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(await t.db.select().from(users).where(eq(users.email, email))).toEqual([]);
    });

    it('refuses a theme on update-user and leaves the column null', async () => {
      const { cookie, user } = await signUp(t);

      const res = await t.inject({
        method: 'POST',
        url: '/api/auth/update-user',
        headers: { cookie, origin: env.BETTER_AUTH_URL },
        payload: { name: 'New name', theme: 'corporate' },
      });

      expect(res.statusCode).toBe(400);
      expect(await themeColumn(t, user.id)).toBeNull();
    });
  });

  describe('PUT /api/me/theme', () => {
    it('is a 401 without a session', async () => {
      const res = await t.inject({
        method: 'PUT',
        url: '/api/me/theme',
        payload: { theme: 'corporate' },
      });

      expect(res.statusCode).toBe(401);
    });

    it.each([{ theme: 'pink' }, {}])('refuses %j with a 400 and changes nothing', async (body) => {
      const { cookie, user } = await signUp(t);

      const res = await t.inject({
        method: 'PUT',
        url: '/api/me/theme',
        headers: { cookie },
        payload: body,
      });

      expect(res.statusCode).toBe(400);
      expect(await themeColumn(t, user.id)).toBeNull();
    });

    it('sets the Theme, returns it, and the session carries it; null clears it', async () => {
      const { cookie, user } = await signUp(t);

      const set = await t.inject({
        method: 'PUT',
        url: '/api/me/theme',
        headers: { cookie },
        payload: { theme: 'corporate' },
      });

      expect(set.statusCode).toBe(200);
      expect(set.json()).toEqual({ theme: 'corporate' });
      expect(await themeColumn(t, user.id)).toBe('corporate');
      expect(await sessionTheme(t, cookie)).toBe('corporate');

      const cleared = await t.inject({
        method: 'PUT',
        url: '/api/me/theme',
        headers: { cookie },
        payload: { theme: null },
      });

      expect(cleared.statusCode).toBe(200);
      expect(cleared.json()).toEqual({ theme: null });
      expect(await themeColumn(t, user.id)).toBeNull();
      expect(await sessionTheme(t, cookie)).toBeNull();
    });

    it("changes only the caller's own Theme", async () => {
      const alice = await signUp(t);
      const bob = await signUp(t);

      const res = await t.inject({
        method: 'PUT',
        url: '/api/me/theme',
        headers: { cookie: alice.cookie },
        payload: { theme: 'fantasy' },
      });

      expect(res.statusCode).toBe(200);
      expect(await themeColumn(t, alice.user.id)).toBe('fantasy');
      expect(await themeColumn(t, bob.user.id)).toBeNull();
    });
  });
});

describe('PUT /api/me/theme when the update matches no users row', () => {
  const events: ErrorEvent[] = [];
  const t = setupTestApp({ errorEvents: events });

  beforeAll(() => t.migrate());
  beforeEach(() => t.reset());
  afterAll(() => t.close());

  it('is a 500, reported as a missing users row, and changes nothing', async () => {
    const { cookie, user } = await signUp(t);

    // The session stays valid, but a trigger skips the update of this user's row, as if the row
    // had gone between the session lookup and the update. (Deleting the user would cascade to
    // its sessions: a 401 before the handler runs.)
    const name = `skip_${crypto.randomUUID().replaceAll('-', '')}`;
    await t.db.execute(
      sql.raw(
        `create function ${name}() returns trigger language plpgsql as $$ begin return null; end $$`,
      ),
    );
    await t.db.execute(
      sql.raw(
        `create trigger ${name} before update on users for each row ` +
          `when (old.id = '${user.id}') execute function ${name}()`,
      ),
    );

    try {
      const res = await t.inject({
        method: 'PUT',
        url: '/api/me/theme',
        headers: { cookie },
        payload: { theme: 'corporate' },
      });

      expect(res.statusCode).toBe(500);
    } finally {
      await t.db.execute(sql.raw(`drop trigger ${name} on users`));
      await t.db.execute(sql.raw(`drop function ${name}()`));
    }

    await Sentry.flush(2000);

    const values = events.flatMap((event) => event.exception?.values ?? []);
    expect(values.map((value) => value.value)).toContain('The signed-in user has no users row');
    expect(await themeColumn(t, user.id)).toBeNull();
  });
});
