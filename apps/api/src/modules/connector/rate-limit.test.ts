// perUserLimit on a simulated clock, which starts at 0 and can step back as a wall clock can (an
// NTP correction): a user forgotten by a sweep starts afresh then, and one still remembered waits.
// That's how a caller can tell when the limit forgot a user, which it does at most once a window.
import { describe, expect } from 'vitest';
import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { perUserLimit } from './rate-limit.js';

/** Sets the clock to `at`, then counts one request of `userId`'s: ms until one is allowed. */
const takeAt = (limit: ReturnType<typeof perUserLimit>, userId: string, at: number) =>
  TestClock.setTime(at).pipe(Effect.andThen(limit.take(userId)));

describe('perUserLimit', () => {
  it.effect('forgets a user idle for a window once more than a window has passed', () =>
    Effect.gen(function* () {
      const limit = perUserLimit(1, 1000, 'requests a second');

      expect(yield* takeAt(limit, 'u', 0)).toBe(0);
      // Another user's request, more than a window later, forgets u.
      expect(yield* takeAt(limit, 'other', 1001)).toBe(0);

      // Remembered, u would wait until 1000 for their request at 0 to leave the window.
      expect(yield* takeAt(limit, 'u', 500)).toBe(0);
    }),
  );

  it.effect('forgets no one until more than a window has passed since it last did', () =>
    Effect.gen(function* () {
      const limit = perUserLimit(1, 1000, 'requests a second');

      expect(yield* takeAt(limit, 'u', 0)).toBe(0);
      // u is forgotten at 1001, then counted again.
      expect(yield* takeAt(limit, 'u', 1001)).toBe(0);
      // Exactly a window after 1001: u's window has just emptied, but it isn't time to forget.
      expect(yield* takeAt(limit, 'other', 2001)).toBe(0);

      // Still remembered: their request at 1001 leaves the window at 2001.
      expect(yield* takeAt(limit, 'u', 1500)).toBe(501);
    }),
  );
});
