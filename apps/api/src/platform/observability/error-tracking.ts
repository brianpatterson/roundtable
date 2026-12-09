import * as Sentry from '@sentry/node';
import { Cause, Effect, ErrorReporter, Layer, Redacted, Schema } from 'effect';
import { HttpServerError } from 'effect/http';
import type { Env } from '../config/env.js';
import {
  causeChain,
  describeError,
  postgresFields,
  redactQueryParams,
  redactRequestText,
} from './redact.js';

/**
 * Error tracking with Sentry (ADR-0019): unexpected errors (5xx, crashes in auth, failed email
 * sends) become grouped issues with stack traces, and Sentry emails when a new one appears.
 * Errors only: no performance tracing, no request bodies, no cookies or IPs.
 *
 * Without SENTRY_DSN (development, tests) nothing is initialized, and every Sentry call
 * elsewhere in the code is a no-op.
 */
export function initErrorTracking(env: Env, overrides: Partial<Sentry.NodeOptions> = {}) {
  if (!env.SENTRY_DSN) return false;
  Sentry.init({
    dsn: Redacted.value(env.SENTRY_DSN),
    environment: env.NODE_ENV ?? 'development',
    release: env.SENTRY_RELEASE,
    // v11's defaults collect cookies, bodies, query strings and local variables (minus values
    // Sentry recognizes as secrets). We send stack traces and a few harmless headers only.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { allow: ['user-agent', 'content-type', 'origin'] },
        response: false,
      },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
    },
    // No breadcrumbs from console.*: libraries (Better Auth) console.error whole error objects,
    // query parameters included. Our own logs go through pino, not the console.
    integrations: (defaults) => defaults.filter((integration) => integration.name !== 'Console'),
    beforeSend: scrubEvent,
    ...overrides,
  });

  return true;
}

// Breadcrumb data is the integration's own record (`Record<string, any>`).
const isString = Schema.is(Schema.String);

/**
 * Second line of defence, in case an integration attaches more than `dataCollection` allows.
 * Removes secrets that can ride along in a request: query strings carry one-time tokens
 * (`/verify-email?token=…`, which signs the holder in), the reset link carries one in its path
 * (`/reset-password/<token>`, in the url, the transaction name and Effect's error messages), and
 * headers can carry cookies. Any text that can name the request's URL (the transaction,
 * exception values, breadcrumbs) loses query strings, fragments, user names and what follows
 * the reset route (redactRequestText).
 */
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T, hint?: Sentry.EventHint): T {
  const request = event.request;

  if (event.transaction) event.transaction = redactRequestText(event.transaction);

  if (request) {
    if (request.url) request.url = redactRequestText(request.url.replace(/[?#].*/s, ''));
    delete request.query_string;
    delete request.cookies;
    delete request.data;

    if (request.headers) {
      for (const name of Object.keys(request.headers)) {
        if (/^(cookie|authorization|x-forwarded-for)$/i.test(name)) delete request.headers[name];
      }
    }
  }

  // Database query parameters can be credentials (see redact.ts). With the original error at
  // hand, each exception in the chain is matched to its error and gets the values' shapes;
  // anything unmatched still loses its values. Effect's HttpServerError messages name the
  // request's path ("InternalError (GET /api/auth/reset-password/…)"), and a library's message
  // can quote the whole URL, so URLs are redacted too.
  const original = hint?.originalException instanceof Error ? hint.originalException : undefined;

  const described = new Map(
    (original ? causeChain(original) : []).map((e) => [e.message, describeError(e).message]),
  );

  // Stryker disable next-line ArrayDeclaration: a string in place of the empty list has no `value`, so the loop changes nothing either way
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) {
      exception.value = redactRequestText(
        described.get(exception.value) ?? redactQueryParams(exception.value),
      );
    }
  }

  const postgres = original && postgresFields(original);

  if (postgres) event.contexts = { ...event.contexts, postgres };

  // Stryker disable next-line ArrayDeclaration: a string in place of the empty list has no `message` or `data`, so the loop changes nothing either way
  for (const breadcrumb of event.breadcrumbs ?? []) {
    if (breadcrumb.message) {
      breadcrumb.message = redactRequestText(redactQueryParams(breadcrumb.message));
    }

    const url = breadcrumb.data?.url;

    if (breadcrumb.data && isString(url)) breadcrumb.data.url = redactRequestText(url);
  }

  return event;
}

/**
 * Sends the failures Effect reports (defects and unhandled errors at the HTTP boundary) to Sentry.
 * ErrorReporter.make already skips errors marked `ErrorReporter.ignore` (expected 401/404s), so
 * only unexpected failures arrive here; scrubEvent then runs on each one like on any other event.
 * Our own instead of @sentry/effect (alpha): this is all of it we use.
 */
const reporterLayer = ErrorReporter.layer(
  [
    ErrorReporter.make(({ cause, error, attributes }) => {
      // The original failure, not Effect's pretty-printed copy: scrubEvent matches each
      // exception in the chain to its original error to show query values as kinds.
      const original = Cause.squash(cause);

      // A body past the size limit is the client's mistake, answered 413. An HttpApi endpoint
      // reads its payload with Effect.orDie, so it arrives here as a defect: not one of ours.
      if (
        HttpServerError.isHttpServerError(original) &&
        original.reason instanceof HttpServerError.RequestParseError &&
        original.reason.reason === 'BodyTooLarge'
      )
        return;

      // `attributes` are what the error declares with ErrorReporter.attributes (e.g. the email
      // kind): our own fields, never user data.
      Sentry.captureException(original instanceof Error ? original : error, {
        // Stryker disable next-line StringLiteral: Sentry ignores an empty level, and an exception's event is 'error' by default
        level: 'error',
        extra: attributes,
      });
    }),
  ],
  { mergeWithExisting: true },
);

/**
 * Error tracking for the App's lifetime: starts Sentry when built (only with SENTRY_DSN) and
 * reports Effect's failures to it, then flushes queued events and closes it when released.
 * Sentry has one client per process, so run at most one App with error tracking at a time.
 * `overrides` are for tests (a transport or beforeSend that captures events instead of sending
 * them).
 */
export const errorTrackingLayer = (env: Env, overrides: Partial<Sentry.NodeOptions> = {}) =>
  Layer.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => initErrorTracking(env, overrides)),
      (started) => (started ? Effect.promise(() => Sentry.close(2000)) : Effect.void),
    ).pipe(Effect.map((started) => (started ? reporterLayer : Layer.empty))),
  );

export { Sentry };
