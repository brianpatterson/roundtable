// What request bodies share, whichever module they belong to.
import { Schema } from 'effect';

/** A request body as decoded: JSON, with the Dates some fields decode to and absent optionals. */
export type RequestValue =
  | Schema.Json
  | Date
  | undefined
  | ReadonlyArray<RequestValue>
  | { readonly [key: string]: RequestValue };

const isString = Schema.is(Schema.String);

const isScalar = Schema.is(
  Schema.Union([Schema.Number, Schema.Boolean, Schema.Null, Schema.Undefined]),
);

const NUL = '\u0000';

/** A value still to look at, and how it was reached: its key in the value that holds it. */
interface Visit {
  readonly value: RequestValue;
  readonly at?: { readonly key: PropertyKey; readonly from: Visit };
}

/** The keys from the top of the body down to `visit`. */
function pathTo(visit: Visit): ReadonlyArray<PropertyKey> {
  const keys: PropertyKey[] = [];

  for (let at = visit.at; at; at = at.from.at) keys.push(at.key);

  return keys.reverse();
}

/**
 * Where in `value` the first NUL character (U+0000) is, in a string or a key, as the path to it;
 * undefined if there is none. It walks with a stack of its own and builds the path only once it
 * finds one, so a body nested many thousands of levels deep takes time and memory in proportion to
 * its size.
 */
export function nulPath(value: RequestValue): ReadonlyArray<PropertyKey> | undefined {
  const stack: Visit[] = [{ value }];

  for (let visit = stack.pop(); visit; visit = stack.pop()) {
    const current = visit.value;

    if (isString(current)) {
      if (current.includes(NUL)) return pathTo(visit);

      continue;
    }

    if (isScalar(current) || current instanceof Date) continue;

    const entries: ReadonlyArray<readonly [PropertyKey, RequestValue]> = Array.isArray(current)
      ? current.map((item: RequestValue, index) => [index, item] as const)
      : Object.entries(current);

    // Pushed last to first, so entries are looked at in order, each key before its value: the
    // key as a string reached at its own path, where a NUL in it is reported.
    for (const [key, item] of entries.toReversed()) {
      const at = { key, from: visit };

      stack.push({ value: item, at }, { value: String(key), at });
    }
  }

  return undefined;
}

/**
 * Refuses a body with a NUL character anywhere in its text. Postgres can't store one in `text` or
 * `jsonb`, so without this the insert fails and the request is a 500 (and a Sentry event) instead
 * of a 400. Every endpoint's payload has it (contract.test.ts checks), so a new field can't miss it.
 */
export const isFreeOfNul = Schema.makeFilter((value: RequestValue) => {
  const path = nulPath(value);

  return path && { path, issue: 'must not contain NUL characters' };
});

/** Whether `value` is a web address the API takes as a link: http(s) only. */
export const isWebUrl = (value: string) =>
  URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol);

/**
 * A link a user saves: an http(s) address of at most `max` characters. http(s) only, because the
 * web app renders it as a link, so `javascript:` or `data:` URLs would be a stored-XSS path if
 * React or the CSP ever stopped blocking them.
 */
export const WebUrl = (max: number) =>
  Schema.String.check(
    Schema.isMaxLength(max),
    Schema.makeFilter((value: string) => (isWebUrl(value) ? undefined : 'must be an http(s) URL')),
  );
