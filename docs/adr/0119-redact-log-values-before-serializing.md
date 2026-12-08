# 0119. Redact log values before pino serializes them

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The API logs JSON lines through pino (`apps/api/src/platform/observability/logging.ts`). Two kinds
of text must not reach a line: Drizzle's query parameters (a failed session lookup carries the
session token) and the token in a password reset link's path (`/api/auth/reset-password/<token>`),
in any field, the message and an error's message and stack included.

Until now the redaction ran on the finished line, in pino's `hooks.streamWrite`. It read JSON, not
text, so each pattern needed a twin that understood JSON escapes (`QUERY_PARAMS_IN_JSON`,
`RESET_PASSWORD_TOKEN_IN_JSON`): a backslash is `\\`, a quote is `\"`, a newline is `\n`, and the
match had to stay inside one string so the line stayed valid JSON. Each of those escapes needed its
own fix, and every new pattern meant writing it twice.

Pino offers earlier places to work, which pino 10.4's `lib/tools.js` (`_asJson`) runs in this order:
`formatters.log` gets the merged fields first; then each field's `serializers[key]` (or the `err`
serializer for the error key) runs on what `formatters.log` returned; the message, formatted from
its printf arguments, goes through `serializers.msg`. Bindings (from `child` or `setBindings`) go
through neither `formatters.log` nor a `formatters.bindings` of ours: pino resets that formatter
for children. Pino writes each value with `JSON.stringify`, at any depth and length; its
`depthLimit` and `edgeLimit` apply only in the fallback it uses when that throws.

## Options considered

1. **Keep redacting the finished line**: one hook sees everything. Cons: every pattern needs a
   JSON-escape-aware twin, and those twins are where the repeated fixes went.
2. **pino's `redact` option (paths)**: censors values at given paths. Cons: it matches keys, not
   text inside values, and a token can sit in any string (a message, a stack, an annotation).
3. **Redact each value before pino serializes it (chosen)**: `formatters.log` copies the fields,
   serializing every Error (at any depth, under any key) with `serializeError` and running every
   string, keys included, through the plain-text `redactLogText`; `hooks.logMethod` does the same
   for the printf arguments, before `%j`, `%o` and `%O` turn them into JSON text inside the
   message; the `msg` serializer does the same for the message; `createLogger` wraps `child` and
   `setBindings` so bindings are copied the same way. Cons: a
   new way for text to enter a line (a pino option that skips `formatters.log`) has to be routed
   through the walk, so a test logs a token in each place a string can sit.

## Decision

Redact log values as plain text before pino serializes them, with one walk over each entry's
fields, its printf arguments, the message and child bindings, and remove the JSON-escaped
patterns.

## Consequences

- Each pattern exists once, as text, and is shared with what Sentry is sent (`redactRequestText`).
  Log lines now also lose URL query strings and user names, as Sentry events already did.
- The walk copies, so the caller's objects are untouched. It keeps its own stack and sets its own
  limits, so one log call's work stays bounded: 10 levels deep, 1,000 items or keys per array or
  object (with a note of how many more there were), binary data (a Buffer) written as its size.
  It writes an object found inside itself as `[Circular]`, so the copy has no cycle (pino would otherwise write that field again with its own depth 5 and length 100 limits), and copies an object met twice elsewhere once.
- The walk runs the caller's code (getters, `toJSON`, a Proxy's traps). A value whose read throws
  is written as `[unable to serialize]`, so a log call never throws, as pino's own writing doesn't.
- Copied objects have no prototype, so a `__proto__` key is written as a field. Two keys that
  redact to the same text are both kept, the later one suffixed ` (2)`.
- The development email transport logs whole emails, because a developer (and the browser tests)
  copy the confirmation link, token included, from the log. It writes through a child logger whose
  own `formatters.log` and `msg` serializer replace the redaction. Production never runs it:
  `env.ts` refuses to start with `NODE_ENV=production` unless Resend is configured.
- `err` is serialized inside the walk, so the `err` serializer passes it through rather than
  letting pino's default serializer read the result as an error again.
- A child logger made with its own `serializers` or `formatters` option can replace these, as the
  development email transport does on purpose; nothing else does. Pino sets `hooks` on the root
  logger only, so even that child's printf arguments are redacted: it keeps its links in the
  fields and the message. Revisit if it starts to, or if pino changes the order above.
