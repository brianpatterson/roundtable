import type { AuthError } from './auth-errors';
import type { ConnectorScope } from './clients';

// The identity module's English catalog, the `identity` namespace (ADR-0100, ADR-0102): every word the
// module shows, read with `useTranslation('identity')`. Conventions are in CLAUDE.md's rule 12. The
// provider buttons' names (GitHub, Google) stay in `SignInPage.tsx`: they're names, not words.
export const en = {
  common: {
    // While the session or a list is read.
    loading: 'Loading…',
    // A new password's rule, under the field. `{{min}}` is a limit, always above one: no plural.
    passwordHint: 'At least {{min}} characters',
    // The eye button at the end of a password field; a screen reader adds whether it's on.
    showPassword: 'Show password',
    // Better Auth's errors, keyed by its codes as they are (`auth-errors.ts` maps them), with its
    // own English. Any other code shows the `errors` namespace's `generic`.
    authError: {
      INVALID_EMAIL_OR_PASSWORD: 'Invalid email or password',
      PASSWORD_TOO_SHORT: 'Password too short',
      PASSWORD_TOO_LONG: 'Password too long',
      INVALID_EMAIL: 'Invalid email',
      INVALID_TOKEN: 'Invalid token',
      // Any 429: identity's rate limits, whatever the code.
      tooManyRequests: 'Too many requests. Please try again later.',
    } satisfies Record<AuthError, string>,
  },
  signInPage: {
    title: {
      signIn: 'Sign in',
      signUp: 'Create an account',
      forgot: 'Reset password',
    },
    submit: {
      signIn: 'Sign in',
      signUp: 'Create account',
      forgot: 'Send reset link',
    },
    continueWith: 'Continue with {{provider}}',
    // Between the provider buttons and the form.
    or: 'or',
    name: 'Name',
    email: 'Email',
    password: 'Password',
    createAccount: 'Create an account',
    forgotPassword: 'Forgot password?',
    backToSignIn: 'Back to sign in',
    notice: {
      // The API stopped accepting the session, so the user knows why they're here.
      sessionEnded: 'You were signed out. Sign in again.',
      emailNotVerified: 'Confirm your email first: check {{email}} (and spam) for the link.',
      checkEmail: 'Check {{email}} for a link to finish creating your account.',
      resetSent: 'If that email has an account, a reset link is on its way.',
    },
    // A failed redirect from the API, landing on /?error=… (`redirectErrorKey`).
    redirectError: {
      invalidToken: 'That confirmation link is invalid or has expired. Sign in to get a new one.',
      // The email already has an account that either isn't confirmed or wasn't confirmed by the
      // provider, so the two aren't joined automatically (apps/api/src/modules/identity/better-auth.ts).
      accountNotLinked:
        "That email already has an account here. Sign in with your email and password instead (confirm your email first if you haven't).",
      other: "Sign-in didn't complete. Please try again.",
    },
  },
  resetPasswordPage: {
    title: 'Choose a new password',
    invalidLink: 'This reset link is invalid or has expired.',
    // `<signIn>` is the link to the sign-in page.
    done: 'Password updated. <signIn>Sign in</signIn>',
    newPassword: 'New password',
    submit: 'Update password',
  },
  // The Connector's consent page (ADR-0097), at /connect. `{{client}}` is the app's name (Claude).
  connectPage: {
    title: 'Connect {{client}} to Roundtable?',
    canDo: '{{client}} will be able to:',
    // What each scope lets the app do, keyed by the scope as the API names it.
    scope: {
      connector:
        "Read your saved applications and their documents, suggest edits that you accept or dismiss in Roundtable, and save a job's description when you haven't",
      offline_access: 'Stay connected until you disconnect it from your account page',
    } satisfies Record<ConnectorScope, string>,
    // `<privacy>` is the link to the privacy page.
    privacy: 'Read <privacy>how Roundtable handles your data</privacy> before you allow it.',
    returnTo: "You'll go back to {{host}}.",
    // The account the app would act for.
    signedInAs: 'Signed in as {{email}}.',
    allow: 'Allow',
    deny: 'Deny',
    // Signs out and shows sign-in on this page, keeping the app's request.
    switchAccount: 'Use another account',
    // Why Allow or Deny failed.
    failed: {
      expired: 'This request has expired or was already answered. Start again from the app.',
      unreachable: "Couldn't reach Roundtable. Check your connection and try again.",
    },
    // Opened without the signed request an app's authorization adds.
    noRequest:
      'This page opens when an app asks to connect to Roundtable. Start again from the app.',
  },
  accountPage: {
    title: 'Account',
    connectClaude: {
      title: 'Connect Claude',
      intro:
        "Add Roundtable to Claude as a connector, and Claude can read your saved applications and their documents, suggest edits that you accept or dismiss here, and save a job's description when you haven't.",
      url: 'Connector URL',
      copy: 'Copy',
      // The Copy button's accessible name says what it copies.
      copyUrl: 'Copy the connector URL',
      copied: 'Connector URL copied.',
      copyFailed: 'Couldn’t copy the URL. Select it and copy it instead.',
      // The steps in claude.ai, in order.
      steps: {
        settings: 'In Claude, open Settings, then Connectors.',
        add: 'Choose Add custom connector.',
        name: 'Name it Roundtable and paste the URL above.',
        allow: 'When Claude asks, sign in to Roundtable and allow it.',
      },
      // `<privacy>` is the link to the privacy page.
      privacy: 'Read <privacy>how Roundtable handles your data</privacy> before you connect it.',
    },
    connectedApps: 'Connected apps',
    // How to connect, when nothing is.
    noApps:
      "No apps are connected. To use Roundtable from Claude, add it as a connector in Claude's settings.",
    connectedAt: 'Connected {{date}}',
    lastUsedAt: 'Last used {{date}}',
    // The button's accessible name names the app.
    disconnect: 'Disconnect',
    disconnectApp: 'Disconnect {{client}}',
  },
  authGate: {
    signOutFailed: "Couldn't sign out. Check your connection and try again.",
  },
};
