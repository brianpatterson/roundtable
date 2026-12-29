// Exercises (GLOSSARY.md): things to do to practice Skills. Those a Skill comes with are read from
// the Archetype files (ADR-0134) and never stored; the user's own are rows of `exercises`, archived
// and never deleted. Which Skills an Exercise names, and whether it's available, is the Skill
// tree's to decide (`skill-tree.ts`, ADR-0138).
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  ExerciseNotFound,
  MAX_EXERCISES,
  SkillArchived,
  SkillNotFound,
  TooManyExercises,
  type CreateExercise,
  type Exercise,
  type SkillExercises,
  type SkillNode,
  type UpdateExercise,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { Archetypes } from './archetypes.js';
import type { ArchetypeFiles, FileExercise } from './archetypes/types.js';
import { lockFor, type Reader, type Transaction } from './library.js';
import { exercises } from './schema.js';
import { checkNamedSkills, resolveInTree } from './skill-tree.js';
import { readSkillTree } from './skills.js';

/** One of the user's own Exercises, as the `exercises` table holds it. */
export interface ExerciseRow {
  readonly id: string;
  readonly title: string;
  readonly link: string | null;
  readonly note: string | null;
  readonly skillIds: readonly string[];
  readonly archivedAt: Date | null;
}

/** What an Exercise's availability depends on, whether it's the user's own or the files'. */
interface ExerciseState {
  readonly skillIds: readonly string[];
  readonly archivedAt?: Date | null;
  readonly retired?: true;
}

/** The ids, by either of its node's and in lower case, of every available node of `tree`. */
export const availableSkillIds = (tree: readonly SkillNode[]): ReadonlySet<string> =>
  new Set(
    tree
      .flatMap((node) => [node, ...node.subskills])
      .flatMap((node) => {
        if (!node.available) return [];

        return (node.otherId === null ? [node.id] : [node.id, node.otherId]).map((id) =>
          id.toLowerCase(),
        );
      }),
  );

/**
 * Whether an Exercise is available: it's neither archived nor retired, and one Skill or subskill
 * it names is available, by either id of its node (`availableSkillIds` of the user's tree). The
 * one rule, for the list and `LosesOwnItems` alike.
 */
export const isExerciseAvailable = (available: ReadonlySet<string>, exercise: ExerciseState) =>
  (exercise.archivedAt ?? null) === null &&
  exercise.retired !== true &&
  exercise.skillIds.some((id) => available.has(id.toLowerCase()));

/**
 * The user's own Exercises, of `rows`, that are available in `before` and aren't in `after`, two
 * trees of the user's, in the order they were added: what a change to a Persona would cost them
 * (`LosesOwnItems`). One that's archived, or unavailable already, isn't lost.
 */
export const lostExercises = (
  rows: readonly ExerciseRow[],
  before: readonly SkillNode[],
  after: readonly SkillNode[],
): { readonly id: string; readonly title: string }[] => {
  const availableBefore = availableSkillIds(before);
  const availableAfter = availableSkillIds(after);

  return rows.flatMap((row) =>
    isExerciseAvailable(availableBefore, row) && !isExerciseAvailable(availableAfter, row)
      ? [{ id: row.id, title: row.title }]
      : [],
  );
};

const columns = {
  id: exercises.id,
  title: exercises.title,
  link: exercises.link,
  note: exercises.note,
  skillIds: exercises.skillIds,
  archivedAt: exercises.archivedAt,
};

/** The user's own Exercises, read through `reader`, in the order they were added. */
export const readOwnExercises = (reader: Reader, userId: string) =>
  reader
    .select(columns)
    .from(exercises)
    .where(eq(exercises.userId, userId))
    .orderBy(asc(exercises.createdAt), asc(exercises.id))
    .pipe(Effect.orDie);

/** One of the user's own, as the API answers it. */
const ownExercise = (row: ExerciseRow): Exercise => ({ ...row, inherited: false });

/** One of the files', as the API answers it: no note, never archived. */
const inheritedExercise = (exercise: FileExercise): Exercise => ({
  id: exercise.id,
  title: exercise.title,
  link: exercise.link ?? null,
  note: null,
  skillIds: [...exercise.subskillIds],
  inherited: true,
  archivedAt: null,
});

/** A note as stored: kept as sent, a blank one none. */
const noteOf = (note: string | null) => (note === null || note.trim() === '' ? null : note);

/**
 * A Skill's Exercises and credits, from the user's `tree` and the `files`, and `own`, the user's
 * own in the order added, or `SkillNotFound` when `skillId` isn't in the tree. For a top-level
 * Skill, by either id of its node, those that name the node or any of its subskills, by either
 * id; for a subskill, only those that name it. The files' come first, in their order, only when
 * available (`isExerciseAvailable`); then the user's own, archived and unavailable ones included.
 * The credits are those of the file's Skill the node, or the Skill a subskill is under, is or
 * stands for.
 */
export const exercisesOfSkill = (
  files: ArchetypeFiles,
  tree: readonly SkillNode[],
  own: readonly ExerciseRow[],
  skillId: string,
): Effect.Effect<SkillExercises, SkillNotFound> =>
  Effect.gen(function* () {
    const resolved = resolveInTree(tree, [skillId]).get(skillId);
    const node = tree.find((each) => each.id === (resolved?.parentId ?? resolved?.id));

    if (resolved === undefined || node === undefined) return yield* new SkillNotFound();

    const named =
      resolved.parentId === null
        ? [node, ...node.subskills]
        : node.subskills.filter((sub) => sub.id === resolved.id);

    const ids = new Set(
      named.flatMap((each) =>
        (each.otherId === null ? [each.id] : [each.id, each.otherId]).map((id) => id.toLowerCase()),
      ),
    );

    const names = (skillIds: readonly string[]) => skillIds.some((id) => ids.has(id.toLowerCase()));

    const available = availableSkillIds(tree);

    const inherited = files.skills.flatMap((skill) =>
      skill.exercises.flatMap((exercise) =>
        names(exercise.subskillIds) &&
        isExerciseAvailable(available, { ...exercise, skillIds: exercise.subskillIds })
          ? [inheritedExercise(exercise)]
          : [],
      ),
    );

    const mine = own.flatMap((row) => (names(row.skillIds) ? [ownExercise(row)] : []));

    const nodeIds = new Set(
      [node.id, node.otherId].flatMap((id) => (id === null ? [] : [id.toLowerCase()])),
    );

    const fileSkill = files.skills.find((skill) => nodeIds.has(skill.id.toLowerCase()));

    return {
      exercises: [...inherited, ...mine],
      credits: (fileSkill?.credits ?? []).map((credit) => ({ ...credit })),
    };
  });

/**
 * Exercises: a Skill's, and the user's own, which they add, change, archive and restore. Another
 * user's, or an inherited one, is the same `ExerciseNotFound` as a missing one, so the API never
 * confirms an id exists. The Skills an Exercise names go through the Skill tree and
 * `checkNamedSkills`, as another module's would (ADR-0138). Both saves hold the user's skills lock
 * and read the tree inside it, so a hide or an archive can't come in between, and two at once
 * can't both pass the limit. Database failures are defects: a 500, reported.
 */
export class Exercises extends Context.Service<
  Exercises,
  {
    /** The Exercises and credits of the user's Skill or subskill `skillId` (`exercisesOfSkill`). */
    readonly listForSkill: (
      userId: string,
      skillId: string,
    ) => Effect.Effect<SkillExercises, SkillNotFound>;
    /** Adds an Exercise of the user's own. The Skills are checked before the limit. */
    readonly create: (
      userId: string,
      exercise: CreateExercise,
    ) => Effect.Effect<Exercise, SkillNotFound | SkillArchived | TooManyExercises>;
    /**
     * Changes, archives or restores the user's own Exercise `id`. A Skill it names already may
     * stay, unavailable or unknown. Archiving an archived one keeps the date it was first archived.
     */
    readonly update: (
      userId: string,
      id: string,
      changes: UpdateExercise,
    ) => Effect.Effect<Exercise, ExerciseNotFound | SkillNotFound | SkillArchived>;
  }
>()('roundtable/Exercises') {
  static readonly layer = Layer.effect(
    Exercises,
    Effect.gen(function* () {
      const db = yield* Database;
      const { files } = yield* Archetypes;

      /** A transaction that changes the user's Exercises, holding their skills lock. */
      const locked = <A, E>(userId: string, change: (tx: Transaction) => Effect.Effect<A, E>) =>
        db
          .transaction((tx) =>
            Effect.gen(function* () {
              yield* lockFor(tx, 'skills', userId);

              return yield* change(tx);
            }),
          )
          .pipe(Effect.catchTag('SqlError', Effect.die));

      /** The ids to store of `sent`, given those the Exercise holds `already`, under the lock. */
      const skillIdsToStore = (
        tx: Transaction,
        userId: string,
        sent: readonly string[],
        already: readonly string[],
      ) =>
        Effect.gen(function* () {
          const { tree } = yield* readSkillTree(tx, userId, files);

          return yield* checkNamedSkills(resolveInTree(tree, sent), sent, already);
        });

      return Exercises.of({
        listForSkill: Effect.fn('Exercises.listForSkill')(function* (
          userId: string,
          skillId: string,
        ) {
          const { tree } = yield* readSkillTree(db, userId, files);
          const own = yield* readOwnExercises(db, userId);

          return yield* exercisesOfSkill(files, tree, own, skillId);
        }),

        create: (userId, exercise) =>
          locked(userId, (tx) =>
            Effect.gen(function* () {
              const skillIds = yield* skillIdsToStore(tx, userId, exercise.skillIds, []);

              const [owned] = yield* tx
                .select({ count: count() })
                .from(exercises)
                .where(eq(exercises.userId, userId))
                .pipe(Effect.orDie);

              // Archived ones count: they're never deleted, so they'd otherwise grow without bound.
              // Stryker disable next-line OptionalChaining: count(*) without group by always returns one row
              if ((owned?.count ?? 0) >= MAX_EXERCISES) return yield* new TooManyExercises();

              const [created] = yield* tx
                .insert(exercises)
                .values({
                  userId,
                  title: exercise.title,
                  link: exercise.link ?? null,
                  note: noteOf(exercise.note ?? null),
                  skillIds: [...skillIds],
                })
                .returning(columns)
                .pipe(Effect.orDie);

              if (!created) return yield* Effect.die(new Error('insert returned no row'));

              return ownExercise(created);
            }),
          ).pipe(Effect.withSpan('Exercises.create')),

        update: (userId, id, changes) =>
          locked(userId, (tx) =>
            Effect.gen(function* () {
              const ownedBy = and(eq(exercises.id, id), eq(exercises.userId, userId));

              const [row] = yield* tx
                .select({ skillIds: exercises.skillIds })
                .from(exercises)
                .where(ownedBy)
                .pipe(Effect.orDie);

              if (!row) return yield* new ExerciseNotFound();

              const skillIds =
                changes.skillIds === undefined
                  ? undefined
                  : yield* skillIdsToStore(tx, userId, changes.skillIds, row.skillIds);

              const [updated] = yield* tx
                .update(exercises)
                .set({
                  ...(changes.title !== undefined && { title: changes.title }),
                  ...(changes.link !== undefined && { link: changes.link }),
                  ...(changes.note !== undefined && { note: noteOf(changes.note) }),
                  ...(skillIds !== undefined && { skillIds: [...skillIds] }),
                  // Archiving an archived one keeps the date it was first archived.
                  ...(changes.archived !== undefined && {
                    archivedAt: changes.archived
                      ? sql`coalesce(${exercises.archivedAt}, now())`
                      : null,
                  }),
                })
                .where(ownedBy)
                .returning(columns)
                .pipe(Effect.orDie);

              if (!updated) return yield* Effect.die(new Error('update returned no row'));

              return ownExercise(updated);
            }),
          ).pipe(Effect.withSpan('Exercises.update')),
      });
    }),
  );
}
