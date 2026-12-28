import { eq } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  MAX_SKILLS,
  SkillArchived,
  SkillNameTaken,
  SkillNotFound,
  TooManySkills,
  isSkillId,
  type CreateSkill,
  type Skill,
  type SkillNode,
  type UpdateSkill,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { Library, type Reader } from './library.js';
import { skills } from './schema.js';
import { resolveInTree, skillTree, type ResolvedSkill } from './skill-tree.js';

/**
 * The skill library: a user's Skills and their subskills, which they add, rename, archive and
 * restore. A Library (`library.ts`), which holds its rules: another user's Skill is the same
 * `SkillNotFound` as a missing one, so the API never confirms an id exists, and a name is taken
 * only in its place, at the top or under one Skill. What's available is the tree's to decide
 * (`skill-tree.ts`). Another module names Skills only through `resolve`, then `checkNamedSkills`
 * (ADR-0044 rule 1, ADR-0138). Database failures are defects: a 500, reported.
 */
export class Skills extends Context.Service<
  Skills,
  {
    /** The user's Skills, subskills and archived ones included, by name ignoring case. */
    readonly list: (userId: string) => Effect.Effect<readonly Skill[]>;
    /** The user's Skill tree (ADR-0138): every Skill they can name, each once. */
    readonly tree: (userId: string) => Effect.Effect<readonly SkillNode[]>;
    /**
     * Adds a Skill: a subskill of `parentId` when it's given, which must be one of the user's
     * available top-level Skills. A parent that isn't available is `SkillArchived`; one that's a
     * subskill, missing or another user's is `SkillNotFound`.
     */
    readonly create: (
      userId: string,
      skill: CreateSkill,
    ) => Effect.Effect<Skill, SkillNotFound | SkillArchived | SkillNameTaken | TooManySkills>;
    /** Renames, archives or restores the user's Skill `id`. It never moves. */
    readonly update: (
      userId: string,
      id: string,
      changes: UpdateSkill,
    ) => Effect.Effect<Skill, SkillNotFound | SkillNameTaken>;
    /**
     * What the user's tree holds for each of `ids`: for another module that names Skills, before
     * its transaction, whose saved ids `checkNamedSkills` then compares with it. An id that isn't
     * in the tree, malformed and another user's included, is missing from the map. Ids are compared
     * ignoring case.
     */
    readonly resolve: (
      userId: string,
      ids: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, ResolvedSkill>>;
  }
>()('roundtable/Skills') {
  static readonly layer = Layer.effect(
    Skills,
    Effect.gen(function* () {
      const db = yield* Database;

      const library = yield* Library.make({
        table: skills,
        parent: skills.parentId,
        // Stryker disable next-line StringLiteral: any key other than the personas one serializes the same changes; only its distinctness is used
        lock: 'skills',
        max: MAX_SKILLS,
        isId: isSkillId,
        errors: {
          notFound: () => new SkillNotFound(),
          nameTaken: (archived) => new SkillNameTaken({ archived }),
          tooMany: () => new TooManySkills(),
        },
        // A Skill is its row.
        answer: (_reader, items) => Effect.succeed(items),
      });

      /** The user's tree, from their rows read through `reader`. */
      const treeOf = (reader: Reader, userId: string) =>
        reader
          .select({
            id: skills.id,
            name: skills.name,
            parentId: skills.parentId,
            archivedAt: skills.archivedAt,
          })
          .from(skills)
          .where(eq(skills.userId, userId))
          .pipe(Effect.orDie, Effect.map(skillTree));

      return Skills.of({
        list: library.list,

        tree: Effect.fn('Skills.tree')(function* (userId: string) {
          return yield* treeOf(db, userId);
        }),

        create: (userId, skill) =>
          library.create(userId, skill.name, {
            parentId: skill.parentId ?? null,
            // Read under the skills lock, so the parent can't be archived before the insert.
            checkParent: (tx) =>
              Effect.gen(function* () {
                const parentId = skill.parentId;

                if (parentId === undefined || parentId === null) return;

                const parent = resolveInTree(yield* treeOf(tx, userId), [parentId]).get(parentId);

                if (parent === undefined || parent.parentId !== null) {
                  return yield* new SkillNotFound();
                }

                if (!parent.available) return yield* new SkillArchived();
              }),
          }),

        update: library.update,

        resolve: Effect.fn('Skills.resolve')(function* (userId: string, ids: readonly string[]) {
          if (ids.length === 0) return new Map<string, ResolvedSkill>();

          return resolveInTree(yield* treeOf(db, userId), ids);
        }),
      });
    }),
  );
}
