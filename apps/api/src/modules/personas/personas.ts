import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { Context, Effect, Layer } from 'effect';
import {
  ArchetypeNotFound,
  LosesOwnItems,
  MAX_PERSONAS,
  MAX_PERSONA_SKILLS,
  PersonaNameTaken,
  PersonaNotFound,
  SkillArchived,
  SkillNotFound,
  TooManyPersonaSkills,
  TooManyPersonas,
  isPersonaId,
  type CreatePersona,
  type Persona,
  type SetPersonaArchetypes,
  type UpdatePersona,
} from '@roundtable/contract';
import { Archetypes, checkArchetypes, inFileOrder } from './archetypes.js';
import { lostExercises, readOwnExercises } from './exercises.js';
import { Library, lockFor, type LibraryItem, type Reader, type Transaction } from './library.js';
import {
  nameKey,
  personaArchetypes,
  personaHiddenSkills,
  personaSkills,
  personas,
  skills,
} from './schema.js';
import {
  canHide,
  lostSubskills,
  resolveInTree,
  skillTree,
  skillsOfPersona,
  type PersonaInheritance,
} from './skill-tree.js';
import { readSkillTree } from './skills.js';

/** A Persona's own row, as `findOwned` answers it: what an ownership check needs, and no more. */
export interface OwnedPersona {
  readonly id: string;
  readonly name: string;
  readonly archivedAt: Date | null;
  readonly createdAt: Date;
}

/**
 * Personas: the kinds of candidate a user applies as, each with the Skills it needs. A Library
 * (`library.ts`), which holds its rules: another user's Persona is the same `PersonaNotFound` as a
 * missing one. What's its own is its Skills: those the user adds, and those it inherits from the
 * Archetypes it's based on (`Archetypes`), less those it hides, as the Skill tree decides
 * (`skill-tree.ts`, ADR-0138). Another module checks a Persona id only through `findOwned`
 * (ADR-0044 rule 1). Database failures are defects: a 500, reported.
 */
export class Personas extends Context.Service<
  Personas,
  {
    /** The user's Personas, archived ones included, by name ignoring case. */
    readonly list: (userId: string) => Effect.Effect<readonly Persona[]>;
    /** Adds a Persona, based on the Archetypes it's sent, which must be ones not retired. */
    readonly create: (
      userId: string,
      persona: CreatePersona,
    ) => Effect.Effect<Persona, ArchetypeNotFound | PersonaNameTaken | TooManyPersonas>;
    /** Renames, archives or restores the user's Persona `id`. */
    readonly update: (
      userId: string,
      id: string,
      changes: UpdatePersona,
    ) => Effect.Effect<Persona, PersonaNotFound | PersonaNameTaken>;
    /**
     * Adds the user's top-level Skill `skillId` to their Persona `id`. One it has already is a
     * no-op, even archived; a newly added one's node must be available (ADR-0138), so an archived
     * one that stands for an available inherited Skill may be. A subskill, or an inherited Skill,
     * is `SkillNotFound`.
     */
    readonly addSkill: (
      userId: string,
      id: string,
      skillId: string,
    ) => Effect.Effect<
      Persona,
      PersonaNotFound | SkillNotFound | SkillArchived | TooManyPersonaSkills
    >;
    /** Removes the user's Skill `skillId` from their Persona `id`; one it doesn't have is a no-op. */
    readonly removeSkill: (
      userId: string,
      id: string,
      skillId: string,
    ) => Effect.Effect<Persona, PersonaNotFound | SkillNotFound>;
    /**
     * Replaces the Archetypes the user's Persona `id` is based on. An id the files don't have, or
     * a retired one, is `ArchetypeNotFound` unless the Persona has it already. One that would make
     * any of the user's own subskills or Exercises unavailable is `LosesOwnItems` unless
     * `confirmed`.
     */
    readonly setArchetypes: (
      userId: string,
      id: string,
      change: SetPersonaArchetypes,
    ) => Effect.Effect<Persona, PersonaNotFound | ArchetypeNotFound | LosesOwnItems>;
    /**
     * Hides the inherited Skill or subskill `skillId` from the user's Persona `id`: one it inherits,
     * or would if it didn't hide that very item (then a no-op). Any other is `SkillNotFound`. One
     * that would make any of the user's own subskills or Exercises unavailable is `LosesOwnItems`
     * unless `confirmed`.
     */
    readonly hideSkill: (
      userId: string,
      id: string,
      skillId: string,
      confirmed: boolean,
    ) => Effect.Effect<Persona, PersonaNotFound | SkillNotFound | LosesOwnItems>;
    /**
     * Shows what the user's Persona `id` hid as `skillId`, a kept hide included. An id it doesn't
     * hide, whoever's or nobody's, is a no-op, so it never says whether a Skill exists.
     */
    readonly showSkill: (
      userId: string,
      id: string,
      skillId: string,
    ) => Effect.Effect<Persona, PersonaNotFound>;
    /**
     * The user's Persona `id`'s own row, archived or not: for another module that takes a Persona
     * id, before it stores it, so the check never works out its Skills. Any id that isn't one of
     * the user's Personas, a malformed one included, fails with `PersonaNotFound`.
     */
    readonly findOwned: (
      userId: string,
      id: string,
    ) => Effect.Effect<OwnedPersona, PersonaNotFound>;
  }
>()('roundtable/Personas') {
  static readonly layer = Layer.effect(
    Personas,
    Effect.gen(function* () {
      const { files } = yield* Archetypes;

      /**
       * Each of `rows`, the user's, with its Skills: its `skillIds` in Skill name order ignoring
       * case (the one place that order is decided), its Archetypes in the files' order, and what it
       * hides and has, from the user's tree.
       */
      const withSkills = (reader: Reader, userId: string, rows: readonly LibraryItem[]) =>
        Effect.gen(function* () {
          if (rows.length === 0) return [];

          const links = yield* reader
            .select({ personaId: personaSkills.personaId, skillId: personaSkills.skillId })
            .from(personaSkills)
            .innerJoin(skills, eq(skills.id, personaSkills.skillId))
            .where(
              inArray(
                personaSkills.personaId,
                rows.map((row) => row.id),
              ),
            )
            .orderBy(asc(nameKey(skills.name)), asc(skills.id))
            .pipe(Effect.orDie);

          const { tree, personas: inheritance } = yield* readSkillTree(reader, userId, files);

          // A Persona is never under another: the Library's `parentId` is always null here.
          return rows.map(({ parentId: _parentId, ...row }): Persona => {
            const skillIds = links
              .filter((link) => link.personaId === row.id)
              .map((link) => link.skillId);

            const own = inheritance.get(row.id.toLowerCase()) ?? {
              id: row.id,
              archetypeIds: [],
              hiddenIds: [],
            };

            return {
              ...row,
              skillIds,
              archetypeIds: inFileOrder(files, own.archetypeIds),
              ...skillsOfPersona(tree, files, own, skillIds),
            };
          });
        });

      // A Persona is a Library entry with its Skills: the Library holds the rules, and answers
      // through `withSkills` inside its transaction.
      const library = yield* Library.make({
        table: personas,
        // Stryker disable next-line StringLiteral: any key other than the skills one serializes the same changes; only its distinctness is used
        lock: 'personas',
        max: MAX_PERSONAS,
        isId: isPersonaId,
        errors: {
          notFound: () => new PersonaNotFound(),
          nameTaken: (archived) => new PersonaNameTaken({ archived }),
          tooMany: () => new TooManyPersonas(),
        },
        answer: withSkills,
      });

      /**
       * The user's Skill `skillId`, what it's under, or `SkillNotFound`. The row is read
       * `for share`: archiving or matching a Skill holds only the skills lock, not this one, so it
       * waits for this transaction to commit (or this read waits for it) and no link is added to a
       * Skill archived in between.
       */
      const ownedSkill = (tx: Transaction, userId: string, skillId: string) =>
        Effect.gen(function* () {
          const [skill] = yield* tx
            .select({ parentId: skills.parentId })
            .from(skills)
            .where(and(eq(skills.id, skillId), eq(skills.userId, userId)))
            .for('share')
            .pipe(Effect.orDie);

          if (!skill) return yield* new SkillNotFound();

          return skill;
        });

      /**
       * Changes what the user's Persona `id` inherits, under the personas lock and then the skills
       * lock, so no Skill or Exercise is added or archived in between. `next` answers what it
       * would inherit after, from what it does now, or fails. When the tree after makes any of the
       * user's own subskills or Exercises unavailable that are available before, it's
       * `LosesOwnItems`, and nothing changes, unless `confirmed`; otherwise `save` stores it.
       */
      const changingInheritance = <E>(
        userId: string,
        id: string,
        confirmed: boolean,
        next: (current: PersonaInheritance) => Effect.Effect<PersonaInheritance, E>,
        save: (tx: Transaction, after: PersonaInheritance) => Effect.Effect<void>,
      ) =>
        library.changing(userId, id, (tx) =>
          Effect.gen(function* () {
            yield* lockFor(tx, 'skills', userId);

            const key = id.toLowerCase();
            const { rows, personas: all, tree: before } = yield* readSkillTree(tx, userId, files);
            const current = all.get(key) ?? { id, archetypeIds: [], hiddenIds: [] };
            const after = yield* next(current);
            const others = [...all.values()].filter((persona) => persona.id.toLowerCase() !== key);
            const treeAfter = skillTree(rows, files, [...others, after]);
            const subskills = lostSubskills(rows, before, treeAfter);

            // Read under the skills lock, which every save of an Exercise holds too.
            const lost = lostExercises(yield* readOwnExercises(tx, userId), before, treeAfter);

            if ((subskills.length > 0 || lost.length > 0) && !confirmed) {
              return yield* new LosesOwnItems({ subskills, exercises: lost });
            }

            yield* save(tx, after);
          }),
        );

      return Personas.of({
        list: library.list,

        create: Effect.fn('Personas.create')(function* (userId: string, persona: CreatePersona) {
          // A new Persona is based on nothing yet, so only Archetypes not retired are taken.
          const archetypeIds = yield* checkArchetypes(files, persona.archetypeIds ?? [], []);

          return yield* library.create(userId, persona.name, {
            afterInsert: (tx, id) =>
              archetypeIds.length === 0
                ? Effect.void
                : tx
                    .insert(personaArchetypes)
                    .values(archetypeIds.map((archetypeId) => ({ personaId: id, archetypeId })))
                    .pipe(Effect.orDie, Effect.asVoid),
          });
        }),

        update: library.update,

        addSkill: Effect.fn('Personas.addSkill')(function* (
          userId: string,
          id: string,
          skillId: string,
        ) {
          return yield* library.changing(userId, id, (tx) =>
            Effect.gen(function* () {
              const skill = yield* ownedSkill(tx, userId, skillId);

              // A Persona has whole Skills (ADR-0138): a subskill is never one of them.
              if (skill.parentId !== null) return yield* new SkillNotFound();

              // Stryker disable ObjectLiteral: only whether a row comes back is read, and selecting no columns still returns the row
              const [linked] = yield* tx
                .select({ skillId: personaSkills.skillId })
                .from(personaSkills)
                .where(and(eq(personaSkills.personaId, id), eq(personaSkills.skillId, skillId)))
                .pipe(Effect.orDie);

              // Stryker restore ObjectLiteral
              // One it has already stays, archived or not: adding it again changes nothing. A new
              // one's node must be available: an archived Skill that stands for an available
              // inherited one is (ADR-0138).
              if (!linked) {
                const { tree } = yield* readSkillTree(tx, userId, files);

                if (resolveInTree(tree, [skillId]).get(skillId)?.available !== true) {
                  return yield* new SkillArchived();
                }

                const [links] = yield* tx
                  .select({ count: count() })
                  .from(personaSkills)
                  .where(eq(personaSkills.personaId, id))
                  .pipe(Effect.orDie);

                // Stryker disable next-line OptionalChaining: count(*) without group by always returns one row
                if ((links?.count ?? 0) >= MAX_PERSONA_SKILLS) {
                  return yield* new TooManyPersonaSkills();
                }

                yield* tx
                  .insert(personaSkills)
                  .values({ personaId: id, skillId })
                  .pipe(Effect.orDie);
              }
            }),
          );
        }),

        removeSkill: Effect.fn('Personas.removeSkill')(function* (
          userId: string,
          id: string,
          skillId: string,
        ) {
          return yield* library.changing(userId, id, (tx) =>
            Effect.gen(function* () {
              yield* ownedSkill(tx, userId, skillId);

              yield* tx
                .delete(personaSkills)
                .where(and(eq(personaSkills.personaId, id), eq(personaSkills.skillId, skillId)))
                .pipe(Effect.orDie);
            }),
          );
        }),

        setArchetypes: Effect.fn('Personas.setArchetypes')(function* (
          userId: string,
          id: string,
          change: SetPersonaArchetypes,
        ) {
          return yield* changingInheritance(
            userId,
            id,
            change.confirmed === true,
            (current) =>
              checkArchetypes(files, change.archetypeIds, current.archetypeIds).pipe(
                Effect.map((archetypeIds) => ({ ...current, archetypeIds })),
              ),
            (tx, after) =>
              Effect.gen(function* () {
                yield* tx
                  .delete(personaArchetypes)
                  .where(eq(personaArchetypes.personaId, id))
                  .pipe(Effect.orDie);

                if (after.archetypeIds.length > 0) {
                  yield* tx
                    .insert(personaArchetypes)
                    .values(
                      after.archetypeIds.map((archetypeId) => ({ personaId: id, archetypeId })),
                    )
                    .pipe(Effect.orDie);
                }
              }),
          );
        }),

        hideSkill: Effect.fn('Personas.hideSkill')(function* (
          userId: string,
          id: string,
          skillId: string,
          confirmed: boolean,
        ) {
          return yield* changingInheritance(
            userId,
            id,
            confirmed,
            (current) =>
              canHide(files, current, skillId)
                ? Effect.succeed({ ...current, hiddenIds: [...current.hiddenIds, skillId] })
                : Effect.fail(new SkillNotFound()),
            (tx) =>
              tx
                .insert(personaHiddenSkills)
                .values({ personaId: id, skillId })
                .onConflictDoNothing()
                .pipe(Effect.orDie, Effect.asVoid),
          );
        }),

        showSkill: Effect.fn('Personas.showSkill')(function* (
          userId: string,
          id: string,
          skillId: string,
        ) {
          return yield* library.changing(userId, id, (tx) =>
            tx
              .delete(personaHiddenSkills)
              .where(
                and(
                  eq(personaHiddenSkills.personaId, id),
                  eq(personaHiddenSkills.skillId, skillId),
                ),
              )
              .pipe(Effect.orDie, Effect.asVoid),
          );
        }),

        findOwned: Effect.fn('Personas.findOwned')(function* (userId: string, id: string) {
          const { id: ownedId, name, archivedAt, createdAt } = yield* library.findOwned(userId, id);

          return { id: ownedId, name, archivedAt, createdAt };
        }),
      });
    }),
  );
}
