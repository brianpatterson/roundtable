import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { Cause, Match, Option, Schema } from 'effect';

// Drizzle's DrizzleQueryError message is "Failed query: <sql>\nparams: <values>". The values can be
// credentials: Better Auth looks sessions up by the raw token, so a failed lookup puts a live
// session token in the message. Everything that leaves the process (Sentry events, log lines)
// goes through these. They keep the SQL, which says which query failed, and replace the values
// with their shapes ("<redacted: uuid, string(32), null>") when the error object is at hand, or
// with "<redacted>" when only the text is.

/** Everything after "params: " in a Drizzle query error, up to any stack frames that follow. */
const QUERY_PARAMS = /(Failed query: [\s\S]*?\nparams: )(?!<redacted)(?:(?!\n\s+at )[\s\S])*/g;

/**
 * The same, inside a JSON string (a log line): newlines are the two characters `\n`, and the
 * match must stay within the string, so it consumes only string characters and escapes.
 */
const QUERY_PARAMS_IN_JSON =
  /(Failed query: (?:[^"\\]|\\.)*?\\nparams: )(?!<redacted)(?:(?!\\n\s+at )(?:[^"\\]|\\.))*/g;

export function redactQueryParams(text: string, replacement = '<redacted>'): string {
  return text.replace(QUERY_PARAMS, (_match, prefix: string) => prefix + replacement);
}

export function redactQueryParamsInJson(json: string): string {
  return json.replace(QUERY_PARAMS_IN_JSON, '$1<redacted>');
}

/**
 * Better Auth's password reset link carries its token in the path
 * (`/api/auth/reset-password/<token>?callbackURL=…`), and the token still resets the password
 * after the link is clicked. Effect's request log names the path (`http.url`), and Sentry names
 * it in the url, the transaction and Effect's error messages, so everything after the route goes,
 * not just the next segment: Better Auth reads the path through WHATWG URL, which resolves `.`,
 * `%2e` and `..` segments and reads `\` as `/`, so `/reset-password/./<token>` and
 * `\reset-password\<token>` run the same route. It also percent-encodes `"`, `<` and `>`, which
 * Node accepts in a request target, so a segment with a quote or one reading `<redacted>` can be
 * removed by the `..` after it too. The match ends only at what ends a URL in text: a query
 * string, a fragment, whitespace or the end, giving back a closing `)` or `):` (Effect's error
 * messages read "(GET /api/…): …"). Text already redacted matches again and comes out the same.
 */
const RESET_PASSWORD_TOKEN = /([/\\]reset-password[/\\])[^\s?#]*?(?=\)?:?(?:[\s?#]|$))/g;

/**
 * The same, inside a JSON string (a log line): a backslash is the two characters `\\` and a quote
 * is `\"`, and both are part of the path (Node accepts a `"` in a request target, and Better Auth's
 * URL parsing percent-encodes it, so `/reset-password/x"/../<token>` runs the same route). The
 * match ends at the closing quote or at any other escape, such as `\n`, so the line stays valid.
 */
const RESET_PASSWORD_TOKEN_IN_JSON =
  /((?:\/|\\\\)reset-password(?:\/|\\\\))(?:[^\s"\\?#]|\\\\|\\")*?(?=\)?:?(?:[\s"?#]|\\[^\\"]|$))/g;

/**
 * A URL or path in text, up to its query string or fragment, and what follows them. Query
 * strings carry one-time secrets (`/verify-email?token=…`, OAuth's `code` and `state`), and a
 * library's error message can quote a whole URL (undici's Request does when it refuses one).
 * A `?` or `#` counts only after a `/` and before more text in the same word: "a uuid?" stays.
 * Each word is cut at its first `?` or `#` after its first `/`, in one pass over the text (a
 * regex that backtracks from every `/` takes time in the square of a long path's length).
 */
const dropUrlQuery = (text: string) =>
  text.replace(/\S+/g, (word) => {
    const slash = word.indexOf('/');
    const query = slash === -1 ? -1 : word.slice(slash).search(/[?#]/);

    return query === -1 || slash + query === word.length - 1 ? word : word.slice(0, slash + query);
  });

/** A user name (and password) in a URL: `http://user:pass@host`. */
const URL_USER_INFO = /(\/\/)[^\s/?#@]*@/g;

/**
 * Text Sentry is sent that can name the request's URL: query strings, fragments and user names
 * go from every URL or path in it, and so does everything after the reset route.
 */
export function redactRequestText(text: string): string {
  return dropUrlQuery(text.replace(URL_USER_INFO, '$1')).replace(
    RESET_PASSWORD_TOKEN,
    '$1<redacted>',
  );
}

/** Every redaction a finished log line goes through (pino's `streamWrite` hook). */
export function redactLogLine(json: string): string {
  return redactQueryParamsInJson(json).replace(RESET_PASSWORD_TOKEN_IN_JSON, '$1<redacted>');
}

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));

/**
 * A parameter's kind without its content: enough to spot "that should have been a uuid" or
 * "this was null". The first matching case wins, so uuid comes before string.
 */
const paramKind = <A>(param: A): string =>
  Match.value<unknown>(param).pipe(
    Match.when(Match.null, () => 'null'),
    Match.when(Match.undefined, () => 'undefined'),
    Match.when(isUuid, () => 'uuid'),
    Match.when(Match.string, (value) => `string(${value.length})`),
    Match.when(Match.number, () => 'number'),
    Match.when(Match.boolean, () => 'boolean'),
    Match.when(Match.date, () => 'date'),
    Match.when(Array.isArray, (value) => `array(${value.length})`),
    Match.orElse(() => 'object'),
  );

export function describeParams(params: readonly unknown[]): string {
  return params.length ? `<redacted: ${params.map(paramKind).join(', ')}>` : '<redacted: none>';
}

/**
 * Every error in a `cause` chain, outermost first. Steps through Effect `Cause`s too: Drizzle's
 * Effect driver wraps the Postgres failure in one (EffectDrizzleQueryError → Cause → SqlError →
 * the Postgres error), and stopping there would lose why the query failed.
 */
export function causeChain(err: Error): Error[] {
  const chain: Error[] = [];
  let current: unknown = err;

  while (current instanceof Error && !chain.includes(current)) {
    chain.push(current);
    current = Cause.isCause(current.cause) ? Cause.squash(current.cause) : current.cause;
  }

  return chain;
}

/**
 * Postgres's diagnostic fields, as both drivers expose them (pg's DatabaseError, and the plain
 * error @effect/sql-pg raises). Only what describes the schema: `detail`, `hint`, `where` and
 * `internalQuery` can quote values ("Key (email)=(…) already exists"), so they're never read.
 */
const PostgresError = Schema.Struct({
  code: Schema.String.check(Schema.isPattern(/^[0-9A-Z]{5}$/)),
  severity: Schema.optional(Schema.String),
  schema: Schema.optional(Schema.String),
  table: Schema.optional(Schema.String),
  column: Schema.optional(Schema.String),
  dataType: Schema.optional(Schema.String),
  constraint: Schema.optional(Schema.String),
  routine: Schema.optional(Schema.String),
});

/** Only the fields above, so nothing else on the error object comes along. */
const readPostgresError = Schema.decodeUnknownOption(PostgresError);

/**
 * SQLSTATE class 22 (data exception) messages quote the rejected input: `invalid input syntax
 * for type uuid: "…"`. Keep the message, drop what's in quotes.
 */
const redactDataException = (err: Error, text: string) => {
  const postgres = readPostgresError(err);

  return Option.isSome(postgres) && postgres.value.code.startsWith('22')
    ? text.replace(/"[^"]*"/g, '"<redacted>"')
    : text;
};

/** The parts of an error a person reads. */
export interface ErrorText {
  message: string;
  stack: string;
}

/**
 * An error's message and stack with any Drizzle query parameters replaced by their kinds (from
 * either driver), and quoted values removed from Postgres data-exception messages.
 */
export function describeError(err: Error): ErrorText {
  const stack = redactDataException(err, err.stack ?? `${err.name}: ${err.message}`);
  const message = redactDataException(err, err.message);

  const params =
    err instanceof DrizzleQueryError || err instanceof EffectDrizzleQueryError
      ? err.params
      : undefined;

  if (!params) {
    return { message: redactQueryParams(message), stack: redactQueryParams(stack) };
  }

  // Drizzle wrote the params into the message as `${params}`, so that exact text is removed. The
  // pattern alone can't tell where they end: a text value can contain a line like a stack frame.
  const written = `\nparams: ${String(params)}`;
  const summary = describeParams(params);

  const replaceParams = (text: string) =>
    redactQueryParams(text.split(written).join(`\nparams: ${summary}`), summary);

  return { message: replaceParams(message), stack: replaceParams(stack) };
}

/** Postgres's diagnostic fields from the first database error in the chain (see PostgresError). */
export function postgresFields(err: Error) {
  for (const link of causeChain(err)) {
    const postgres = readPostgresError(link);

    if (Option.isSome(postgres)) return postgres.value;
  }

  return undefined;
}
