import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { authErrorKey, isEmailNotVerified, redirectErrorKey } from './auth-errors';

// The catalog test-setup.ts loads, as the pages read it.
const t = i18next.getFixedT(null, 'identity');

describe('authErrorKey', () => {
  it.each([
    ['INVALID_EMAIL_OR_PASSWORD', 401, 'Invalid email or password'],
    ['PASSWORD_TOO_SHORT', 400, 'Password too short'],
    ['PASSWORD_TOO_LONG', 400, 'Password too long'],
    ['INVALID_EMAIL', 400, 'Invalid email'],
    ['INVALID_TOKEN', 400, 'Invalid token'],
  ])('gives %s a key with its text in the identity catalog', (code, status, text) => {
    const key = authErrorKey({ code, status });

    expect(key).not.toBeNull();
    expect(key && i18next.exists(key, { ns: 'identity' })).toBe(true);
    expect(key && t(key)).toBe(text);
  });

  it.each([undefined, 'RATE_LIMITED', 'INVALID_EMAIL_OR_PASSWORD'])(
    'says too many requests for a 429, whatever its code (%s)',
    (code) => {
      const key = authErrorKey({ code, status: 429 });

      expect(key && t(key)).toBe('Too many requests. Please try again later.');
    },
  );

  it.each([
    ['FAILED_TO_CREATE_USER', 500],
    ['USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', 422],
    ['EMAIL_NOT_VERIFIED', 403],
    [undefined, 500],
  ])('has no key for any other code (%s), which shows the generic error', (code, status) => {
    expect(authErrorKey({ code, status })).toBeNull();
  });
});

describe('isEmailNotVerified', () => {
  it('is true only for an unconfirmed email', () => {
    expect(isEmailNotVerified({ code: 'EMAIL_NOT_VERIFIED', status: 403 })).toBe(true);
    expect(isEmailNotVerified({ code: 'INVALID_EMAIL_OR_PASSWORD', status: 401 })).toBe(false);
    expect(isEmailNotVerified({ status: 500 })).toBe(false);
  });
});

describe('redirectErrorKey', () => {
  it.each([
    [
      'INVALID_TOKEN',
      'That confirmation link is invalid or has expired. Sign in to get a new one.',
    ],
    [
      'TOKEN_EXPIRED',
      'That confirmation link is invalid or has expired. Sign in to get a new one.',
    ],
    [
      'account_not_linked',
      "That email already has an account here. Sign in with your email and password instead (confirm your email first if you haven't).",
    ],
    ['anything', "Sign-in didn't complete. Please try again."],
  ])('gives ?error=%s its text in the identity catalog', (param, text) => {
    const key = redirectErrorKey(param);

    expect(key && t(key)).toBe(text);
  });

  it('has no key when there is no error', () => {
    expect(redirectErrorKey(null)).toBeNull();
    expect(redirectErrorKey('')).toBeNull();
  });
});
