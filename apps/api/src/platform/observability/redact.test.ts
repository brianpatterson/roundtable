import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it } from 'vitest';
import { describeError, describeParams, postgresFields, redactLogLine } from './redact.js';

// The redactions themselves are tested where they're used (logging.test.ts, error-tracking.test.ts),
// against real failures. These pin the details those tests don't reach (ADR-0027's API spike).

/** An error carrying Postgres's diagnostic fields, as both drivers raise them. */
const postgresError = (message: string, code: string) =>
  Object.assign(new Error(message), { code, severity: 'ERROR' });

describe('describeParams', () => {
  it('names the kind of every parameter, never its value', () => {
    const params = [
      null,
      undefined,
      crypto.randomUUID(),
      'abc',
      42,
      true,
      new Date(),
      [1, 2],
      { secret: 'value' },
    ];

    expect(describeParams(params)).toBe(
      '<redacted: null, undefined, uuid, string(3), number, boolean, date, array(2), object>',
    );
  });

  it('says when there were none', () => {
    expect(describeParams([])).toBe('<redacted: none>');
  });
});

describe('describeError', () => {
  it('redacts a failed query in a message even without Drizzle params to describe', () => {
    const err = new Error('Failed query: select 1 where token = $1\nparams: secret-token');

    expect(describeError(err).message).toBe(
      'Failed query: select 1 where token = $1\nparams: <redacted>',
    );
  });

  it("describes only Drizzle's params, not a params property on any other error", () => {
    const err = Object.assign(new Error('Failed query: select $1\nparams: secret-token'), {
      params: ['secret-token'],
    });

    expect(describeError(err).message).toBe('Failed query: select $1\nparams: <redacted>');
  });

  // A text parameter can hold a line that looks like a stack frame. The parameters that follow it
  // must still be replaced, in the message and in the stack.
  const frameLikeParams = ['A\n    at B', 'person@example.com', false];
  const frameLikeSummary = 'params: <redacted: string(10), string(18), boolean>';

  it("replaces all of a Drizzle error's params when one of them looks like a stack frame", () => {
    const described = describeError(
      new DrizzleQueryError('insert into users values ($1, $2, $3)', frameLikeParams),
    );

    expect(described.message).toBe(
      `Failed query: insert into users values ($1, $2, $3)\n${frameLikeSummary}`,
    );
    expect(described.stack).toContain(frameLikeSummary);
    expect(described.stack).not.toContain('person@example.com');
    expect(described.stack).not.toContain('at B');
  });

  it("replaces all of the Effect driver's params when one of them looks like a stack frame", () => {
    const described = describeError(
      new EffectDrizzleQueryError({
        query: 'insert into users values ($1, $2, $3)',
        params: frameLikeParams,
        cause: undefined,
      }),
    );

    expect(described.message).toBe(
      `Failed query: insert into users values ($1, $2, $3)\n${frameLikeSummary}`,
    );
    expect(described.stack).not.toContain('person@example.com');
  });

  it('builds the stack from the name and message when the error has none', () => {
    const err = new TypeError('Failed query: select $1\nparams: secret-token');
    err.stack = undefined;

    expect(describeError(err).stack).toBe('TypeError: Failed query: select $1\nparams: <redacted>');
  });

  it('removes quoted values only from data exceptions (SQLSTATE class 22)', () => {
    const dataException = postgresError('invalid input syntax for type uuid: "secret"', '22P02');
    const constraint = postgresError('violates check constraint "status_check"', '23514');

    expect(describeError(dataException).message).toBe(
      'invalid input syntax for type uuid: "<redacted>"',
    );
    expect(describeError(constraint).message).toBe('violates check constraint "status_check"');
  });
});

describe('postgresFields', () => {
  it('reads an error with a five-character SQLSTATE', () => {
    expect(postgresFields(postgresError('failed', '23505'))).toEqual({
      code: '23505',
      severity: 'ERROR',
    });
  });

  it('ignores an error whose code is not exactly a SQLSTATE', () => {
    for (const code of ['X23505', '23505X', 'ECONNREFUSED']) {
      expect(postgresFields(postgresError('failed', code))).toBeUndefined();
    }
  });
});

// Better Auth resolves `.` and `..` segments and reads `\` as `/` before it routes, so the reset
// route runs for each of these paths. In a log line, the path is inside a JSON string.
describe('redactLogLine', () => {
  it.each([
    '/api/auth/reset-password/abc123',
    '/api/auth/reset-password/./abc123',
    '/api/auth/reset-password/%2e/abc123',
    '/api/auth/reset-password/x)/../abc123',
    '/api/auth/reset-password\\abc123',
    '/api/auth\\reset-password/abc123',
  ])('drops everything after the reset route in %s', (path) => {
    const line = JSON.stringify({
      'http.url': path,
      msg: `InternalError (GET ${path}): failed\n    at handler`,
    });

    const redacted = redactLogLine(line);

    expect(redacted).not.toContain('abc123');
    expect(JSON.parse(redacted)).toEqual({
      'http.url': expect.stringMatching(/reset-password.<redacted>$/),
      msg: expect.stringMatching(/reset-password.<redacted>\): failed\n {4}at handler$/),
    });
  });
});
