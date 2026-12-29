import { and, eq, isNotNull } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  MAX_SKILLS,
  SkillAlreadyMatched,
  SkillArchived,
  SkillNameTaken,
  SkillNotFound,
  TooManySkills,
  isSkillId,
  type CreateSkill,
  type Skill,
  type SkillNode,
  type SubskillNode,
  type UpdateSkill,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { Archetypes } from './archetypes.js';
import type { ArchetypeFiles } from './archetypes/types.js';
import { Library, type Reader, type Transaction } from './library.js';
import { personaArchetypes, personaHiddenSkills, personas, skills } from './schema.js';
import {
  checkMatch,
  resolveInTree,
  skillTree,
  type PersonaInheritance,
  type ResolvedSkill,
} from './skill-tree.js';

/**
 * The user's Skill tree, read through `reader` with the Archetype `files`, with what it was worked
 * out from: the user's own Skills, and the Archetypes and hides of each of their Personas that has
 * any, by Persona id (in lower case). The one read of them: Personas answer from it too.
 */
export const readSkillTree = (reader: Reader, userId: string, files: ArchetypeFiles) =>
  Effect.gen(function* () {
    const rows = yield* reader
      .select({
        id: skills.id,
        name: skills.name,
        parentId: skills.parentId,
        standsFor: skills.standsFor,
        archivedAt: skills.archivedAt,
      })
      .from(skills)
      .where(eq(skills.userId, userId))
      .pipe(Effect.orDie);

    const archetypeRows = yield* reader
      .select({ personaId: personaArchetypes.personaId, id: personaArchetypes.archetypeId })
      .from(personaArchetypes)
      .innerJoin(personas, eq(personas.id, personaArchetypes.personaId))
      .where(eq(personas.userId, userId))
      .pipe(Effect.orDie);

    const hiddenRows = yield* reader
      .select({ personaId: personaHiddenSkills.personaId, id: personaHiddenSkills.skillId })
      .from(personaHiddenSkills)
      .innerJoin(personas, eq(personas.id, personaHiddenSkills.personaId))
      .where(eq(personas.userId, userId))
      .pipe(Effect.orDie);

    const inheritance = new Map<
      string,
      { id: string; archetypeIds: string[]; hiddenIds: string[] }
    >();

    /** The Persona `personaId`'s entry, added empty the first time. */
    const entry = (personaId: string) => {
      const key = personaId.toLowerCase();
      const found = inheritance.get(key) ?? { id: personaId, archetypeIds: [], hiddenIds: [] };

      inheritance.set(key, found);

      return found;
    };

    for (const row of archetypeRows) entry(row.personaId).archetypeIds.push(row.id);

    for (const row of hiddenRows) entry(row.personaId).hiddenIds.push(row.id);

    const byPersona: ReadonlyMap<string, PersonaInheritance> = inheritance;

    return { rows, personas: byPersona, tree: skillTree(rows, files, [...byPersona.values()]) };
  });

/**
 * The skill library: a user's Skills and their subskills, which they add, rename, archive and
 * restore. A Library (`library.ts`), which holds its rules: another user's Skill is the same
 * `SkillNotFound` as a missing one, so the API never confirms an id exists, and a name is taken
 * only in its place, at the top or under one Skill, by one of the user's own or an available
 * inherited one. What's available is the tree's to decide (`skill-tree.ts`), from the Archetype
 * files (`Archetypes`) and the user's rows, and so is which node an id means: a Skill of the
 * user's that stands for an inherited one (ADR-0138's Matching) is one node with it, so a name is
 * taken under either id. Another module names Skills only through `resolve`, then
 * `checkNamedSkills` (ADR-0044 rule 1, ADR-0138). Database failures are defects: a 500, reported.
 */
export class Skills extends Context.Service<
  Skills,
  {
    /** The user's Skills, subskills and archived ones included, by name ignoring case. */
    readonly list: (userId: string) => Effect.Effect<readonly Skill[]>;
    /** The user's Skill tree (ADR-0138): every Skill they can name, each once. */
    readonly tree: (userId: string) => Effect.Effect<readonly SkillNode[]>;
    /**
     * Adds a Skill: a subskill of `parentId` when it's given, which must be an available
     * top-level Skill of the user's tree, inherited or their own. A parent that isn't available is
     * `SkillArchived`; one that's a subskill, missing or another user's is `SkillNotFound`. Under a
     * matched node, by either id, it's stored under the user's own Skill, so undoing the match
     * leaves it with them.
     */
    readonly create: (
      userId: string,
      skill: CreateSkill,
    ) => Effect.Effect<Skill, SkillNotFound | SkillArchived | SkillNameTaken | TooManySkills>;
    /**
     * Renames, archives or restores the user's Skill `id`, or matches it to the inherited Skill
     * `standsFor` (`checkMatch`) or undoes that with null, in one transaction. A new match replaces
     * the one before, and a new match or undoing it undoes the matches of the subskills stored
     * under the Skill. The id it stands for already is a no-op. A name sent with it is judged
     * against the new match. It never moves, and nothing that names either id is rewritten.
     */
    readonly update: (
      userId: string,
      id: string,
      changes: UpdateSkill,
    ) => Effect.Effect<Skill, SkillNotFound | SkillArchived | SkillNameTaken | SkillAlreadyMatched>;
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
      const { files } = yield* Archetypes;

      /** The user's tree, read through `reader`. */
      const treeOf = (reader: Reader, userId: string) =>
        readSkillTree(reader, userId, files).pipe(Effect.map(({ tree }) => tree));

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
        // A Skill is its row, with the inherited one it stands for.
        answer: (reader, userId, items) =>
          Effect.gen(function* () {
            const matches = yield* reader
              .select({ id: skills.id, standsFor: skills.standsFor })
              .from(skills)
              .where(and(eq(skills.userId, userId), isNotNull(skills.standsFor)))
              .pipe(Effect.orDie);

            const standsFor = new Map(matches.map((row) => [row.id, row.standsFor]));

            return items.map((item) => ({ ...item, standsFor: standsFor.get(item.id) ?? null }));
          }),
        // Under one node, an available inherited Skill holds its name, and so does one of the
        // user's own under the node's other id, as one in the same place would. Not the one the
        // Skill being renamed stands for: it may have that one's name.
        checkName: (tx, userId, name, parentId, id) =>
          Effect.gen(function* () {
            const { rows, tree } = yield* readSkillTree(tx, userId, files);
            const key = name.toLowerCase();
            const self = id?.toLowerCase();

            const takenByInherited = (place: readonly SubskillNode[]) =>
              place.some(
                (node) =>
                  node.inherited &&
                  node.available &&
                  node.name.toLowerCase() === key &&
                  (self === undefined || node.otherId?.toLowerCase() !== self),
              );

            if (parentId === null) {
              if (takenByInherited(tree)) return yield* new SkillNameTaken({ archived: false });

              return;
            }

            const parent = resolveInTree(tree, [parentId]).get(parentId);
            const node = tree.find((each) => each.id === parent?.id);

            if (node === undefined) return;

            const ids = new Set(
              [node.id, node.otherId].flatMap((each) =>
                each === null ? [] : [each.toLowerCase()],
              ),
            );

            const own = rows.find(
              (row) =>
                row.parentId !== null &&
                ids.has(row.parentId.toLowerCase()) &&
                row.id.toLowerCase() !== self &&
                row.name.toLowerCase() === key,
            );

            if (own !== undefined) {
              return yield* new SkillNameTaken({ archived: own.archivedAt !== null });
            }

            if (takenByInherited(node.subskills)) {
              return yield* new SkillNameTaken({ archived: false });
            }
          }),
      });

      /**
       * Matches the user's Skill `id` to `target`, or undoes its match when it's null, inside the
       * update's transaction: a no-op for the one it stands for already.
       */
      const match = (tx: Transaction, userId: string, id: string, target: string | null) =>
        Effect.gen(function* () {
          const { rows, tree } = yield* readSkillTree(tx, userId, files);
          const skill = rows.find((row) => row.id.toLowerCase() === id.toLowerCase());

          if (skill === undefined) return yield* new SkillNotFound();

          if (skill.standsFor?.toLowerCase() === target?.toLowerCase()) return;

          if (target !== null) yield* checkMatch(files, tree, rows, skill, target);

          yield* tx
            .update(skills)
            .set({ standsFor: target })
            .where(and(eq(skills.userId, userId), eq(skills.id, skill.id)))
            .pipe(Effect.orDie);

          // Its subskills' matches were to the one it stood for.
          if (skill.parentId === null && skill.standsFor !== null) {
            yield* tx
              .update(skills)
              .set({ standsFor: null })
              .where(and(eq(skills.userId, userId), eq(skills.parentId, skill.id)))
              .pipe(Effect.orDie);
          }
        });

      return Skills.of({
        list: library.list,

        tree: Effect.fn('Skills.tree')(function* (userId: string) {
          return yield* treeOf(db, userId);
        }),

        create: (userId, skill) =>
          library.create(userId, skill.name, {
            // Read under the skills lock, so the parent can't be archived before the insert.
            parentOf: (tx) =>
              Effect.gen(function* () {
                const parentId = skill.parentId;

                if (parentId === undefined || parentId === null) return null;

                const tree = yield* treeOf(tx, userId);
                const parent = resolveInTree(tree, [parentId]).get(parentId);
                const node = tree.find((each) => each.id === parent?.id);

                if (parent === undefined || parent.parentId !== null || node === undefined) {
                  return yield* new SkillNotFound();
                }

                if (!parent.available) return yield* new SkillArchived();

                // Under the user's own Skill of a matched node, whichever id was sent.
                return node.inherited ? (node.otherId ?? node.id) : node.id;
              }),
          }),

        update: (userId, id, changes) =>
          library.update(
            userId,
            id,
            changes,
            changes.standsFor === undefined
              ? undefined
              : (tx) => match(tx, userId, id, changes.standsFor ?? null),
          ),

        resolve: Effect.fn('Skills.resolve')(function* (userId: string, ids: readonly string[]) {
          if (ids.length === 0) return new Map<string, ResolvedSkill>();

          return resolveInTree(yield* treeOf(db, userId), ids);
        }),
      });
    }),
  );
}
