import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm';
import { Effect } from 'effect';
import { Database } from '../../platform/database/effect.js';
import { nameKey, personas, skills } from './schema.js';

/** A transaction on the Database, as `Database.transaction` hands it to its callback. */
export type Transaction = Parameters<Parameters<Database['Service']['transaction']>[0]>[0];

/** The Database, or a transaction on it: both read the same way. */
export type Reader = Database['Service'] | Transaction;

/** The tables that are a Library: they have the same columns, and the same name index. */
type LibraryTable = typeof skills | typeof personas;

/** An entry of a Library, as its table stores it: what the contract's Skill and Persona share. */
export interface LibraryItem {
  readonly id: string;
  readonly name: string;
  /** The entry it's under (a Skill's subskill), null at the top: always null without `parent`. */
  readonly parentId: string | null;
  readonly archivedAt: Date | null;
  readonly createdAt: Date;
}

/** Renames an entry, archives it (`archived: true`) or restores it (`archived: false`), or both. */
export interface LibraryChanges {
  readonly name?: string | undefined;
  readonly archived?: boolean | undefined;
}

/** What makes a table a Library: everything that differs between Skills and Personas. */
export interface LibraryConfig<A, NotFound, NameTaken, TooMany> {
  readonly table: LibraryTable;
  /**
   * The column naming the entry another is under, when entries can be (a Skill's subskills): a name
   * is then taken only in its place, at the top or under one entry. Without it, every entry is at
   * the top.
   */
  readonly parent?: typeof skills.parentId;
  /** The advisory lock every change takes for the user, so two at once can't both pass a rule. */
  readonly lock: 'skills' | 'personas';
  /** The most entries one user can have, archived ones included. */
  readonly max: number;
  /** Whether an id could be one of the table's: a malformed one would fail Postgres's uuid cast. */
  readonly isId: (id: string) => boolean;
  readonly errors: {
    readonly notFound: () => NotFound;
    readonly nameTaken: (archived: boolean) => NameTaken;
    readonly tooMany: () => TooMany;
  };
  /**
   * What the Library answers with for `items`, the user's, read through `reader` (inside the
   * change's transaction, under its lock, when there is one), in the same order: the entries
   * themselves, or more (a Persona's Skills).
   */
  readonly answer: (
    reader: Reader,
    userId: string,
    items: readonly LibraryItem[],
  ) => Effect.Effect<readonly A[]>;
  /**
   * Whether a new name, already free among the user's own entries in the place `parentId` names,
   * may be taken there: for names the user's entries aren't alone in holding (an available
   * inherited Skill's, or one of the user's own under another id of the same Skill). `id` is the
   * entry being renamed, undefined for a new one. Runs under the lock, after the user's own are
   * checked, and only for a name that's new: one that only changes case, or is sent unchanged,
   * isn't.
   */
  readonly checkName?: (
    tx: Transaction,
    userId: string,
    name: string,
    parentId: string | null,
    id: string | undefined,
  ) => Effect.Effect<void, NameTaken>;
}

/** Takes the user's advisory lock `key` for the rest of the transaction `tx`. */
export const lockFor = (tx: Transaction, key: 'skills' | 'personas', userId: string) =>
  tx
    .execute(sql`select pg_advisory_xact_lock(hashtext(${key}), hashtext(${userId}))`)
    .pipe(Effect.orDie, Effect.asVoid);

/**
 * A Library (GLOSSARY.md): a user's named, archivable list. Every method is scoped to the user it's
 * given. A name is taken ignoring case and surrounding spaces, archived entries included; the
 * user's entries, archived ones included, are at most `max`; archiving an archived entry keeps
 * the date it was first archived; and another user's entry, or a malformed id, is the same
 * `notFound` as a missing one, so the API never confirms an id exists. Every change holds the
 * user's lock, so two requests at once can't both pass the limit or both take one name (which
 * would be a unique violation, a 500). Database failures are defects: a 500, reported.
 *
 * It needs the `Database`, which the layer of each instance (`Skills.layer`, `Personas.layer`)
 * passes on to where the App is assembled.
 */
const make = <A, NotFound, NameTaken, TooMany>(
  config: LibraryConfig<A, NotFound, NameTaken, TooMany>,
) =>
  Effect.gen(function* () {
    const db = yield* Database;
    const { table, errors } = config;

    const columns = {
      id: table.id,
      name: table.name,
      parentId: config.parent ?? sql<string | null>`null::uuid`,
      archivedAt: table.archivedAt,
      createdAt: table.createdAt,
    };

    /** The entries in the place `parentId` names: under that entry, or at the top when null. */
    const inPlace = (parentId: string | null) => {
      if (config.parent === undefined) return undefined;

      return parentId === null ? isNull(config.parent) : eq(config.parent, parentId);
    };

    const ownedBy = (userId: string, id: string) => and(eq(table.id, id), eq(table.userId, userId));

    /** The answer for one of the user's entries: `config.answer` keeps one for each it's given. */
    const answerOne = (reader: Reader, userId: string, item: LibraryItem) =>
      Effect.gen(function* () {
        const [answered] = yield* config.answer(reader, userId, [item]);

        if (answered === undefined) return yield* Effect.die(new Error('an entry lost its answer'));

        return answered;
      });

    /** The user's entry `id` as its row holds it, or `notFound`. */
    const readRow = (reader: Reader, userId: string, id: string) =>
      Effect.gen(function* () {
        const [item] = yield* reader
          .select(columns)
          .from(table)
          .where(ownedBy(userId, id))
          .pipe(Effect.orDie);

        if (!item) return yield* Effect.fail(errors.notFound());

        return item;
      });

    /** The user's entry `id`, answered, or `notFound`. */
    const read = (reader: Reader, userId: string, id: string) =>
      Effect.gen(function* () {
        return yield* answerOne(reader, userId, yield* readRow(reader, userId, id));
      });

    /** A transaction that changes the user's entries, holding their lock. */
    const locked = <B, E>(userId: string, change: (tx: Transaction) => Effect.Effect<B, E>) =>
      db
        .transaction((tx) =>
          Effect.gen(function* () {
            yield* lockFor(tx, config.lock, userId);

            return yield* change(tx);
          }),
        )
        .pipe(Effect.catchTag('SqlError', Effect.die));

    /** `config.checkName`, or nothing to check without one. */
    const checkName = (
      tx: Transaction,
      userId: string,
      name: string,
      parentId: string | null,
      id?: string,
    ) =>
      config.checkName === undefined
        ? Effect.void
        : config.checkName(tx, userId, name, parentId, id);

    /**
     * Fails with `nameTaken` if the user has another entry (not `exceptId`) by `name` in the place
     * `parentId` names, compared the way the unique indexes compare them.
     */
    const checkNameFree = (
      tx: Transaction,
      userId: string,
      name: string,
      parentId: string | null,
      exceptId?: string,
    ) =>
      Effect.gen(function* () {
        const [taken] = yield* tx
          .select({ archivedAt: table.archivedAt })
          .from(table)
          .where(
            and(
              eq(table.userId, userId),
              inPlace(parentId),
              sql`${nameKey(table.name)} = ${nameKey(sql`${name}`)}`,
              exceptId === undefined ? undefined : ne(table.id, exceptId),
            ),
          )
          .pipe(Effect.orDie);

        if (taken) return yield* Effect.fail(errors.nameTaken(taken.archivedAt !== null));
      });

    /**
     * Runs `change` on the user's entry `id` under their lock, given the entry it's under, then
     * answers with the entry as it is after it. Another user's entry is `notFound`, before `change`
     * runs.
     */
    const changing = <E>(
      userId: string,
      id: string,
      change: (
        tx: Transaction,
        owned: { readonly name: string; readonly parentId: string | null },
      ) => Effect.Effect<void, E>,
    ) =>
      locked(userId, (tx) =>
        Effect.gen(function* () {
          const [owned] = yield* tx
            .select({ name: columns.name, parentId: columns.parentId })
            .from(table)
            .where(ownedBy(userId, id))
            .pipe(Effect.orDie);

          if (!owned) return yield* Effect.fail(errors.notFound());

          yield* change(tx, owned);

          return yield* read(tx, userId, id);
        }),
      );

    return {
      /** The user's entries, archived ones included, by name ignoring case. */
      list: Effect.fn('Library.list')(function* (userId: string) {
        const items = yield* db
          .select(columns)
          .from(table)
          .where(eq(table.userId, userId))
          .orderBy(asc(nameKey(table.name)), asc(table.id))
          .pipe(Effect.orDie);

        return yield* config.answer(db, userId, items);
      }),

      /**
       * Adds an entry named `name` (already trimmed by the contract), under the entry `parentOf`
       * answers when it's given and the Library has a `parent`, else at the top. `parentOf` runs
       * first, under the lock: it decides whether the entry can go there, and which id it's stored
       * under. Then the name is checked, then the limit. Then `afterInsert` adds what hangs off the
       * new entry, before it's answered.
       */
      create: <E = never>(
        userId: string,
        name: string,
        place: {
          readonly parentOf?: (tx: Transaction) => Effect.Effect<string | null, E>;
          readonly afterInsert?: (tx: Transaction, id: string) => Effect.Effect<void>;
        } = {},
      ) =>
        locked(userId, (tx) =>
          Effect.gen(function* () {
            const parent = place.parentOf === undefined ? null : yield* place.parentOf(tx);
            const parentId = config.parent === undefined ? null : parent;

            yield* checkNameFree(tx, userId, name, parentId);
            yield* checkName(tx, userId, name, parentId);

            const [owned] = yield* tx
              .select({ count: count() })
              .from(table)
              .where(eq(table.userId, userId))
              .pipe(Effect.orDie);

            // Archived entries count: they're never deleted, so they'd otherwise grow without bound.
            // Stryker disable next-line OptionalChaining: count(*) without group by always returns one row
            if ((owned?.count ?? 0) >= config.max) return yield* Effect.fail(errors.tooMany());

            const [created] = yield* tx
              .insert(table)
              .values({ userId, name, ...(parentId !== null && { parentId }) })
              .returning(columns)
              .pipe(Effect.orDie);

            if (!created) return yield* Effect.die(new Error('insert returned no row'));

            if (place.afterInsert !== undefined) yield* place.afterInsert(tx, created.id);

            return yield* answerOne(tx, userId, created);
          }),
        ).pipe(Effect.withSpan('Library.create')),

      /**
       * Renames, archives or restores the user's entry `id`. `before` runs first, under the lock,
       * for what else the instance changes in the same transaction (a Skill's match), so the name
       * is judged after it. A new name is checked in the entry's own place; restoring is never
       * refused for its name.
       */
      update: <E = never>(
        userId: string,
        id: string,
        changes: LibraryChanges,
        before?: (tx: Transaction) => Effect.Effect<void, E>,
      ) =>
        changing(userId, id, (tx, owned) =>
          Effect.gen(function* () {
            if (before !== undefined) yield* before(tx);

            // Its own name in another case isn't taken: that's a rename to the same entry.
            if (changes.name !== undefined) {
              yield* checkNameFree(tx, userId, changes.name, owned.parentId, id);

              if (changes.name.toLowerCase() !== owned.name.toLowerCase()) {
                yield* checkName(tx, userId, changes.name, owned.parentId, id);
              }
            }

            if (changes.name === undefined && changes.archived === undefined) return;

            yield* tx
              .update(table)
              .set({
                ...(changes.name !== undefined && { name: changes.name }),
                // Archiving an archived entry keeps the date it was first archived.
                ...(changes.archived !== undefined && {
                  archivedAt: changes.archived ? sql`coalesce(${table.archivedAt}, now())` : null,
                }),
              })
              .where(ownedBy(userId, id))
              .pipe(Effect.orDie);
          }),
        ).pipe(Effect.withSpan('Library.update')),

      /**
       * The user's entry `id` as its row holds it, archived or not, and nothing more: for another
       * module that takes its id, before it stores it, so an ownership check reads one row. Any id
       * that isn't one of the user's, a malformed one included, is `notFound`.
       */
      findOwned: Effect.fn('Library.findOwned')(function* (userId: string, id: string) {
        if (!config.isId(id)) return yield* Effect.fail(errors.notFound());

        return yield* readRow(db, userId, id);
      }),

      /**
       * Changes what hangs off the user's entry `id` (a Persona's Skills) under the Library's lock,
       * then answers with it: for the module's own instance, never another module's.
       */
      changing,
    };
  });

/** Builds a Library: `Library.make(config)`, inside an instance's layer. */
export const Library = { make };
