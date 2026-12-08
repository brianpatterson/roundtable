import { Cause, Logger as EffectLogger, Predicate, Record, References } from 'effect';
import pino from 'pino';
import { causeChain, describeError, postgresFields, redactLogText } from './redact.js';

type SerializedError = {
  type: string;
  message: string;
  stack: string;
  /** Postgres's diagnostic fields (SQLSTATE code, table, constraint), when a cause has them. */
  postgres?: ReturnType<typeof postgresFields>;
};

/**
 * Logs an error as its type, message and stack, with every `cause` folded in, as pino's default
 * does. Unlike the default, other properties are left out: Drizzle's query error carries its
 * parameters as a `params` property, which can hold a session token. The parameters in the
 * message are replaced by their shapes, and Postgres's own diagnostic fields are kept.
 */
export function serializeError(err: Error): SerializedError {
  const chain = causeChain(err).map(describeError);

  const serialized: SerializedError = {
    type: err.name,
    message: chain.map((e) => e.message).join(': '),
    stack: chain.map((e) => e.stack).join('\ncaused by: '),
  };

  const postgres = postgresFields(err);

  if (postgres) serialized.postgres = postgres;

  return serialized;
}

/** A log field's value once it's been through `redactLogValue`: what JSON can write. */
type LogValue =
  string | number | boolean | bigint | null | undefined | LogValue[] | { [key: string]: LogValue };

/**
 * How deep `redactLogValue` copies, and how many items or keys of one array or object. Our own
 * limits, so one log call's work stays bounded: pino itself writes any depth and length (its
 * `depthLimit` and `edgeLimit` apply only when `JSON.stringify` throws).
 */
const MAX_DEPTH = 10;
const MAX_ITEMS = 1000;

/** What a value that can't be read (a getter or `toJSON` that throws) is written as. */
const UNREADABLE = '[unable to serialize]';

/** A value still to copy, and where its copy goes. */
interface Pending {
  /** Any value a caller logged: the walk reads it with predicates, never assumes its type. */
  readonly source: unknown;
  readonly depth: number;
  /** The objects that contain this one, nearest first: at most MAX_DEPTH of them. */
  readonly ancestors: Ancestors | undefined;
  readonly place: (copy: LogValue) => void;
}

interface Ancestors {
  readonly source: unknown;
  readonly up: Ancestors | undefined;
}

function remember<A>(
  copies: Map<unknown, Map<number, LogValue>>,
  source: A,
  depth: number,
  copy: LogValue,
) {
  const byDepth = copies.get(source) ?? new Map<number, LogValue>();

  byDepth.set(depth, copy);
  copies.set(source, byDepth);
}

function isAncestor<A>(source: A, ancestors: Ancestors | undefined): boolean {
  for (let at = ancestors; at; at = at.up) if (at.source === source) return true;

  return false;
}

/** An object copy: no prototype, so a `__proto__` key is a field like any other. */
type LogObject = { [key: string]: LogValue };

/**
 * What JSON would write for a value, ahead of the copy: an Error as `serializeError` describes
 * it (pino would write its enumerable properties, Drizzle's `params` among them), binary data as
 * its size (a Buffer's `toJSON` lists every byte), and anything else with a `toJSON` (a Date, a
 * URL) as what that returns.
 */
const asWritten = <A>(value: A) =>
  value instanceof Error
    ? serializeError(value)
    : ArrayBuffer.isView(value)
      ? `[${value.constructor.name} ${value.byteLength} bytes]`
      : Predicate.hasProperty(value, 'toJSON') && Predicate.isFunction(value.toJSON)
        ? value.toJSON()
        : value;

/**
 * One value, read: a leaf to write as it is, or an array's items or an object's entries (at
 * most MAX_ITEMS of them, and how many more there were) still to copy. Reading runs the
 * caller's code (getters, `toJSON`, a Proxy's traps), so anything that throws reads as
 * UNREADABLE: a log call never throws.
 */
type Read =
  | { readonly leaf: LogValue }
  | { readonly items: unknown[]; readonly more: number }
  | { readonly entries: [string, unknown][]; readonly more: number };

function read<A>(source: A): Read {
  try {
    const value: unknown = asWritten(source);

    if (Predicate.isString(value)) return { leaf: redactLogText(value) };

    if (
      Predicate.isNumber(value) ||
      Predicate.isBoolean(value) ||
      Predicate.isBigInt(value) ||
      Predicate.isNullish(value)
    )
      return { leaf: value };

    if (!Predicate.isObjectOrArray(value)) return { leaf: undefined };

    if (Array.isArray(value)) {
      return { items: value.slice(0, MAX_ITEMS), more: Math.max(0, value.length - MAX_ITEMS) };
    }

    const keys = Object.keys(value);

    return {
      entries: keys.slice(0, MAX_ITEMS).map((key) => [key, value[key]]),
      more: Math.max(0, keys.length - MAX_ITEMS),
    };
  } catch {
    return { leaf: UNREADABLE };
  }
}

/** `key`, or `key (2)`, `key (3)`… if the copy has it already (two keys redacted alike). */
function freeKey(copy: LogObject, key: string): string {
  let free = key;

  for (let n = 2; Object.hasOwn(copy, free); n += 1) free = `${key} (${n})`;

  return free;
}

/**
 * A copy of a log value with every string in it, object keys included, put through
 * `redactLogText`, and every Error, at any depth and under any key, serialized first. The
 * caller's objects are left as they are. The walk keeps its own stack, so a deep value can't
 * overflow the call stack, and stops at MAX_DEPTH and MAX_ITEMS. An object inside itself is
 * written as `[Circular]`, so the copy has no cycle: pino would otherwise write that field again
 * with its own, smaller depth and length limits. An object met twice elsewhere is copied once
 * per depth it's met at, so each copy is cut at MAX_DEPTH from where it sits. Functions and symbols become `undefined`, which JSON leaves out.
 */
function redactLogValue<A>(root: A): LogValue {
  let result: LogValue = undefined;
  // By object, then by the depth it was copied at.
  const copies = new Map<unknown, Map<number, LogValue>>();

  const stack: Pending[] = [
    { source: root, depth: 0, ancestors: undefined, place: (copy) => (result = copy) },
  ];

  for (let next = stack.pop(); next; next = stack.pop()) {
    const { source, depth, ancestors, place } = next;

    if (isAncestor(source, ancestors)) {
      place('[Circular]');
      continue;
    }

    const copied = copies.get(source)?.get(depth);

    if (copied !== undefined) {
      place(copied);
      continue;
    }

    const value = read(source);

    if ('leaf' in value) place(value.leaf);
    else if (depth >= MAX_DEPTH) place('[Object]');
    else if ('items' in value) {
      const copy: LogValue[] = value.items.map(() => undefined);

      remember(copies, source, depth, copy);
      place(copy);
      const inside = { source, up: ancestors };

      value.items.forEach((item, index) =>
        stack.push({
          source: item,
          depth: depth + 1,
          ancestors: inside,
          place: (c) => (copy[index] = c),
        }),
      );

      if (value.more) copy.push(`... ${value.more} more items not written`);
    } else {
      const copy: LogObject = Object.create(null);

      remember(copies, source, depth, copy);
      place(copy);

      const inside = { source, up: ancestors };

      for (const [key, item] of value.entries) {
        const safeKey = freeKey(copy, redactLogText(key));

        // Set now, so the copy keeps the original's key order.
        copy[safeKey] = undefined;
        stack.push({
          source: item,
          depth: depth + 1,
          ancestors: inside,
          place: (c) => (copy[safeKey] = c),
        });
      }

      if (value.more) copy[freeKey(copy, '...')] = `${value.more} more keys not written`;
    }
  }

  return result;
}

/**
 * A log entry's fields, or a child logger's bindings, redacted as `redactLogValue` does. Pino
 * calls this before it serializes any field (`formatters.log`).
 */
function redactLogFields<Value>(fields: Readonly<Record<string, Value>>) {
  const copy = redactLogValue(fields);

  // Spread into a plain object: pino calls `hasOwnProperty` on bindings. Spreading defines each
  // key as an own field, `__proto__` included.
  return Predicate.isObject(copy) ? { ...copy } : {};
}

/**
 * A log call's printf arguments, redacted before pino formats them into the message. `%j`, `%o`
 * and `%O` write an argument with `JSON.stringify`, so by the time `serializers.msg` sees it, it
 * is JSON text, escapes and all, which the plain-text patterns miss. The arguments are the ones
 * after the message: the first argument, or the second when the first is the fields.
 */
function redactPrintfArguments(
  this: pino.Logger,
  args: Parameters<pino.LogFn>,
  method: pino.LogFn,
) {
  const message = Predicate.isString(args[0]) ? 0 : 1;
  const redacted: Parameters<pino.LogFn> = [...args];

  for (let at = message + 1; at < redacted.length; at += 1)
    redacted[at] = redactLogValue(redacted[at]);

  method.apply(this, redacted);
}

/**
 * Pino options for the API's logger. `formatters.log` sees every field before pino serializes
 * it, `hooks.logMethod` sees the printf arguments before pino formats them, and the `msg`
 * serializer sees the message once it's formatted, so every string is redacted as plain text.
 * Pino runs a field's serializer after `formatters.log`, on what it returned: `err` is already
 * serialized there, so it's passed through instead of going to pino's own error serializer.
 */
export const loggerOptions = {
  serializers: { err: <A>(value: A) => value, msg: redactLogValue },
  formatters: { log: redactLogFields },
  hooks: { logMethod: redactPrintfArguments },
} satisfies pino.LoggerOptions;

/** The API's logger: JSON lines (pino), redacted as above. Promise code and Effect code share it. */
export type Log = pino.Logger;

const passThrough = <A>(value: A) => value;

/**
 * A child of `log` that writes to the same stream without the redaction: each of loggerOptions'
 * serializers and formatters replaced by one that passes its value through. Only for development
 * output whose secrets are the point, such as the email log's links (`EmailTransport.log`).
 * Printf arguments are still redacted: pino sets `hooks` on the root logger, and a child can't
 * replace them. Put what must be kept in the fields or the message itself.
 */
export function unredactedChild(log: Pick<Log, 'child'>): Log {
  return log.child(
    {},
    {
      // Stryker disable next-line ArrowFunction: pino skips a serializer that is undefined, which passes the value through just as passThrough does
      serializers: Record.map(loggerOptions.serializers, () => passThrough),
      formatters: Record.map(loggerOptions.formatters, () => passThrough),
    },
  );
}

/**
 * Pino writes a logger's bindings once, when a child is made or `setBindings` is called, without
 * `formatters.log` (and it gives children no `formatters.bindings`), so both redact them first.
 * They're set on the root only: pino makes a child with `Object.create(parent)`, so every child
 * and grandchild inherits them, with `this` the logger they're called on. `Object.assign` keeps
 * pino's signatures out of it: theirs are generic in custom levels, which the API doesn't use.
 */
function redactBindings(log: Log): Log {
  const pinoChild: (this: Log, bindings: pino.Bindings, options?: pino.ChildLoggerOptions) => Log =
    log.child;

  const pinoSetBindings = log.setBindings;

  return Object.assign(log, {
    child(this: Log, bindings: pino.Bindings, options?: pino.ChildLoggerOptions) {
      return pinoChild.call(this, redactLogFields(bindings), options);
    },
    setBindings(this: Log, bindings: pino.Bindings) {
      pinoSetBindings.call(this, redactLogFields(bindings));
    },
  });
}

/** To stdout, or to `stream` (tests read the lines). `enabled: false` writes nothing. */
export function createLogger(
  options: { stream?: { write(line: string): void }; enabled?: boolean } = {},
): Log {
  return redactBindings(
    pino({ ...loggerOptions, enabled: options.enabled ?? true }, options.stream ?? process.stdout),
  );
}

const PINO_LEVELS = {
  All: 'trace',
  Trace: 'trace',
  Debug: 'debug',
  Info: 'info',
  Warn: 'warn',
  Error: 'error',
  Fatal: 'fatal',
  None: 'silent',
} as const;

/**
 * Effect's logger, sent to pino: log annotations become fields, and an error in the log entry's
 * Cause is logged as `err`, so it gets the serializer and redaction above.
 */
export function effectLoggerLayer(log: Log) {
  return EffectLogger.layer([
    EffectLogger.make(({ message, logLevel, cause, fiber }) => {
      const level = PINO_LEVELS[logLevel];

      // Stryker disable next-line StringLiteral: without the early return, pino's own silent method is called, and it writes nothing
      if (level === 'silent') return;
      const annotations = fiber.getRef(References.CurrentLogAnnotations);
      const failed = Cause.hasFails(cause) || Cause.hasDies(cause);
      const text = [message].flat().map(String).join(' ');

      log[level](failed ? { ...annotations, err: Cause.squash(cause) } : annotations, text);
    }),
  ]);
}

type BetterAuthLogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Better Auth's logger, sent through ours instead of `console`, so its lines get the same
 * redaction. Only an Error argument is kept: other arguments are free-form and unreviewed.
 */
export function betterAuthLogger(log: Pick<Log, BetterAuthLogLevel>) {
  return {
    log: (level: BetterAuthLogLevel, message: string, ...args: unknown[]) => {
      const err = args.find((arg) => arg instanceof Error);

      log[level](err ? { err } : {}, `[Better Auth] ${message}`);
    },
  };
}
