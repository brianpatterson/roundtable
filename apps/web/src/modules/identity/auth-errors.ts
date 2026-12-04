// Better Auth's codes, compared here and nowhere else (ADR-0102: identity owns Better Auth). Each
// function turns what Better Auth sent into a key of the `identity` catalog; the pages translate it
// when they render.

/** The codes identity has words for, as Better Auth sends them. */
const handledCodes = [
  'INVALID_EMAIL_OR_PASSWORD',
  'PASSWORD_TOO_SHORT',
  'PASSWORD_TOO_LONG',
  'INVALID_EMAIL',
  'INVALID_TOKEN',
] as const;

export type AuthErrorCode = (typeof handledCodes)[number];

/** Every error identity has words for: a handled code, or any 429. */
export type AuthError = AuthErrorCode | 'tooManyRequests';

export type AuthErrorKey = `common.authError.${AuthError}`;

export type RedirectErrorKey =
  `signInPage.redirectError.${'invalidToken' | 'accountNotLinked' | 'other'}`;

/** What `authClient` answers with when a call fails. */
export interface BetterAuthError {
  readonly code?: string | undefined;
  readonly status: number;
}

/**
 * The key for an error identity has words for, or null for any other: the page then shows the
 * `errors` namespace's `generic`. A 429 is identity's rate limits, whatever its code.
 */
export function authErrorKey(error: BetterAuthError): AuthErrorKey | null {
  if (error.status === 429) return 'common.authError.tooManyRequests';

  const code = handledCodes.find((handled) => handled === error.code);

  return code ? `common.authError.${code}` : null;
}

/** Signing in before confirming the email: a notice, not an error. */
export function isEmailNotVerified(error: BetterAuthError): boolean {
  return error.code === 'EMAIL_NOT_VERIFIED';
}

/**
 * The key for a failed redirect from the API (`/?error=…`): a bad confirmation link, or a
 * GitHub/Google sign-in that couldn't complete. Null when there's no error.
 */
export function redirectErrorKey(param: string | null): RedirectErrorKey | null {
  if (!param) return null;

  if (param === 'INVALID_TOKEN' || param === 'TOKEN_EXPIRED') {
    return 'signInPage.redirectError.invalidToken';
  }

  if (param === 'account_not_linked') return 'signInPage.redirectError.accountNotLinked';

  return 'signInPage.redirectError.other';
}
