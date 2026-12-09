import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Application } from '@roundtable/contract';
import { eq, sql } from 'drizzle-orm';
import { Option } from 'effect';
import { env, linkPath, setupTestApp, signUp, signUpUnverified, takeEmail } from '#test/helpers';
import { isContested } from './better-auth.js';
import { users } from './schema.js';

/** As it arrives on the wire (dates as strings). */
type ApplicationJson = typeof Application.Encoded;

/** Better Auth's answer to a sign-up, as it arrives on the wire. */
interface SignUpJson {
  token: string | null;
  user: {
    id: string;
    email: string;
    name: string;
    image: string | null;
    emailVerified: boolean;
    createdAt: string;
    updatedAt: string;
  };
}

const t = setupTestApp();

beforeAll(() => t.migrate());

beforeEach(() => t.reset());

afterAll(() => t.close());

describe('authentication', () => {
  it('rejects application requests without a session', async () => {
    for (const [method, url] of [
      ['GET', '/api/applications'],
      ['POST', '/api/applications'],
      ['GET', '/api/applications/00000000-0000-4000-8000-000000000000'],
      ['PATCH', '/api/applications/00000000-0000-4000-8000-000000000000'],
      ['DELETE', '/api/applications/00000000-0000-4000-8000-000000000000'],
    ] as const) {
      const res = await t.inject({ method, url, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('rejects a forged session cookie', async () => {
    const res = await t.inject({
      method: 'GET',
      url: '/api/applications',
      headers: { cookie: 'better-auth.session_token=forged.value' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('signs in with email and password', async () => {
    const { email, password } = await signUp(t);

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, password },
    });

    expect(res.statusCode).toBe(200);
    expect(res.cookies.some((c) => c.name.endsWith('session_token') && c.httpOnly)).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const { email } = await signUp(t);

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, password: 'wrong password here' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('rejects a cookie-authenticated request from an untrusted origin (CSRF)', async () => {
    // A cross-site attacker can make the browser attach the victim's cookie, but not fake Origin.
    const { cookie } = await signUp(t);

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { cookie, origin: 'https://evil.example' },
      payload: {},
    });

    expect(res.statusCode).toBe(403);
  });

  it('sends a password reset link', async () => {
    const { email } = await signUp(t);

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, redirectTo: '/reset-password' },
    });

    expect(res.statusCode).toBe(200);
    expect((await takeEmail(t, email, 'Reset your')).text).toContain('/reset-password');
  });

  it('signs out other devices after a password reset', async () => {
    const { email, cookie } = await signUp(t);
    await t.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, redirectTo: '/reset-password' },
    });

    const token = new URL(
      (await takeEmail(t, email, 'Reset your')).text.match(/https?:\/\/\S+/)![0],
    ).pathname
      .split('/')
      .pop();

    const reset = await t.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { token, newPassword: 'a brand new password' },
    });

    expect(reset.statusCode).toBe(200);
    const res = await t.inject({ method: 'GET', url: '/api/applications', headers: { cookie } });
    expect(res.statusCode).toBe(401);
  });
});

describe('email verification', () => {
  it('emails a link on sign-up and does not sign in until it is clicked', async () => {
    const { email, res } = await signUpUnverified(t);
    expect(res.cookies.some((c) => c.name.endsWith('session_token'))).toBe(false);
    expect((await takeEmail(t, email, 'Confirm your email')).text).toContain(
      '/api/auth/verify-email?token=',
    );
  });

  it('refuses an unverified sign-in and sends a fresh link', async () => {
    const { email, password } = await signUpUnverified(t);
    await takeEmail(t, email, 'Confirm your email');

    const res = await t.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: env.BETTER_AUTH_URL },
      payload: { email, password },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json<{ code: string }>().code).toBe('EMAIL_NOT_VERIFIED');
    expect(await takeEmail(t, email, 'Confirm your email')).toBeDefined();
  });

  it('signs in and redirects home when the link is clicked', async () => {
    const { email } = await signUpUnverified(t);

    const res = await t.inject({
      method: 'GET',
      url: linkPath(await takeEmail(t, email, 'Confirm your email')),
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
    expect(res.cookies.some((c) => c.name.endsWith('session_token') && c.httpOnly)).toBe(true);
  });

  // Account enumeration: only `requireEmailVerification` makes Better Auth answer a duplicate
  // sign-up like a new one, instead of with USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL. This pins it,
  // for the verified account an attacker wants to confirm as well as for an unverified one.
  it.each([
    {
      account: 'verified',
      existing: async () => (await signUp(t)).email,
      // Its owner gets nothing: the sign-up changed nothing.
      emails: [],
    },
    {
      account: 'unverified',
      existing: async () => {
        const { email } = await signUpUnverified(t);
        await takeEmail(t, email, 'Confirm your email');

        return email;
      },
      // The sign-up removes the unconfirmed one's password and sends the address a fresh link.
      emails: ['Confirm your email for Roundtable'],
    },
  ])(
    'answers a sign-up with a $account account’s email like a new one',
    async ({ existing, emails }) => {
      const signUpAs = (email: string) =>
        t.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers: { origin: env.BETTER_AUTH_URL },
          payload: { email, password: 'another horse battery', name: 'Someone Else' },
        });

      const email = await existing();

      const duplicate = await signUpAs(email);
      const fresh = await signUpAs(`user-${crypto.randomUUID()}@example.com`);
      const freshBody = fresh.json<SignUpJson>();

      expect(duplicate.statusCode).toBe(fresh.statusCode);
      // The same fields and values, except those that differ for any two sign-ups.
      expect(duplicate.json()).toEqual({
        ...freshBody,
        user: {
          ...freshBody.user,
          id: expect.any(String),
          email,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        },
      });
      expect(duplicate.cookies.map((c) => c.name)).toEqual(fresh.cookies.map((c) => c.name));
      await t.settled();
      expect(t.sentEmails.filter((e) => e.to === email).map((e) => e.subject)).toEqual(emails);
    },
  );

  describe('a second sign-up with the email of an unconfirmed one', () => {
    const signIn = (email: string, password: string) =>
      t.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { email, password },
      });

    const click = (link: string) => t.inject({ method: 'GET', url: link });

    const resetPassword = async (email: string, newPassword: string) => {
      await t.inject({
        method: 'POST',
        url: '/api/auth/request-password-reset',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { email, redirectTo: '/reset-password' },
      });

      const token = new URL(
        (await takeEmail(t, email, 'Reset your')).text.match(/https?:\/\/\S+/)![0],
      ).pathname
        .split('/')
        .pop();

      return t.inject({
        method: 'POST',
        url: '/api/auth/reset-password',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { token, newPassword },
      });
    };

    const signUpTwice = async () => {
      const first = await signUpUnverified(t, undefined, 'first horse battery');
      const firstLink = linkPath(await takeEmail(t, first.email, 'Confirm your email'));
      await signUpUnverified(t, first.email, 'second horse battery');
      const secondLink = linkPath(await takeEmail(t, first.email, 'Confirm your email'));

      return { email: first.email, firstLink, secondLink };
    };

    it('leaves the account with neither password, before and after it is confirmed', async () => {
      const { email, secondLink } = await signUpTwice();

      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(401);
      expect((await click(secondLink)).statusCode).toBe(302);
      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(401);
    });

    it.each(['firstLink', 'secondLink'] as const)(
      'signs in whoever clicks the %s, the address’s owner',
      async (which) => {
        const links = await signUpTwice();

        const res = await click(links[which]);

        expect(res.statusCode).toBe(302);
        expect(res.cookies.some((c) => c.name.endsWith('session_token') && c.value)).toBe(true);
      },
    );

    it('lets the owner set a password of their own with a reset', async () => {
      const { email, secondLink } = await signUpTwice();
      await click(secondLink);

      expect((await resetPassword(email, 'owner horse battery')).statusCode).toBe(200);
      expect((await signIn(email, 'owner horse battery')).statusCode).toBe(200);
      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
    });

    it('sends no link when either password is tried afterwards', async () => {
      const { email } = await signUpTwice();

      await signIn(email, 'first horse battery');
      await signIn(email, 'second horse battery');
      await t.settled();

      expect(t.sentEmails.filter((e) => e.to === email)).toEqual([]);
    });

    it('works the same when the second spells the email in capitals', async () => {
      const { email } = await signUpUnverified(t, undefined, 'first horse battery');
      await takeEmail(t, email, 'Confirm your email');

      await signUpUnverified(t, email.toUpperCase(), 'second horse battery');

      expect(await takeEmail(t, email, 'Confirm your email')).toBeDefined();
      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
    });

    it('changes nothing when Better Auth refuses the second sign-up', async () => {
      const { email } = await signUpUnverified(t, undefined, 'first horse battery');
      const link = linkPath(await takeEmail(t, email, 'Confirm your email'));

      const refused = await t.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { email, password: 'short', name: 'Someone' },
      });

      expect(refused.statusCode).toBe(400);
      await click(link);
      expect((await signIn(email, 'first horse battery')).statusCode).toBe(200);
    });

    it('leaves a confirmed account as it is', async () => {
      const { email, password } = await signUp(t);

      await signUpUnverified(t, email, 'second horse battery');

      expect((await signIn(email, password)).statusCode).toBe(200);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(401);
    });

    it('keeps the data of an unconfirmed account that has some, and signs out its sessions', async () => {
      const { email, cookie } = await signUp(t);
      await t.inject({
        method: 'POST',
        url: '/api/applications',
        headers: { cookie },
        payload: { company: 'Kept Co', jobTitle: 'Engineer' },
      });
      // An account from before confirmation was required: it has data and no confirmed email.
      await t.db.update(users).set({ emailVerified: false }).where(eq(users.email, email));

      await signUpUnverified(t, email, 'second horse battery');

      const before = await t.inject({
        method: 'GET',
        url: '/api/applications',
        headers: { cookie },
      });

      expect(before.statusCode).toBe(401);

      const owner = await click(linkPath(await takeEmail(t, email, 'Confirm your email')));
      const ownerCookie = owner.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

      const list = await t.inject({
        method: 'GET',
        url: '/api/applications',
        headers: { cookie: ownerCookie },
      });

      expect(list.json<Application[]>().map((a) => a.company)).toEqual(['Kept Co']);
    });

    it('leaves neither password when the two sign-ups arrive at once', async () => {
      const email = `user-${crypto.randomUUID()}@example.com`;

      const signUpWith = (password: string) =>
        t.inject({
          method: 'POST',
          url: '/api/auth/sign-up/email',
          headers: { origin: env.BETTER_AUTH_URL },
          payload: { email, password, name: 'Someone' },
        });

      const answers = await Promise.all([
        signUpWith('first horse battery'),
        signUpWith('second horse battery'),
      ]);

      // Both looked the email up before either created it: one insert lost.
      expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 422]);
      await click(linkPath(await takeEmail(t, email, 'Confirm your email')));

      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(401);
    });
  });

  // Sign-ups Better Auth doesn't complete: the `after` hook must leave them as Better Auth answered.
  describe('a sign-up Better Auth does not complete', () => {
    const signUpAs = (payload: Record<string, string>) =>
      t.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload,
      });

    /** Runs `use` while Postgres refuses every insert into `table`, as a failing database would. */
    async function refusingInserts(table: 'users' | 'accounts', use: () => Promise<void>) {
      await t.db.execute(
        sql`create or replace function refuse_insert() returns trigger language plpgsql as $$ begin raise exception 'insert refused'; end $$`,
      );
      await t.db.execute(
        sql`create trigger refuse_insert before insert on ${sql.identifier(table)} for each row execute function refuse_insert()`,
      );

      try {
        await use();
      } finally {
        await t.db.execute(sql`drop trigger refuse_insert on ${sql.identifier(table)}`);
        await t.db.execute(sql`drop function refuse_insert()`);
      }
    }

    it('answers one without an email with a 400', async () => {
      const res = await signUpAs({ password: 'correct horse battery', name: 'Someone' });

      expect(res.statusCode).toBe(400);
    });

    it('answers one whose user cannot be stored with a 422, and sends nothing', async () => {
      const email = `user-${crypto.randomUUID()}@example.com`;

      await refusingInserts('users', async () => {
        const res = await signUpAs({ email, password: 'correct horse battery', name: 'Someone' });

        expect(res.statusCode).toBe(422);
        expect(res.json<{ code: string }>().code).toBe('FAILED_TO_CREATE_USER');
      });

      await t.settled();
      expect(t.sentEmails.filter((e) => e.to === email)).toEqual([]);
    });

    it('leaves no account behind when its password cannot be stored', async () => {
      const email = `user-${crypto.randomUUID()}@example.com`;

      await refusingInserts('accounts', async () => {
        const res = await signUpAs({ email, password: 'first horse battery', name: 'Someone' });

        expect(res.statusCode).toBe(500);
      });

      // The next sign-up for the email is a new one: it creates the account, with its password.
      await signUpUnverified(t, email, 'second horse battery');
      await t.inject({
        method: 'GET',
        url: linkPath(await takeEmail(t, email, 'Confirm your email')),
      });

      const signIn = await t.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: env.BETTER_AUTH_URL },
        payload: { email, password: 'second horse battery' },
      });

      expect(signIn.statusCode).toBe(200);
    });
  });

  it('redirects with an error for a bad link', async () => {
    const res = await t.inject({
      method: 'GET',
      url: '/api/auth/verify-email?token=not-a-real-token&callbackURL=%2F',
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/^\/\?error=/);
    expect(res.cookies.some((c) => c.name.endsWith('session_token'))).toBe(false);
  });
});

describe('per-user data', () => {
  it("keeps each user's applications private", async () => {
    const alice = await signUp(t);
    const bob = await signUp(t);

    const created = await t.inject({
      method: 'POST',
      url: '/api/applications',
      headers: { cookie: alice.cookie },
      payload: { company: 'Alice Co', jobTitle: 'SWE' },
    });

    const { id } = created.json<ApplicationJson>();

    const bobList = await t.inject({
      method: 'GET',
      url: '/api/applications',
      headers: { cookie: bob.cookie },
    });

    expect(bobList.json()).toEqual([]);

    for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
      const res = await t.inject({
        method,
        url: `/api/applications/${id}`,
        headers: { cookie: bob.cookie },
        payload: method === 'PATCH' ? { status: 'rejected' } : undefined,
      });

      expect(res.statusCode, method).toBe(404);
    }

    const aliceView = await t.inject({
      method: 'GET',
      url: `/api/applications/${id}`,
      headers: { cookie: alice.cookie },
    });

    expect(aliceView.json<ApplicationJson>().status).toBe('applied');
  });
});

describe('isContested', () => {
  const pending = { id: 'a', emailVerified: false };
  const answered = (id: string) => Option.some(id);

  it.each([
    [
      'a duplicate of a pending password account',
      pending,
      ['credential'],
      answered('b'),
      false,
      true,
    ],
    ['a lost race for one', pending, ['credential'], Option.none(), true, true],
    ['the account it just created', pending, ['credential'], answered('a'), false, false],
    ['a refused sign-up', pending, ['credential'], Option.none(), false, false],
    [
      'a confirmed account',
      { id: 'a', emailVerified: true },
      ['credential'],
      answered('b'),
      false,
      false,
    ],
    [
      'one that also opens with GitHub',
      pending,
      ['credential', 'github'],
      answered('b'),
      false,
      false,
    ],
    ['one that opens only with GitHub', pending, ['github'], answered('b'), true, false],
  ])('%s', (_case, existing, signIns, answeredId, lostRace, expected) => {
    expect(isContested(existing, signIns, answeredId, lostRace)).toBe(expected);
  });
});
