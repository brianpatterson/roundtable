import { Cause, Context, Effect, ErrorReporter, Layer, Option, Redacted, Schema } from 'effect';
import { PASSWORD_MIN_LENGTH, nulPath, type AuthProvider } from '@roundtable/contract';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware, sendVerificationEmailFn } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { PromiseDatabase, type Db } from '../../platform/database/promise.js';
import {
  accounts,
  oauthAccessTokens,
  oauthClientAssertions,
  oauthClientResources,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  oauthResources,
  sessions,
  users,
  verifications,
} from './schema.js';
import { oauthServerPlugins, type MetadataFetch } from './oauth-server.js';
import { Mailer, type Email, type SendEmail } from '../email/index.js';
import type { Env } from '../../platform/config/env.js';
import { limitingBodySize } from '../../platform/http/body-limit.js';
import { betterAuthLogger, type Log } from '../../platform/observability/logging.js';

interface ConfiguredProvider {
  readonly name: AuthProvider;
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
}

/**
 * The social sign-in providers whose credentials are set: the one rule both the auth-config
 * endpoint (which buttons the sign-in page shows) and Better Auth (which ones it accepts) read.
 * A new provider is one entry here, plus its name in the contract's AuthProvider.
 */
export function configuredProviders(env: Env): ConfiguredProvider[] {
  const candidates = [
    { name: 'github', clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    { name: 'google', clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
  ] as const;

  return candidates.flatMap(({ name, clientId, clientSecret }) =>
    clientId && clientSecret ? [{ name, clientId, clientSecret }] : [],
  );
}

function socialProviders(env: Env): NonNullable<BetterAuthOptions['socialProviders']> {
  return Object.fromEntries(
    configuredProviders(env).map(({ name, clientId, clientSecret }) => [
      name,
      { clientId, clientSecret: Redacted.value(clientSecret) },
    ]),
  );
}

/**
 * An unexpected failure inside Better Auth (a 5xx: the database down, a bug). Its handler sits
 * outside our routes' error handling, so reportingFailures reports it. `cause` is the
 * original error, so its stack and Postgres fields reach Sentry (redacted like any other).
 */
export class BetterAuthFailed extends Schema.TaggedError<
  BetterAuthFailed,
  { readonly brand: unique symbol }
>()('BetterAuthFailed', { cause: Schema.Defect() }) {
  override readonly message = 'Unexpected error in Better Auth';

  // Which part of the app failed, for triage: never user data.
  get [ErrorReporter.attributes]() {
    return { source: 'better-auth' };
  }
}

const readSignUpEmail = Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String }));

/** The user a sign-up answered with; an error answer (a refused sign-up) has none. */
const readSignedUpUser = Schema.decodeUnknownOption(
  Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
);

/**
 * The error Better Auth answers when its insert of the new user fails: after all its checks, so
 * the sign-up was accepted, and another sign-up for the same email created the user first.
 */
const readLostRace = Schema.decodeUnknownOption(
  Schema.Struct({ body: Schema.Struct({ code: Schema.Literal('FAILED_TO_CREATE_USER') }) }),
);

/**
 * Whether a sign-up Better Auth accepted leaves the email to an account someone else made, which
 * no one has confirmed and which opens only with its password: Better Auth answered with another
 * user (`answeredId`: its answer to a duplicate) or lost the race to create it. An account that
 * also opens another way (GitHub, Google) isn't the sign-up's to settle: its other sign-in would
 * keep it open after the owner confirmed.
 */
export function isContested(
  existing: { readonly id: string; readonly emailVerified: boolean },
  signIns: ReadonlyArray<string>,
  answeredId: Option.Option<string>,
  lostRace: boolean,
): boolean {
  if (existing.emailVerified || signIns.some((provider) => provider !== 'credential')) return false;

  return lostRace || Option.exists(answeredId, (id) => id !== existing.id);
}

/**
 * Removes the password of the account with id `userId` and signs out its sessions, so it opens
 * only through its emailed links (and a reset, which sets a new password). Its data stays.
 */
export async function dropPassword(db: Db, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
  });
}

export function createAuth(
  db: Db,
  env: Env,
  sendEmail: SendEmail,
  log: Log,
  metadataFetch?: MetadataFetch,
) {
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: Redacted.value(env.BETTER_AUTH_SECRET),
    database: drizzleAdapter(db, {
      // Stryker disable next-line StringLiteral: another provider only changes ILIKE to LOWER() LIKE (same matches), JSON, array and UUID-id handling, and dates in text columns, none of which our tables have
      provider: 'pg',
      // A sign-up's user and its password are written together, so a sign-up that loses the race
      // to create the same user sees both once it fails (the `after` hook relies on it).
      transaction: true,
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        // The Connector's OAuth server (ADR-0097).
        oauthClient: oauthClients,
        oauthResource: oauthResources,
        oauthClientResource: oauthClientResources,
        oauthRefreshToken: oauthRefreshTokens,
        oauthAccessToken: oauthAccessTokens,
        oauthConsent: oauthConsents,
        oauthClientAssertion: oauthClientAssertions,
      },
    }),
    // The Theme column (ADR-0103) comes back with the session's user (null until set). `input:
    // false`: sign-up and update-user refuse it, so only PUT /api/me/theme sets it.
    user: { additionalFields: { theme: { type: 'string', required: false, input: false } } },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      // No session until the user clicks the emailed link: proves they own the address, which
      // account linking (below) relies on, and stops sign-ups with someone else's email. A second
      // sign-up for an unconfirmed email removes its password (the `after` hook below).
      requireEmailVerification: true,
      // A reset means the password may have leaked: sign out every other device.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          kind: 'password-reset',
          to: user.email,
          subject: 'Reset your Roundtable password',
          text: `Reset your password: ${url}\n\nIf you didn't ask for this, ignore this email.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // An unverified user who tries to sign in (or lost the first email) gets a fresh link.
      sendOnSignIn: true,
      // Clicking the link signs them in, instead of making them type the password again.
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail({
          kind: 'verification',
          to: user.email,
          subject: 'Confirm your email for Roundtable',
          text: `Confirm your email to finish signing up: ${url}\n\nThe link expires in 1 hour. If you didn't sign up, ignore this email.`,
        });
      },
    },
    socialProviders: socialProviders(env),
    plugins: oauthServerPlugins(env, metadataFetch),
    hooks: {
      // A sign-up Better Auth accepted, for an email whose account no one has confirmed: it
      // answered as for a new one and changed nothing, so the account would keep the first
      // sign-up's password, whoever chose it, and the owner's click on the link would hand it to
      // them. Two people have claimed the email and only its owner can click the link, so the
      // password goes, with its sessions: the link signs the owner in, and a reset gives them a
      // password of their own. It runs after Better Auth's checks, so a refused sign-up changes
      // nothing; nothing is deleted, so an account with data keeps it. (isContested says which.)
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return;

        const body = readSignUpEmail(ctx.body);
        const answeredId = Option.map(readSignedUpUser(ctx.context.returned), (r) => r.user.id);
        const lostRace = Option.isSome(readLostRace(ctx.context.returned));

        // Refused (an error other than a lost race): nothing changed, and nothing will.
        if (Option.isNone(body) || (Option.isNone(answeredId) && !lostRace)) return;

        const found = await ctx.context.internalAdapter.findUserByEmail(
          // Stryker disable next-line MethodExpression: findUserByEmail lowercases the email itself, so an uppercased one finds the same user
          body.value.email.toLowerCase(),
          { includeAccounts: true },
        );

        // Stryker disable next-line ArrayDeclaration: the fallback is used only when no user was found, and then the line below returns before reading it
        const signIns = found?.accounts.map((account) => account.providerId) ?? [];

        if (!found || !isContested(found.user, signIns, answeredId, lostRace)) return;

        await dropPassword(db, found.user.id);
        // The owner may be the one who just signed up, waiting for a link.
        await sendVerificationEmailFn(ctx, found.user);
      }),
    },
    // Let a user who signed up with email later sign in with GitHub/Google using the same email,
    // instead of creating a second account. Only when BOTH sides have verified it: the provider
    // (Better Auth's default without `trustedProviders`) and our account
    // (`requireLocalEmailVerified`, on by default). Listing providers as trusted skips the
    // provider check: a GitHub account showing someone's address without having verified it would
    // be signed into their account (oauth.test.ts).
    // Stryker disable next-line ObjectLiteral: both settings are Better Auth's defaults, so an empty object configures the same; spelled out so a change to the defaults can't loosen linking unseen
    account: { accountLinking: { enabled: true, requireLocalEmailVerified: true } },
    // Better Auth silently disables its CSRF origin check when NODE_ENV=test. Force it on so the
    // test suite exercises the same protection as production.
    advanced: { disableOriginCheck: false },
    // Per client IP, in memory, production only (Better Auth's defaults are per minute, which
    // still allows thousands of emails a day from one machine). the email module adds per-address
    // and daily caps that survive restarts. ADR-0018.
    rateLimit: {
      customRules: {
        '/request-password-reset': { window: 3600, max: 5 },
        '/send-verification-email': { window: 3600, max: 5 },
        '/sign-up/email': { window: 3600, max: 10 },
        // The Connector's authorize endpoint (ADR-0097), as Better Auth limits sign-in.
        '/oauth2/authorize': { window: 10, max: 3 },
      },
    },
    // Rethrow what its endpoints throw. Its router still answers an APIError (a 4xx like a wrong
    // password, or its own 5xx) itself; anything else (a failed query) comes out of
    // auth.handler instead of being printed to the console with the query's values, and
    // reportingFailures logs and reports it like any other failure.
    onAPIError: { throw: true },
    // Through our logger (and its redaction), not straight to the console.
    logger: betterAuthLogger(log),
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;

type WebHandler = (request: Request) => Promise<Response>;

/**
 * Better Auth's handler, with its unexpected failures passed to `onUnexpectedError`: what it
 * rethrows (answered here with a bare 500) and the 5xx it answers itself. Its 4xx answers
 * (wrong password, expired token) are normal traffic.
 */
export function reportingFailures(
  handler: WebHandler,
  onUnexpectedError: (error: Error) => void,
): WebHandler {
  return async (request) => {
    let response: Response;

    try {
      response = await handler(request);
    } catch (error) {
      onUnexpectedError(
        error instanceof Error ? error : new Error('Non-Error thrown in auth', { cause: error }),
      );

      return new Response(null, { status: 500 });
    }

    if (response.status >= 500) onUnexpectedError(new Error(`Answered ${response.status}`));

    return response;
  };
}

const readJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const NUL = '\u0000';

/**
 * Whether a request to Better Auth carries a NUL character: in its path (`%00`), its query, or
 * its body, as JSON or as a form. Better Auth reads all of them, and from the query and form too
 * (a reset token, a sign-up's fields).
 */
async function carriesNul(request: Request): Promise<boolean> {
  const url = new URL(request.url);
  const text = await request.clone().text();

  // Read the body the way Better Auth's HTTP layer (better-call) does: as JSON for a JSON content
  // type, whatever the body looks like, and as a form for anything else it accepts.
  const asJson = /^application\/([a-z0-9.+-]*\+)?json/i.test(
    request.headers.get('content-type') ?? '',
  );

  const json = asJson ? readJson(text) : Option.none();
  const form = asJson ? [] : [...new URLSearchParams(text)].flat();

  return (
    /%00/i.test(url.pathname) ||
    [...url.searchParams].flat().some((part) => part.includes(NUL)) ||
    text.includes(NUL) ||
    form.some((part) => part.includes(NUL)) ||
    (Option.isSome(json) && nulPath(json.value) !== undefined)
  );
}

/**
 * Better Auth's handler, answering a request with a NUL character with a 400 instead of calling
 * it. Its routes don't go through the contract (which refuses one in every other body), and
 * Postgres can't store or look one up: a name or token with it would be a 500 and a Sentry event.
 * Needs a body read into memory first (limitingBodySize), as it reads it before Better Auth does.
 */
export function refusingNul(handler: WebHandler): WebHandler {
  return async (request) => {
    if (await carriesNul(request)) {
      return Response.json(
        { code: 'INVALID_TEXT', message: 'Text must not contain NUL characters' },
        { status: 400 },
      );
    }

    return handler(request);
  };
}

/** Better Auth as a service: its own Promise API, called at the edge (ADR-0022). */
export class BetterAuth extends Context.Service<BetterAuth, Auth>()('roundtable/BetterAuth') {
  /**
   * Better Auth calls back with Promises (its emails, its errors), so the callbacks run Effects
   * on the context this layer is built in: the same logger and error reporter as the routes.
   */
  static readonly layer = (
    env: Env,
    log: Log,
    {
      onBackgroundSend,
      metadataFetch,
    }: {
      readonly onBackgroundSend?: (sent: Promise<void>) => void;
      /** How the OAuth server fetches a client's metadata document; a test passes a fake. */
      readonly metadataFetch?: MetadataFetch;
    } = {},
  ) =>
    Layer.effect(
      BetterAuth,
      Effect.gen(function* () {
        const db = yield* PromiseDatabase;
        const { send } = yield* Mailer;
        const run = Effect.runPromiseWith(yield* Effect.context<never>());

        // Better Auth answers once its email callback returns, and only some answers send one
        // (a reset for an existing account, a sign-up for a new address). Waiting for the send
        // would make those answers slower, and say which case it was, so the send runs on after
        // the answer. With no request left to fail, it logs and reports its own failures.
        const sending = new Set<Promise<void>>();

        const sendInBackground = (email: Email) => {
          const sent = run(
            send(email).pipe(
              // The Mailer has logged and reported a failed send itself.
              Effect.catchTag('EmailSendFailed', () => Effect.void),
              Effect.catchCause((cause) =>
                Effect.logError('Email send failed', cause).pipe(
                  Effect.andThen(ErrorReporter.report(cause)),
                ),
              ),
            ),
          );

          sending.add(sent);
          // Stryker disable next-line ArrowFunction: keeping a settled send in the set changes nothing anyone sees: the finalizer's allSettled passes it at once, so only memory grows
          void sent.finally(() => sending.delete(sent));
          onBackgroundSend?.(sent);
        };

        // Sends still running finish before the App closes the database the Mailer records them in.
        yield* Effect.addFinalizer(() => Effect.promise(() => Promise.allSettled(sending)));

        const reportUnexpected = (error: Error) => {
          const cause = Cause.fail(new BetterAuthFailed({ cause: error }));

          void run(
            Effect.logError('Unexpected error in Better Auth', cause).pipe(
              Effect.andThen(ErrorReporter.report(cause)),
            ),
          );
        };

        const auth = createAuth(
          db,
          env,
          async (email) => sendInBackground(email),
          log,
          metadataFetch,
        );

        // Its route gets the body as a Web Request, past Effect's MaxBodySize: limited here.
        return {
          ...auth,
          handler: limitingBodySize(refusingNul(reportingFailures(auth.handler, reportUnexpected))),
        };
      }),
    );
}
