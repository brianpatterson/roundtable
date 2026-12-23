import { eq, sql } from 'drizzle-orm';
import { Effect } from 'effect';
import type { Preferences, UpdatePreferences } from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { userPreferences } from './schema.js';

// The user's preferences (ADR-0126): one row per user at most in `user_preferences`, which no
// user starts with. Each setting is a nullable column whose default lives only in `withDefaults`.

type PreferencesRow = Pick<typeof userPreferences.$inferSelect, 'paperSize'>;

/** The one home of every preference's default: a stored row, or none, as `Preferences`. */
const withDefaults = (row: PreferencesRow | undefined): Preferences => ({
  paperSize: row?.paperSize ?? 'letter',
});

const columns = { paperSize: userPreferences.paperSize };

/** The user's preferences, defaults filled in. Reading never creates a row. */
export const getPreferences = Effect.fn('Preferences.get')(function* (userId: string) {
  const db = yield* Database;

  const [row] = yield* db
    .select(columns)
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .pipe(Effect.orDie);

  return withDefaults(row);
});

/**
 * Stores the preferences `changes` names, in one upsert, and answers them all as stored. Its `set`
 * holds only the fields the body names, so a setting it leaves out keeps its stored value and two
 * tabs changing different settings never undo each other. `updatedAt` is set by hand: Drizzle's
 * `$onUpdate` doesn't run inside `onConflictDoUpdate`.
 */
export const updatePreferences = Effect.fn('Preferences.update')(function* (
  userId: string,
  changes: UpdatePreferences,
) {
  const db = yield* Database;
  // Stryker disable next-line ConditionalExpression: Drizzle drops an undefined value from both the insert and the update set, and the contract never lets paperSize be undefined here
  const named = changes.paperSize === undefined ? {} : { paperSize: changes.paperSize };

  const [row] = yield* db
    .insert(userPreferences)
    .values({ userId, ...named })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: { ...named, updatedAt: sql`now()` },
    })
    .returning(columns)
    .pipe(Effect.orDie);

  return withDefaults(row);
});
