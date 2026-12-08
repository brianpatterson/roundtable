import { assert, describe, it } from '@effect/vitest';
import { sql } from 'drizzle-orm';
import { Effect, Layer, Redacted, Schema } from 'effect';
import pg from 'pg';
import { PromiseDatabase } from './promise.js';
import { createLogger, effectLoggerLayer } from '../observability/logging.js';
import { env } from '#test/helpers';

// pg's result of a raw query, read through a schema.
const readPid = Schema.decodeUnknownSync(
  Schema.Struct({ rows: Schema.Tuple([Schema.Struct({ pid: Schema.Int })]) }),
);

const readOne = Schema.decodeUnknownSync(
  Schema.Struct({ rows: Schema.Tuple([Schema.Struct({ one: Schema.Literal(1) })]) }),
);

/** Ends one server connection from outside, as a Postgres restart does. */
const terminate = (pid: number) =>
  Effect.promise(async () => {
    const admin = new pg.Client({ connectionString: Redacted.value(env.DATABASE_URL) });

    await admin.connect();

    try {
      await admin.query('select pg_terminate_backend($1)', [pid]);
    } finally {
      await admin.end();
    }
  });

describe('PromiseDatabase', () => {
  const lines: string[] = [];
  const log = createLogger({ stream: { write: (line) => void lines.push(line) } });

  // it.live: real time, since the test waits for the closed connection to reach the pool.
  it.live('logs an idle connection the server closes, and keeps running', () =>
    Effect.gen(function* () {
      const db = yield* PromiseDatabase;
      const result = yield* Effect.promise(() => db.execute(sql`select pg_backend_pid() as pid`));
      const [{ pid }] = readPid(result).rows;

      yield* terminate(pid);
      yield* Effect.sleep('300 millis');

      assert.include(lines.join(''), 'Idle database connection closed');
      // Logged as err, through its serializer: Postgres's code, not the pg client object.
      assert.include(lines.join(''), '"code":"57P01"');
      assert.notInclude(lines.join(''), '"client"');

      // The pool opens a new connection for the next query.
      const again = yield* Effect.promise(() => db.execute(sql`select 1 as one`));

      assert.deepStrictEqual(readOne(again).rows, [{ one: 1 }]);
    }).pipe(
      Effect.provide(
        PromiseDatabase.layer(env.DATABASE_URL).pipe(Layer.provideMerge(effectLoggerLayer(log))),
      ),
    ),
  );
});
