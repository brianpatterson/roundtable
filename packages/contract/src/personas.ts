// The personas module's contract: the skill library, the Skills a user practices, and Personas,
// the kinds of candidate they apply as, each with the Skills it needs (GLOSSARY.md), behind the
// identity module's Authorization middleware. Both are archived and restored, never deleted:
// prep tasks refer to Skills and Applications to Personas (ADR-0044 rule 3).
import { Effect, ErrorReporter, Schema, SchemaGetter, SchemaTransformation } from 'effect';
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api';
import { Authorization } from './identity.js';
import { InterviewType } from './interview-types.js';
import { isFreeOfNul, isWebUrl } from './requests.js';

/**
 * The name of an entry in a Library (GLOSSARY.md), a Skill or a Persona: 1–`max` characters once
 * trimmed. Trimmed in both directions, like the applications module's `Text`, so the typed client
 * sends " System design " as "System design". Two names that differ only in case are the same
 * entry: the database's unique index decides that, nothing else.
 */
const LibraryName = (max: number) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.check(
        Schema.makeFilter((value: string) => {
          const length = value.trim().length;

          if (length === 0) return 'must not be blank';

          return length > max ? `must be at most ${max} characters` : undefined;
        }),
      ),
      new SchemaTransformation.Transformation(SchemaGetter.trim(), SchemaGetter.trim()),
    ),
  );

/**
 * Renames an entry in a Library, archives it (`archived: true`) or restores it
 * (`archived: false`), or both. Archiving an archived entry keeps the date it was first archived.
 */
const UpdateLibraryItem = (name: ReturnType<typeof LibraryName>) =>
  Schema.Struct({
    name: Schema.optional(name),
    archived: Schema.optional(Schema.Boolean),
  }).check(
    Schema.makeFilter((value) =>
      value.name === undefined && value.archived === undefined
        ? 'At least one field is required'
        : undefined,
    ),
  );

/** The most characters a Skill's name can have, once trimmed. */
export const MAX_SKILL_NAME = 80;

/** The most Skills one user can have, top-level Skills and subskills together, archived ones included. */
export const MAX_SKILLS = 500;

/** A Skill's name: 1–80 characters once trimmed, ignoring case when compared. */
export const SkillName = LibraryName(MAX_SKILL_NAME);

/** A Skill's id: a UUID. A malformed one fails the params schema: 400, before any handler runs. */
const SkillId = Schema.String.check(Schema.isUUID());

/** Whether `value` could be a Skill's id. */
export const isSkillId = Schema.is(SkillId);

/**
 * Adds a Skill. With a `parentId`, the id of one of the user's available top-level Skills, it's a
 * subskill of that Skill; left out or null, it's top-level. A Skill's parent never changes.
 */
export const CreateSkill = Schema.Struct({
  name: SkillName,
  parentId: Schema.optional(Schema.NullOr(SkillId)),
});

export type CreateSkill = typeof CreateSkill.Type;

/**
 * Renames, archives or restores a Skill, or says which inherited Skill it stands for (ADR-0138's
 * Matching): `standsFor` is an inherited id, or null to undo. At least one of the three is
 * required. A `parentId` sent with it is ignored: a Skill never moves.
 */
export const UpdateSkill = Schema.Struct({
  name: Schema.optional(SkillName),
  archived: Schema.optional(Schema.Boolean),
  standsFor: Schema.optional(Schema.NullOr(SkillId)),
}).check(
  Schema.makeFilter((value) =>
    value.name === undefined && value.archived === undefined && value.standsFor === undefined
      ? 'At least one field is required'
      : undefined,
  ),
);

export type UpdateSkill = typeof UpdateSkill.Type;

/**
 * A Skill as the API returns it: `Date`s in code, ISO 8601 strings on the wire. `parentId` is the
 * Skill it's a subskill of, null at the top; a server from before subskills leaves it out, which
 * reads as null. `standsFor` is the inherited Skill it stands for (ADR-0138), null when there's
 * none; a server from before it leaves it out, which reads as null too.
 */
export const Skill = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parentId: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  standsFor: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** When it was archived: hidden from pickers, still shown where it's named. Null while active. */
  archivedAt: Schema.NullOr(Schema.DateFromString),
  createdAt: Schema.DateFromString,
});

export type Skill = typeof Skill.Type;

/**
 * A subskill in the Skill tree (ADR-0138): `available` while neither it nor its Skill is archived,
 * or for an inherited one, while a Persona has its Skill and doesn't hide it, and it isn't retired;
 * `archivedAt` is its own date, null for an inherited one;
 * `otherId` is the other id that means the same Skill, null when there's none.
 */
export const SubskillNode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  inherited: Schema.Boolean,
  available: Schema.Boolean,
  archivedAt: Schema.NullOr(Schema.DateFromString),
  otherId: Schema.NullOr(Schema.String),
});

export type SubskillNode = typeof SubskillNode.Type;

/**
 * A top-level Skill in the Skill tree (ADR-0138), with the Interview types that test it and its
 * subskills, by name ignoring case. Unavailable ones are in the tree too, so whatever names them can
 * show their names.
 */
export const SkillNode = Schema.Struct({
  ...SubskillNode.fields,
  interviewTypes: Schema.Array(InterviewType),
  subskills: Schema.Array(SubskillNode),
});

export type SkillNode = typeof SkillNode.Type;

/**
 * A missing Skill, or another user's: always 404, never 403, so existence never leaks. Defined
 * once, here: the endpoints of other modules that take a Skill id (prep tasks) declare this one.
 */
export class SkillNotFound extends Schema.TaggedError<
  SkillNotFound,
  { readonly brand: unique symbol }
>()('SkillNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The Skill isn't available (ADR-0138): archived, or under an archived Skill (or, once Skills are
 * inherited, hidden). So it can't be newly named: as a subskill's parent, on a Persona, or on a Prep
 * task that doesn't name it already. A 409. Defined once, here, for other modules' endpoints too.
 */
export class SkillArchived extends Schema.TaggedError<
  SkillArchived,
  { readonly brand: unique symbol }
>()('SkillArchived', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The user already has a Skill by that name in the same place (at the top, or under the same Skill),
 * ignoring case and surrounding spaces. `archived` says whether that Skill is archived, so the user
 * can be told to restore it instead.
 */
export class SkillNameTaken extends Schema.TaggedError<
  SkillNameTaken,
  { readonly brand: unique symbol }
>()('SkillNameTaken', { archived: Schema.Boolean }, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * Another of the user's Skills already stands for that inherited one (ADR-0138): at most one may.
 * A 409, and nothing changes.
 */
export class SkillAlreadyMatched extends Schema.TaggedError<
  SkillAlreadyMatched,
  { readonly brand: unique symbol }
>()('SkillAlreadyMatched', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The user already has `MAX_SKILLS` Skills and subskills together, archived ones included: a 400,
 * like a bad body.
 */
export class TooManySkills extends Schema.TaggedError<
  TooManySkills,
  { readonly brand: unique symbol }
>()('TooManySkills', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

export class SkillsApi extends HttpApiGroup.make('skills')
  .add(
    // Every Skill of the user's, subskills and archived ones included, by name ignoring case.
    HttpApiEndpoint.get('list', '/', { success: Schema.Array(Skill) }),
    // The Skill tree (ADR-0138): every Skill the user can name, each once, with its subskills.
    HttpApiEndpoint.get('tree', '/tree', { success: Schema.Array(SkillNode) }),
    // A parent that's archived is SkillArchived; one that's a subskill, missing or another user's is
    // SkillNotFound. The parent is checked before the name, and the name before the limit.
    HttpApiEndpoint.post('create', '/', {
      payload: CreateSkill.check(isFreeOfNul),
      success: Skill.pipe(HttpApiSchema.status(201)),
      error: [SkillNotFound, SkillArchived, SkillNameTaken, TooManySkills],
    }),
    // Renames, archives or restores a Skill, or matches it to an inherited one (`standsFor`) or
    // undoes that. There's no delete: other modules refer to Skills. A `standsFor` that isn't an
    // inherited Skill this one can match is SkillNotFound; one that isn't available, SkillArchived;
    // one another of the user's Skills stands for, SkillAlreadyMatched. The match is checked
    // before the name, and both are saved or neither.
    HttpApiEndpoint.patch('update', '/:id', {
      params: { id: SkillId },
      payload: UpdateSkill.check(isFreeOfNul),
      success: Skill,
      error: [SkillNotFound, SkillArchived, SkillNameTaken, SkillAlreadyMatched],
    }),
  )
  .middleware(Authorization)
  .prefix('/api/skills') {}

/** The most characters an Exercise's title can have, once trimmed. */
export const MAX_EXERCISE_TITLE = 200;

/** The most characters an Exercise's link can have. */
export const MAX_EXERCISE_LINK = 2000;

/** The most Skills or subskills one Exercise can name. */
export const MAX_EXERCISE_SKILLS = 3;

/** The most characters an Exercise's note can have, as sent. */
export const MAX_EXERCISE_NOTE = 2000;

/** The most Exercises of their own one user can have, archived ones included. */
export const MAX_EXERCISES = 500;

/** An Exercise's title: 1–200 characters once trimmed, trimmed in both directions. */
const ExerciseTitle = LibraryName(MAX_EXERCISE_TITLE);

/** An Exercise's link: an http(s) address of at most `MAX_EXERCISE_LINK` characters. */
const ExerciseLink = Schema.String.check(
  Schema.isMaxLength(MAX_EXERCISE_LINK),
  Schema.makeFilter((value: string) => (isWebUrl(value) ? undefined : 'must be an http(s) URL')),
);

/** An Exercise's note, kept and measured as sent, as Prep notes are: a blank one is none. */
const ExerciseNote = Schema.String.check(Schema.isMaxLength(MAX_EXERCISE_NOTE));

/**
 * The Skills and subskills an Exercise names: 1 to `MAX_EXERCISE_SKILLS` ids, from any Skill. The
 * contract alone keeps the number, as it does a Round's Tags.
 */
const ExerciseSkillIds = Schema.Array(SkillId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_EXERCISE_SKILLS),
);

/** An Exercise's id: a UUID. A malformed one fails the params schema: 400. */
const ExerciseId = Schema.String.check(Schema.isUUID());

/**
 * Adds an Exercise of the user's own (GLOSSARY.md): a title, an optional link and note (null is
 * none, and so is a blank note), and the Skills or subskills it's for. Two can have one title.
 */
export const CreateExercise = Schema.Struct({
  title: ExerciseTitle,
  link: Schema.optional(Schema.NullOr(ExerciseLink)),
  note: Schema.optional(Schema.NullOr(ExerciseNote)),
  skillIds: ExerciseSkillIds,
});

export type CreateExercise = typeof CreateExercise.Type;

/**
 * Changes any of an Exercise's fields, archives it (`archived: true`) or restores it
 * (`archived: false`). A null link or note clears it. At least one field is required. Archiving an
 * archived one keeps the date it was first archived.
 */
export const UpdateExercise = Schema.Struct({
  title: Schema.optional(ExerciseTitle),
  link: Schema.optional(Schema.NullOr(ExerciseLink)),
  note: Schema.optional(Schema.NullOr(ExerciseNote)),
  skillIds: Schema.optional(ExerciseSkillIds),
  archived: Schema.optional(Schema.Boolean),
}).check(
  Schema.makeFilter((value) =>
    value.title === undefined &&
    value.link === undefined &&
    value.note === undefined &&
    value.skillIds === undefined &&
    value.archived === undefined
      ? 'At least one field is required'
      : undefined,
  ),
);

export type UpdateExercise = typeof UpdateExercise.Type;

/**
 * An Exercise as the API returns it: one from the Archetype files (`inherited`), which has no note
 * and is never archived, or one of the user's own. `skillIds` are the Skills and subskills it's
 * for, as stored; a missing link, note or date is null.
 */
export const Exercise = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  link: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  skillIds: Schema.Array(Schema.String),
  inherited: Schema.Boolean,
  /** When it was archived: still listed, marked. Null while active, and for an inherited one. */
  archivedAt: Schema.NullOr(Schema.DateFromString),
});

export type Exercise = typeof Exercise.Type;

/**
 * Whose work a Skill's inherited lists draw on (ADR-0134): the source, its license and what we
 * changed, which CC BY asks us to say.
 */
export const ExerciseCredit = Schema.Struct({
  name: Schema.String,
  url: Schema.String,
  license: Schema.String,
  licenseUrl: Schema.String,
  changes: Schema.String,
});

export type ExerciseCredit = typeof ExerciseCredit.Type;

/**
 * A Skill's Exercises: the inherited ones first, in the file's order, then the user's own, in the
 * order they were added, archived ones included; and the credits its page shows.
 */
export const SkillExercises = Schema.Struct({
  exercises: Schema.Array(Exercise),
  credits: Schema.Array(ExerciseCredit),
});

export type SkillExercises = typeof SkillExercises.Type;

/**
 * A missing Exercise, another user's or an inherited one, which can't be changed: always 404, never
 * 403, so existence never leaks.
 */
export class ExerciseNotFound extends Schema.TaggedError<
  ExerciseNotFound,
  { readonly brand: unique symbol }
>()('ExerciseNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The user already has `MAX_EXERCISES` Exercises of their own, archived ones included: a 400. */
export class TooManyExercises extends Schema.TaggedError<
  TooManyExercises,
  { readonly brand: unique symbol }
>()('TooManyExercises', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * Exercises (GLOSSARY.md): the ones a Skill comes with and the user's own. Every id in `skillIds`
 * goes through the Skill tree: one that isn't the user's or in the files is SkillNotFound, a newly
 * named unavailable one SkillArchived, and of two ids for one node the first stays. The Skills are
 * checked before the limit.
 */
export class ExercisesApi extends HttpApiGroup.make('exercises')
  .add(
    // A Skill's, by either id of its node, with its subskills'; a subskill's, only its own.
    HttpApiEndpoint.get('listForSkill', '/api/skills/:id/exercises', {
      params: { id: SkillId },
      success: SkillExercises,
      error: [SkillNotFound],
    }),
    HttpApiEndpoint.post('create', '/api/exercises', {
      payload: CreateExercise.check(isFreeOfNul),
      success: Exercise.pipe(HttpApiSchema.status(201)),
      error: [SkillNotFound, SkillArchived, TooManyExercises],
    }),
    // Changes, archives or restores one of the user's own. There's no delete: it's archived.
    HttpApiEndpoint.patch('update', '/api/exercises/:id', {
      params: { id: ExerciseId },
      payload: UpdateExercise.check(isFreeOfNul),
      success: Exercise,
      error: [ExerciseNotFound, SkillNotFound, SkillArchived],
    }),
  )
  .middleware(Authorization) {}

/** The most characters a Persona's name can have, once trimmed. */
export const MAX_PERSONA_NAME = 80;

/** The most Personas one user can have, archived ones included. */
export const MAX_PERSONAS = 20;

/** The most Skills one Persona can have, archived Skills included. */
export const MAX_PERSONA_SKILLS = 50;

/** A Persona's name: 1–80 characters once trimmed, ignoring case when compared. */
export const PersonaName = LibraryName(MAX_PERSONA_NAME);

/** The most different Archetypes one Persona can be based on. */
export const MAX_PERSONA_ARCHETYPES = 20;

/** An Archetype's id: a UUID. A malformed one is a 400. */
const ArchetypeId = Schema.String.check(Schema.isUUID());

/**
 * The Archetypes a Persona is based on, as sent (ADR-0134): at most `MAX_PERSONA_ARCHETYPES`
 * different ids, ignoring case, so a repeated one counts once. More is a 400.
 */
export const ArchetypeIds = Schema.Array(ArchetypeId).check(
  Schema.makeFilter((ids: readonly string[]) =>
    new Set(ids.map((id) => id.toLowerCase())).size > MAX_PERSONA_ARCHETYPES
      ? `must hold at most ${MAX_PERSONA_ARCHETYPES} different ids`
      : undefined,
  ),
);

/** Adds a Persona, based on `archetypeIds` when they're given, and on none without them. */
export const CreatePersona = Schema.Struct({
  name: PersonaName,
  archetypeIds: Schema.optional(ArchetypeIds),
});

export type CreatePersona = typeof CreatePersona.Type;

/** Renames, archives or restores a Persona. */
export const UpdatePersona = UpdateLibraryItem(PersonaName);

export type UpdatePersona = typeof UpdatePersona.Type;

/**
 * One Skill a Persona has (ADR-0138): the id of its node in the Skill tree, whether this Persona
 * inherits it (rather than the user adding it), and the ids of its available subskills, except
 * those this Persona hides.
 */
export const PersonaSkill = Schema.Struct({
  id: Schema.String,
  inherited: Schema.Boolean,
  subskillIds: Schema.Array(Schema.String),
});

export type PersonaSkill = typeof PersonaSkill.Type;

/** A list a server from before it leaves out, which reads as empty. */
const ListOr = <S extends Schema.Top>(item: S) =>
  Schema.Array(item).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed<ReadonlyArray<S['Encoded']>>([])),
  );

/**
 * A Persona (GLOSSARY.md) as the API returns it: the kind of candidate the user applies as, with
 * the Skills that kind of job needs. `skillIds` are the user's own Skills added to it, in Skill
 * name order, ignoring case, archived ones included. `archetypeIds` are the Archetypes it's based
 * on, retired and unknown ones included, in the files' order and then by id; `hiddenSkillIds` the
 * Skills and subskills it would inherit if it didn't hide them; and `allSkills` every Skill it has,
 * inherited and its own, by name (ADR-0138). A server from before them leaves those three out,
 * which reads as empty.
 */
export const Persona = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** When it was archived: hidden from pickers, still shown where it's named. Null while active. */
  archivedAt: Schema.NullOr(Schema.DateFromString),
  skillIds: Schema.Array(Schema.String),
  archetypeIds: ListOr(Schema.String),
  hiddenSkillIds: ListOr(Schema.String),
  allSkills: ListOr(PersonaSkill),
  createdAt: Schema.DateFromString,
});

export type Persona = typeof Persona.Type;

/**
 * Replaces the whole set of Archetypes a Persona is based on; `[]` clears it. `confirmed` saves it
 * even when it makes some of the user's own subskills or Exercises unavailable (`LosesOwnItems`).
 */
export const SetPersonaArchetypes = Schema.Struct({
  archetypeIds: ArchetypeIds,
  confirmed: Schema.optional(Schema.Boolean),
});

export type SetPersonaArchetypes = typeof SetPersonaArchetypes.Type;

/**
 * Hides an inherited Skill or subskill from a Persona. `confirmed` saves it even when it makes some
 * of the user's own subskills or Exercises unavailable (`LosesOwnItems`).
 */
export const HidePersonaSkill = Schema.Struct({ confirmed: Schema.optional(Schema.Boolean) });

export type HidePersonaSkill = typeof HidePersonaSkill.Type;

/**
 * An Archetype (GLOSSARY.md) as the API lists it: a kind of candidate, with the ids of the Skills
 * it holds. A `retired` one can't be newly chosen; a Persona based on it already keeps it.
 */
export const Archetype = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  skillIds: Schema.Array(Schema.String),
  retired: Schema.Boolean,
});

export type Archetype = typeof Archetype.Type;

/**
 * The id isn't an Archetype, or is a retired one the Persona isn't based on already: a 404, and
 * nothing changes.
 */
export class ArchetypeNotFound extends Schema.TaggedError<
  ArchetypeNotFound,
  { readonly brand: unique symbol }
>()('ArchetypeNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** One of the user's own subskills that a change would make unavailable. */
export const LostSubskill = Schema.Struct({ id: Schema.String, name: Schema.String });

/** One of the user's own Exercises that a change would make unavailable. */
export const LostExercise = Schema.Struct({ id: Schema.String, title: Schema.String });

/**
 * Hiding a Skill, or changing a Persona's Archetypes, would make some of the user's own subskills
 * or Exercises unavailable (ADR-0138), which it lists: a 409, and nothing changes. Sending it again
 * with `confirmed: true` saves it.
 */
export class LosesOwnItems extends Schema.TaggedError<
  LosesOwnItems,
  { readonly brand: unique symbol }
>()(
  'LosesOwnItems',
  { subskills: Schema.Array(LostSubskill), exercises: Schema.Array(LostExercise) },
  { httpApiStatus: 409 },
) {
  readonly [ErrorReporter.ignore] = true;
}

/** The Archetypes, in the files' order, retired ones included. */
export class ArchetypesApi extends HttpApiGroup.make('archetypes')
  .add(HttpApiEndpoint.get('list', '/', { success: Schema.Array(Archetype) }))
  .middleware(Authorization)
  .prefix('/api/archetypes') {}

/** A Persona's id: a UUID. A malformed one fails the params schema: 400. */
const PersonaId = Schema.String.check(Schema.isUUID());

/** Whether `value` could be a Persona's id. */
export const isPersonaId = Schema.is(PersonaId);

export const AddPersonaSkill = Schema.Struct({ skillId: SkillId });

export type AddPersonaSkill = typeof AddPersonaSkill.Type;

/**
 * A missing Persona, or another user's: always 404, never 403. Defined once, here: the endpoints
 * of other modules that take a Persona id (an Application's) declare this one.
 */
export class PersonaNotFound extends Schema.TaggedError<
  PersonaNotFound,
  { readonly brand: unique symbol }
>()('PersonaNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The Persona is archived, so it can't be newly picked: for the endpoints of other modules that
 * take a Persona id (an Application's). Defined once, here.
 */
export class PersonaArchived extends Schema.TaggedError<
  PersonaArchived,
  { readonly brand: unique symbol }
>()('PersonaArchived', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The user already has a Persona by that name, ignoring case and surrounding spaces. `archived`
 * says whether that Persona is archived, so the user can be told to restore it instead.
 */
export class PersonaNameTaken extends Schema.TaggedError<
  PersonaNameTaken,
  { readonly brand: unique symbol }
>()('PersonaNameTaken', { archived: Schema.Boolean }, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The user already has `MAX_PERSONAS` Personas, archived ones included: a 400. */
export class TooManyPersonas extends Schema.TaggedError<
  TooManyPersonas,
  { readonly brand: unique symbol }
>()('TooManyPersonas', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The Persona already has `MAX_PERSONA_SKILLS` Skills: a 400. */
export class TooManyPersonaSkills extends Schema.TaggedError<
  TooManyPersonaSkills,
  { readonly brand: unique symbol }
>()('TooManyPersonaSkills', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

export class PersonasApi extends HttpApiGroup.make('personas')
  .add(
    // Every Persona of the user's, archived ones included, by name ignoring case.
    HttpApiEndpoint.get('list', '/', { success: Schema.Array(Persona) }),
    // An Archetype id is checked before the name, and the name before the limit.
    HttpApiEndpoint.post('create', '/', {
      payload: CreatePersona.check(isFreeOfNul),
      success: Persona.pipe(HttpApiSchema.status(201)),
      error: [ArchetypeNotFound, PersonaNameTaken, TooManyPersonas],
    }),
    // Renames, archives or restores a Persona. There's no delete: Applications refer to Personas.
    HttpApiEndpoint.patch('update', '/:id', {
      params: { id: PersonaId },
      payload: UpdatePersona.check(isFreeOfNul),
      success: Persona,
      error: [PersonaNotFound, PersonaNameTaken],
    }),
    // Adds one of the user's active top-level Skills; one the Persona has already is a no-op. A
    // subskill is SkillNotFound: a Persona has whole Skills.
    HttpApiEndpoint.post('addSkill', '/:id/skills', {
      params: { id: PersonaId },
      payload: AddPersonaSkill.check(isFreeOfNul),
      success: Persona,
      error: [PersonaNotFound, SkillNotFound, SkillArchived, TooManyPersonaSkills],
    }),
    // Removes a Skill; one the Persona doesn't have is a no-op.
    HttpApiEndpoint.delete('removeSkill', '/:id/skills/:skillId', {
      params: { id: PersonaId, skillId: SkillId },
      success: Persona,
      error: [PersonaNotFound, SkillNotFound],
    }),
    // Replaces the Archetypes it's based on. An unknown id, or a retired one it isn't based on
    // already, is ArchetypeNotFound; one that would make the user's own subskills or Exercises
    // unavailable is LosesOwnItems until it's sent as confirmed.
    HttpApiEndpoint.put('setArchetypes', '/:id/archetypes', {
      params: { id: PersonaId },
      payload: SetPersonaArchetypes.check(isFreeOfNul),
      success: Persona,
      error: [PersonaNotFound, ArchetypeNotFound, LosesOwnItems],
    }),
    // Hides an inherited Skill or subskill it inherits (one it hides already is a no-op); any other
    // id is SkillNotFound.
    HttpApiEndpoint.put('hideSkill', '/:id/hidden-skills/:skillId', {
      params: { id: PersonaId, skillId: SkillId },
      payload: HidePersonaSkill.check(isFreeOfNul),
      success: Persona,
      error: [PersonaNotFound, SkillNotFound, LosesOwnItems],
    }),
    // Shows what it hid; an id it doesn't hide is a no-op, whoever's it is, so it never says
    // whether a Skill exists.
    HttpApiEndpoint.delete('showSkill', '/:id/hidden-skills/:skillId', {
      params: { id: PersonaId, skillId: SkillId },
      success: Persona,
      error: [PersonaNotFound],
    }),
  )
  .middleware(Authorization)
  .prefix('/api/personas') {}

/**
 * The kinds of Document (GLOSSARY.md) a Persona holds, one of each: the one spelling of them, in
 * URLs, the database's `document_kind` enum and the web app.
 */
export const DOCUMENT_KINDS = ['resume', 'cover-letter'] as const;

export const DocumentKind = Schema.Literals(DOCUMENT_KINDS);

export type DocumentKind = typeof DocumentKind.Type;

/** Whether `value` is a kind of Document, as a URL's `:kind` must be. */
export const isDocumentKind = Schema.is(DocumentKind);

/** The most characters a Document's draft can have. */
export const MAX_DOCUMENT_TEXT = 50_000;

/** The largest revision a Document can be at: Postgres's largest `integer`. */
export const MAX_REVISION = 2_147_483_647;

/**
 * Which save of the draft a Document is at: 0 before it's first written, one more on each save. A
 * save sends the revision it was edited from, so a change made since in another tab or device is
 * never silently overwritten. It's at most `MAX_REVISION`, the largest the database's `integer`
 * column holds, so a larger one is a 400 rather than a failed query.
 */
const Revision = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_REVISION),
);

/**
 * Saves a Document's draft. `text` is kept exactly as sent, up to `MAX_DOCUMENT_TEXT` characters,
 * and may be empty; `revision` is the one the draft was edited from.
 */
export const PutDocument = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(MAX_DOCUMENT_TEXT)),
  revision: Revision,
});

export type PutDocument = typeof PutDocument.Type;

/**
 * A Persona's Document as the API returns it: its draft (GLOSSARY.md). One never written is the
 * empty draft at revision 0, with no `updatedAt`.
 */
export const Document = Schema.Struct({
  personaId: Schema.String,
  kind: DocumentKind,
  text: Schema.String,
  revision: Revision,
  /** When the draft was last saved: null before it's first written. */
  updatedAt: Schema.NullOr(Schema.DateFromString),
});

export type Document = typeof Document.Type;

/**
 * The draft was saved from another tab or device since the revision a save sent: a 409, and the
 * stored draft is unchanged. Reloading shows the latest.
 */
export class DraftChanged extends Schema.TaggedError<
  DraftChanged,
  { readonly brand: unique symbol }
>()('DraftChanged', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The most characters a Version's label can have, once trimmed. */
export const MAX_VERSION_LABEL = 80;

/**
 * A Version's label: at most `MAX_VERSION_LABEL` characters once trimmed, trimmed in both
 * directions like a Library name. A blank one trims to `""`, which the API stores as no label.
 */
export const VersionLabel = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.makeFilter((value: string) =>
        value.trim().length > MAX_VERSION_LABEL
          ? `must be at most ${MAX_VERSION_LABEL} characters`
          : undefined,
      ),
    ),
    new SchemaTransformation.Transformation(SchemaGetter.trim(), SchemaGetter.trim()),
  ),
);

/**
 * Freezes a Document's draft as a Version, optionally labeled. A label that's missing, null or
 * blank is no label.
 */
export const CreateVersion = Schema.Struct({
  label: Schema.optional(Schema.NullOr(VersionLabel)),
});

export type CreateVersion = typeof CreateVersion.Type;

/**
 * A Version (GLOSSARY.md) without its text, as a Document's history lists it. `number` is 1 for
 * the Document's first and one more for each after it; `label` is null when it has none.
 */
export const VersionSummary = Schema.Struct({
  id: Schema.String,
  personaId: Schema.String,
  kind: DocumentKind,
  number: Schema.Int,
  label: Schema.NullOr(Schema.String),
  createdAt: Schema.DateFromString,
});

export type VersionSummary = typeof VersionSummary.Type;

/** A Version with its text: the frozen wording of a Document. It never changes. */
export const Version = Schema.Struct({ ...VersionSummary.fields, text: Schema.String });

export type Version = typeof Version.Type;

/**
 * Imports a file into a Document (GLOSSARY.md): the draft at `revision` is frozen as a Version
 * labeled `label` (a blank one is none), then replaced by `text`, as `PutDocument` saves it. The
 * label is required: the web app always names what the import replaced.
 */
export const ImportDocument = Schema.Struct({ ...PutDocument.fields, label: VersionLabel });

export type ImportDocument = typeof ImportDocument.Type;

/**
 * What an Import answers: the saved draft, and the Version the previous draft was frozen as (a new
 * one, or the latest when the draft equalled it, its own label kept). `null` when the previous
 * draft was empty, never written or `""`, so nothing was frozen.
 */
export const ImportedDocument = Schema.Struct({
  document: Document,
  version: Schema.NullOr(VersionSummary),
});

export type ImportedDocument = typeof ImportedDocument.Type;

/** A Version's id: a UUID. A malformed one fails the params schema: 400. */
const VersionId = Schema.String.check(Schema.isUUID());

/** Whether `value` could be a Version's id, as a URL's `:versionId` must be. */
export const isVersionId = Schema.is(VersionId);

/** The draft is empty, so there's nothing to freeze as a Version: a 409, and none is created. */
export class DocumentEmpty extends Schema.TaggedError<
  DocumentEmpty,
  { readonly brand: unique symbol }
>()('DocumentEmpty', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The most Versions one user can have, across all their Personas and both kinds of Document.
 * Versions are never deleted, so a user at the limit can still send or tailor with a draft that
 * equals its Document's latest Version, which creates none.
 */
export const MAX_VERSIONS = 500;

/**
 * The user already has `MAX_VERSIONS` Versions, so freezing a changed draft can't create another:
 * a 400, and nothing the request would have changed is.
 */
export class TooManyVersions extends Schema.TaggedError<
  TooManyVersions,
  { readonly brand: unique symbol }
>()('TooManyVersions', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A missing Version, or another user's: always 404, never 403. */
export class VersionNotFound extends Schema.TaggedError<
  VersionNotFound,
  { readonly brand: unique symbol }
>()('VersionNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * A Fork (GLOSSARY.md, ADR-0092): an Application's own copy of a Version of its Persona's resume or
 * cover letter, tailored for that company. `versionId` is the Version it came from; `revision`
 * starts at 1 and counts saves as a Document's does, and a save takes the same `PutDocument`.
 * `sentAt` is null until it's sent with its Application.
 */
export const Fork = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  kind: DocumentKind,
  versionId: Schema.String,
  text: Schema.String,
  revision: Revision,
  sentAt: Schema.NullOr(Schema.DateFromString),
  updatedAt: Schema.DateFromString,
});

export type Fork = typeof Fork.Type;

/** The Application has no Fork of that kind: always 404. Another user's is ApplicationNotFound. */
export class ForkNotFound extends Schema.TaggedError<
  ForkNotFound,
  { readonly brand: unique symbol }
>()('ForkNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The Fork was sent with its Application (its `sentAt` is set), so it can't be edited or discarded:
 * a 409, and it's unchanged. A send that failed after the Fork was marked leaves it so on a saved
 * Application; sending again records it (ADR-0092).
 */
export class ForkSent extends Schema.TaggedError<ForkSent, { readonly brand: unique symbol }>()(
  'ForkSent',
  {},
  { httpApiStatus: 409 },
) {
  readonly [ErrorReporter.ignore] = true;
}

/** The most characters a Suggestion's passage, the text it replaces, can have. */
export const MAX_SUGGESTION_PASSAGE = 2_000;

/** The most characters a Suggestion's replacement can have. */
export const MAX_SUGGESTION_REPLACEMENT = 2_000;

/** The most characters a Suggestion's reason can have. */
export const MAX_SUGGESTION_REASON = 500;

/** The most characters a Suggestion's quote of the Job description can have. */
export const MAX_SUGGESTION_JOB_QUOTE = 500;

/**
 * The most Suggestions a Fork of each kind can have pending: a new one past it is refused until
 * the user decides some (ADR-0124).
 */
export const MAX_PENDING_SUGGESTIONS: Record<DocumentKind, number> = {
  resume: 10,
  'cover-letter': 5,
};

/** Refuses a string that is empty or only whitespace, without trimming it. */
const isNotBlank = Schema.makeFilter((value: string) =>
  value.trim().length === 0 ? 'must not be blank' : undefined,
);

/**
 * A Suggestion's own fields, as proposed: kept exactly as sent, nothing trimmed, since `passage`
 * must match the Fork's text character for character.
 */
const SuggestionFields = Schema.Struct({
  /** The Fork's text it replaces: 1–`MAX_SUGGESTION_PASSAGE` characters. */
  passage: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SUGGESTION_PASSAGE)),
  /** What replaces it: up to `MAX_SUGGESTION_REPLACEMENT` characters; empty deletes the passage. */
  replacement: Schema.String.check(Schema.isMaxLength(MAX_SUGGESTION_REPLACEMENT)),
  /** Why, for the user: 1–`MAX_SUGGESTION_REASON` characters, not blank. */
  reason: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SUGGESTION_REASON),
    isNotBlank,
  ),
  /** The words of the Job description it answers, verbatim, if any. */
  jobQuote: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SUGGESTION_JOB_QUOTE)),
  ),
  /** Whether it claims something the Fork doesn't already say. */
  newClaim: Schema.Boolean,
});

/** A Suggestion's id: a UUID, in either case. A malformed one fails the params schema: 400. */
const SuggestionId = Schema.String.check(Schema.isUUID());

/**
 * A Suggestion (GLOSSARY.md) as the user's Claude proposes it: an edit to an Application's Fork
 * that replaces `passage`, which must occur in the Fork's text exactly once (`fitsOnce`), with
 * `replacement`. `replaces` names the pending Suggestion on the same Fork it takes the place of
 * (ADR-0129): upper and lower case name the same one. Every text is free of NUL.
 */
export const NewSuggestion = Schema.Struct({
  ...SuggestionFields.fields,
  // A key that's left out, never null or undefined: a null is refused as malformed.
  replaces: Schema.optionalKey(
    SuggestionId.annotate({
      description:
        "The id of one of this document's pending Suggestions, from get_application, that this one takes the place of, on an overlapping passage. Leave it out for a new one.",
    }),
  ),
}).check(isFreeOfNul);

export type NewSuggestion = typeof NewSuggestion.Type;

/** What a replaced Suggestion said, kept on the one that replaced it for the user to see. */
export const ReplacedSuggestion = Schema.Struct({
  id: Schema.String,
  passage: Schema.String,
  replacement: Schema.String,
});

export type ReplacedSuggestion = typeof ReplacedSuggestion.Type;

/**
 * A Suggestion as stored, pending on its Fork: `jobQuote` is null when it quoted nothing.
 * `replaced` is what the Suggestion it replaced said, null when it replaced none; replacing one
 * that itself replaced another keeps only the latest one's text. A server from before the field
 * leaves it out, which reads as null. `jobQuoteChecked` is false for a quote saved while the user
 * had saved no Job description to check it against (none, or only Claude's: ADR-0129), true for
 * every other; left out, it reads as true.
 */
export const Suggestion = Schema.Struct({
  id: Schema.String,
  ...SuggestionFields.fields,
  jobQuote: Schema.NullOr(Schema.String),
  replaced: Schema.NullOr(ReplacedSuggestion).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  jobQuoteChecked: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  createdAt: Schema.DateFromString,
});

export type Suggestion = typeof Suggestion.Type;

/**
 * Whether `passage` occurs in `text` exactly once, compared exactly: no whitespace or case
 * folding, and overlapping occurrences count (`"aa"` occurs twice in `"aaa"`). An empty passage
 * never fits. The one rule for whether a Suggestion can be applied (ADR-0124).
 */
export const fitsOnce = (text: string, passage: string): boolean => {
  if (passage === '') return false;

  const first = text.indexOf(passage);

  return first !== -1 && text.indexOf(passage, first + 1) === -1;
};

/**
 * Whether passages `a` and `b`, each occurring once in `text` (`fitsOnce`), share a character of
 * it: ones that only touch, one ending where the other starts, don't. A passage that doesn't occur
 * shares none. A replacement must overlap the Suggestion it replaces, unless that one no longer
 * fits (ADR-0129).
 */
export const passagesOverlap = (text: string, a: string, b: string): boolean => {
  const atA = text.indexOf(a);
  const atB = text.indexOf(b);

  if (atA === -1 || atB === -1 || a === '' || b === '') return false;

  return atA < atB + b.length && atB < atA + a.length;
};

/**
 * `text` with `passage` replaced by `replacement`, spliced at its first occurrence, so a
 * replacement holding `$&` or `$$` comes out exactly as written (`String.replace` would read
 * them as patterns). The caller checks `fitsOnce` first. An empty replacement deletes the passage.
 */
export const applySuggestion = (text: string, passage: string, replacement: string): string => {
  const at = text.indexOf(passage);

  return text.slice(0, at) + replacement + text.slice(at + passage.length);
};

/** What Accept all would do: the text it leaves and the ids it accepts and skips, in order. */
export interface AcceptAllPlan {
  readonly text: string;
  readonly accepted: string[];
  readonly skipped: string[];
}

/**
 * Accept all (ADR-0124), planned: goes through `suggestions`, already in Suggestion order, and
 * takes each that isn't a new claim (unless `includeNewClaims`), fits once in the text the earlier
 * ones left, and leaves it at most `MAX_DOCUMENT_TEXT` characters; every other is skipped.
 */
export const planAcceptAll = (
  text: string,
  suggestions: ReadonlyArray<Pick<Suggestion, 'id' | 'passage' | 'replacement' | 'newClaim'>>,
  includeNewClaims: boolean,
): AcceptAllPlan => {
  const accepted: string[] = [];
  const skipped: string[] = [];
  let current = text;

  for (const suggestion of suggestions) {
    const takes =
      (includeNewClaims || !suggestion.newClaim) && fitsOnce(current, suggestion.passage);

    const next = takes
      ? applySuggestion(current, suggestion.passage, suggestion.replacement)
      : undefined;

    if (next === undefined || next.length > MAX_DOCUMENT_TEXT) {
      skipped.push(suggestion.id);
    } else {
      current = next;
      accepted.push(suggestion.id);
    }
  }

  return { text: current, accepted, skipped };
};

/**
 * The Fork has no pending Suggestion by that id: decided, expired, never made, of another Fork or
 * another user's. Always 404, so another user's Suggestion is never confirmed to exist.
 */
export class SuggestionNotFound extends Schema.TaggedError<
  SuggestionNotFound,
  { readonly brand: unique symbol }
>()('SuggestionNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The Suggestion's passage no longer occurs exactly once in the Fork's text (`fitsOnce`), so it
 * can't be accepted: a 409, and nothing changes. It can still be dismissed.
 */
export class SuggestionNoLongerFits extends Schema.TaggedError<
  SuggestionNoLongerFits,
  { readonly brand: unique symbol }
>()('SuggestionNoLongerFits', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * Accepting the Suggestion would make the Fork's text longer than `max`, always
 * `MAX_DOCUMENT_TEXT`: a 409, and nothing changes.
 */
export class ForkTooLong extends Schema.TaggedError<
  ForkTooLong,
  { readonly brand: unique symbol }
>()('ForkTooLong', { max: Schema.Int }, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A Persona's Documents: its resume and cover letter, archived Personas' included. */
export class DocumentsApi extends HttpApiGroup.make('documents')
  .add(
    // The draft; one never written is the empty draft at revision 0, and reading creates nothing.
    HttpApiEndpoint.get('get', '/:id/documents/:kind', {
      params: { id: PersonaId, kind: DocumentKind },
      success: Document,
      error: [PersonaNotFound],
    }),
    // Saves the draft as the next revision, if it's still at the one sent.
    HttpApiEndpoint.put('put', '/:id/documents/:kind', {
      params: { id: PersonaId, kind: DocumentKind },
      payload: PutDocument.check(isFreeOfNul),
      success: Document,
      error: [PersonaNotFound, DraftChanged],
    }),
    // Imports a file (GLOSSARY.md): freezes the draft as a Version, then saves the text sent as the
    // next revision, if it's still at the one sent, all in one transaction. A stale revision is
    // `DraftChanged`, a new Version past the user's `MAX_VERSIONS` is `TooManyVersions`, and
    // either way nothing changes.
    HttpApiEndpoint.post('importDraft', '/:id/documents/:kind/import', {
      params: { id: PersonaId, kind: DocumentKind },
      payload: ImportDocument.check(isFreeOfNul),
      success: ImportedDocument,
      error: [PersonaNotFound, DraftChanged, TooManyVersions],
    }),
    // Freezes the draft as the next Version. A draft equal to the latest Version's text answers
    // with that Version, unchanged, and creates none; an empty draft is `DocumentEmpty`. A new
    // Version past the user's `MAX_VERSIONS` is `TooManyVersions`.
    HttpApiEndpoint.post('createVersion', '/:id/documents/:kind/versions', {
      params: { id: PersonaId, kind: DocumentKind },
      payload: CreateVersion.check(isFreeOfNul),
      success: Version.pipe(HttpApiSchema.status(201)),
      error: [PersonaNotFound, DocumentEmpty, TooManyVersions],
    }),
    // The Document's Versions, newest first, without their text.
    HttpApiEndpoint.get('listVersions', '/:id/documents/:kind/versions', {
      params: { id: PersonaId, kind: DocumentKind },
      success: Schema.Array(VersionSummary),
      error: [PersonaNotFound],
    }),
  )
  .middleware(Authorization)
  .prefix('/api/personas') {}

/** A Version by its own id, whichever of the user's Documents it's of. Versions never change. */
export class VersionsApi extends HttpApiGroup.make('versions')
  .add(
    HttpApiEndpoint.get('get', '/:id', {
      params: { id: VersionId },
      success: Version,
      error: [VersionNotFound],
    }),
  )
  .middleware(Authorization)
  .prefix('/api/versions') {}
