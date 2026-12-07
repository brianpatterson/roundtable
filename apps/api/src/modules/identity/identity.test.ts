import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Application } from '@roundtable/contract';
import { env, linkPath, setupTestApp, signUp, signUpUnverified, takeEmail } from '#test/helpers';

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
      // The sign-up replaces the unconfirmed one, so the address gets its link, as for a new one.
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

    const signUpTwice = async () => {
      const first = await signUpUnverified(t, undefined, 'first horse battery');
      const firstLink = linkPath(await takeEmail(t, first.email, 'Confirm your email'));
      await signUpUnverified(t, first.email, 'second horse battery');
      const secondLink = linkPath(await takeEmail(t, first.email, 'Confirm your email'));

      return { email: first.email, firstLink, secondLink };
    };

    it('replaces the first: only its own password signs in once confirmed', async () => {
      const { email, secondLink } = await signUpTwice();

      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
      expect((await t.inject({ method: 'GET', url: secondLink })).statusCode).toBe(302);
      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(200);
    });

    it("makes the first sign-up's link confirm nothing", async () => {
      const { email, firstLink } = await signUpTwice();

      const res = await t.inject({ method: 'GET', url: firstLink });

      expect(res.headers.location).toMatch(/^\/\?error=/);
      expect(res.cookies.some((c) => c.name.endsWith('session_token'))).toBe(false);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(403);
    });

    it('sends no link when the first password is tried afterwards', async () => {
      const { email } = await signUpTwice();

      expect((await signIn(email, 'first horse battery')).statusCode).toBe(401);
      await t.settled();
      expect(t.sentEmails.filter((e) => e.to === email)).toEqual([]);
    });

    it('replaces the first when the second spells the email in capitals', async () => {
      const { email } = await signUpUnverified(t, undefined, 'first horse battery');
      await takeEmail(t, email, 'Confirm your email');

      await signUpUnverified(t, email.toUpperCase(), 'second horse battery');
      await t.inject({
        method: 'GET',
        url: linkPath(await takeEmail(t, email, 'Confirm your email')),
      });

      expect((await signIn(email, 'second horse battery')).statusCode).toBe(200);
    });

    it('leaves a confirmed account as it is', async () => {
      const { email, password } = await signUp(t);

      await signUpUnverified(t, email, 'second horse battery');

      expect((await signIn(email, password)).statusCode).toBe(200);
      expect((await signIn(email, 'second horse battery')).statusCode).toBe(401);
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
