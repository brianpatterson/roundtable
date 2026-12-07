// What every request body shares, whichever module it belongs to.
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

/**
 * Where in `value` the first NUL character (U+0000) is, in a string or a key, as the path to it;
 * undefined if there is none.
 */
export function nulPath(
  value: RequestValue,
  path: ReadonlyArray<PropertyKey> = [],
): ReadonlyArray<PropertyKey> | undefined {
  if (isString(value)) return value.includes(NUL) ? path : undefined;

  if (isScalar(value) || value instanceof Date) return undefined;

  const entries: ReadonlyArray<readonly [PropertyKey, RequestValue]> = Array.isArray(value)
    ? value.map((item: RequestValue, index) => [index, item] as const)
    : Object.entries(value);

  for (const [key, item] of entries) {
    if (String(key).includes(NUL)) return [...path, key];

    const found = nulPath(item, [...path, key]);

    if (found) return found;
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
