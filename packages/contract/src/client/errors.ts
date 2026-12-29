// How an API call's failure reaches the user (ADR-0102). The contract's errors carry no message,
// so this record gives each one a catalog key, which the web app's `errors` catalog translates,
// and the English `message` that logs and Sentry read. A new error in the contract needs an entry
// here, and its key's text in apps/web/src/shared/i18n/en.ts (a test there checks every key).
import { Schema } from 'effect';
import {
  ApplicationHasForks,
  ApplicationHasNoPersona,
  ApplicationNotFound,
  ApplicationSent,
  MAX_APPLICATIONS,
  MAX_PREP_TASKS,
  MAX_ROUNDS,
  MAX_TAGS,
  PrepTaskNotFound,
  RoundNotFound,
  TooManyApplications,
  TooManyPrepTasks,
  TooManyRounds,
  TooManyTags,
} from '../applications.js';
import {
  ArchetypeNotFound,
  DocumentEmpty,
  DraftChanged,
  ForkNotFound,
  ForkSent,
  ForkTooLong,
  ExerciseNotFound,
  LosesOwnItems,
  MAX_DOCUMENT_TEXT,
  MAX_EXERCISES,
  MAX_PERSONAS,
  MAX_PERSONA_SKILLS,
  MAX_SKILLS,
  MAX_VERSIONS,
  PersonaArchived,
  PersonaNameTaken,
  PersonaNotFound,
  SkillAlreadyMatched,
  SkillArchived,
  SkillNameTaken,
  SkillNotFound,
  SuggestionNoLongerFits,
  SuggestionNotFound,
  TooManyExercises,
  TooManyPersonaSkills,
  TooManyPersonas,
  TooManySkills,
  TooManyVersions,
  VersionNotFound,
} from '../personas.js';
import { ConnectedAppNotFound } from '../identity.js';
import { ReportNotFound, ReportRateLimited } from '../support.js';

/** The numbers a key's text shows, by placeholder name (`{ max: 10 }`). */
export type ErrorValues = Readonly<Record<string, number>>;

/** What the user is told about one failure: its catalog key, English and numbers. */
interface Described<K extends string> {
  readonly key: K;
  readonly message: string;
  readonly values: ErrorValues;
}

/** One error of the contract's: every key it can have, and which one a given cause gets. */
interface Entry<K extends string> {
  readonly keys: readonly K[];
  /** The cause's key, English and numbers, or undefined if the cause isn't this error. */
  readonly describe: (cause: unknown) => Described<K> | undefined;
}

/** An error with one key, matched by its schema's `is`. */
function single<const K extends string>(
  is: (cause: unknown) => boolean,
  key: K,
  message: string,
  values: ErrorValues = {},
): Entry<K> {
  return { keys: [key], describe: (cause) => (is(cause) ? { key, message, values } : undefined) };
}

/** An error whose key depends on whether the name it clashes with is archived. */
function byArchived<const Active extends string, const Archived extends string>(
  is: (cause: unknown) => cause is { readonly archived: boolean },
  active: Described<Active>,
  archived: Described<Archived>,
): Entry<Active | Archived> {
  return {
    keys: [active.key, archived.key],
    describe: (cause) => {
      if (!is(cause)) return undefined;

      return cause.archived ? archived : active;
    },
  };
}

// Keyed by each error's tag. Identity's Unauthorized has no entry: the web app never shows it as an
// error (its shell hands every Unauthorized to the identity module, which returns the user to
// sign-in with a notice), so it gets `generic` like any error the contract doesn't know.
const errors = {
  // Applications
  ApplicationNotFound: single(
    Schema.is(ApplicationNotFound),
    'applicationNotFound',
    'That application no longer exists.',
  ),
  TooManyApplications: single(
    Schema.is(TooManyApplications),
    'tooManyApplications',
    `You can have at most ${MAX_APPLICATIONS} applications. Delete one to add another.`,
    { max: MAX_APPLICATIONS },
  ),
  RoundNotFound: single(Schema.is(RoundNotFound), 'roundNotFound', 'That round no longer exists.'),
  TooManyRounds: single(
    Schema.is(TooManyRounds),
    'tooManyRounds',
    `An application can have at most ${MAX_ROUNDS} rounds.`,
    { max: MAX_ROUNDS },
  ),
  TooManyTags: single(
    Schema.is(TooManyTags),
    'tooManyTags',
    `A round can have at most ${MAX_TAGS} tags.`,
    { max: MAX_TAGS },
  ),
  PrepTaskNotFound: single(
    Schema.is(PrepTaskNotFound),
    'prepTaskNotFound',
    'That prep task no longer exists.',
  ),
  TooManyPrepTasks: single(
    Schema.is(TooManyPrepTasks),
    'tooManyPrepTasks',
    `A round can have at most ${MAX_PREP_TASKS} prep tasks.`,
    { max: MAX_PREP_TASKS },
  ),
  ApplicationSent: single(
    Schema.is(ApplicationSent),
    'applicationSent',
    'This application was sent, so its tailored documents can no longer change.',
  ),
  ApplicationHasNoPersona: single(
    Schema.is(ApplicationHasNoPersona),
    'applicationHasNoPersona',
    'Pick a persona for this application first, to tailor its documents.',
  ),
  ApplicationHasForks: single(
    Schema.is(ApplicationHasForks),
    'applicationHasForks',
    'This application has tailored documents. Discard them to change its persona.',
  ),

  // Personas
  SkillNotFound: single(Schema.is(SkillNotFound), 'skillNotFound', 'That skill no longer exists.'),
  SkillNameTaken: byArchived(
    Schema.is(SkillNameTaken),
    {
      key: 'skillNameTaken.active',
      message: 'You already have a skill with that name.',
      values: {},
    },
    {
      key: 'skillNameTaken.archived',
      message: 'You have an archived skill with that name. Restore it instead.',
      values: {},
    },
  ),
  TooManySkills: single(
    Schema.is(TooManySkills),
    'tooManySkills',
    `You can have at most ${MAX_SKILLS} skills, archived ones included.`,
    { max: MAX_SKILLS },
  ),
  SkillArchived: single(
    Schema.is(SkillArchived),
    'skillArchived',
    "That skill isn't available any more. Pick another.",
  ),
  SkillAlreadyMatched: single(
    Schema.is(SkillAlreadyMatched),
    'skillAlreadyMatched',
    'Another of your skills already stands for that one.',
  ),
  ExerciseNotFound: single(
    Schema.is(ExerciseNotFound),
    'exerciseNotFound',
    'That exercise no longer exists.',
  ),
  TooManyExercises: single(
    Schema.is(TooManyExercises),
    'tooManyExercises',
    `You can have at most ${MAX_EXERCISES} exercises, archived ones included.`,
    { max: MAX_EXERCISES },
  ),
  PersonaNotFound: single(
    Schema.is(PersonaNotFound),
    'personaNotFound',
    'That persona no longer exists.',
  ),
  PersonaArchived: single(
    Schema.is(PersonaArchived),
    'personaArchived',
    'That persona is archived. Restore it to pick it.',
  ),
  PersonaNameTaken: byArchived(
    Schema.is(PersonaNameTaken),
    {
      key: 'personaNameTaken.active',
      message: 'You already have a persona with that name.',
      values: {},
    },
    {
      key: 'personaNameTaken.archived',
      message: 'You have an archived persona with that name. Restore it instead.',
      values: {},
    },
  ),
  TooManyPersonas: single(
    Schema.is(TooManyPersonas),
    'tooManyPersonas',
    `You can have at most ${MAX_PERSONAS} personas, archived ones included.`,
    { max: MAX_PERSONAS },
  ),
  TooManyPersonaSkills: single(
    Schema.is(TooManyPersonaSkills),
    'tooManyPersonaSkills',
    `A persona can have at most ${MAX_PERSONA_SKILLS} skills.`,
    { max: MAX_PERSONA_SKILLS },
  ),
  ArchetypeNotFound: single(
    Schema.is(ArchetypeNotFound),
    'archetypeNotFound',
    'That archetype no longer exists.',
  ),
  LosesOwnItems: single(
    Schema.is(LosesOwnItems),
    'losesOwnItems',
    'That would leave some of your own subskills or exercises unavailable.',
  ),
  DraftChanged: single(
    Schema.is(DraftChanged),
    'draftChanged',
    'This document changed in another tab or device. Reload to see the latest.',
  ),
  DocumentEmpty: single(
    Schema.is(DocumentEmpty),
    'documentEmpty',
    "There's nothing to save yet: this document is empty.",
  ),
  VersionNotFound: single(Schema.is(VersionNotFound), 'versionNotFound', 'Version not found.'),
  TooManyVersions: single(
    Schema.is(TooManyVersions),
    'tooManyVersions',
    `You can have at most ${MAX_VERSIONS} versions across all your documents.`,
    { max: MAX_VERSIONS },
  ),
  ForkNotFound: single(
    Schema.is(ForkNotFound),
    'forkNotFound',
    'That tailored document no longer exists.',
  ),
  ForkSent: single(
    Schema.is(ForkSent),
    'forkSent',
    'This tailored document was sent with the application, so it can no longer change.',
  ),
  SuggestionNotFound: single(
    Schema.is(SuggestionNotFound),
    'suggestionNotFound',
    'That suggestion is gone.',
  ),
  SuggestionNoLongerFits: single(
    Schema.is(SuggestionNoLongerFits),
    'suggestionNoLongerFits',
    'That suggestion no longer fits the text.',
  ),
  ForkTooLong: single(
    Schema.is(ForkTooLong),
    'forkTooLong',
    `Accepting that would make the text longer than ${MAX_DOCUMENT_TEXT} characters.`,
    { max: MAX_DOCUMENT_TEXT },
  ),

  // Support
  ReportRateLimited: single(
    Schema.is(ReportRateLimited),
    'reportRateLimited',
    "We've received a lot of reports in the last hour. Please try again later.",
  ),
  // Identity
  ConnectedAppNotFound: single(
    Schema.is(ConnectedAppNotFound),
    'connectedAppNotFound',
    'That app is no longer connected.',
  ),
  // Only the factory reads reports back (ADR-0041); no page shows this.
  ReportNotFound: single(
    Schema.is(ReportNotFound),
    'reportNotFound',
    'That report no longer exists.',
  ),
};

// A request body the contract rejects, caught before it's sent. The schema's own text (which field
// and why) is library wording, not for the user: it stays in `cause`, for logs and Sentry. A form
// that wants to name a field's problem checks that field itself (RoundTags does).
const invalidInput = {
  key: 'invalidInput',
  message: 'Check what you entered and try again.',
  values: {},
} as const satisfies Described<string>;

// Anything else: a defect, a server error, an error the contract doesn't know, Unauthorized.
const generic = {
  key: 'generic',
  message: 'Something went wrong. Please try again.',
  values: {},
} as const satisfies Described<string>;

type KeysOf<E> = E extends Entry<infer K> ? K : never;

/** Every catalog key an `ApiError` can carry. */
export type ErrorKey =
  KeysOf<(typeof errors)[keyof typeof errors]> | typeof invalidInput.key | typeof generic.key;

/** Every key once, for the web app's test that its `errors` catalog has text for each. */
export const errorKeys: readonly ErrorKey[] = [
  ...Object.values(errors).flatMap((entry): readonly ErrorKey[] => entry.keys),
  invalidInput.key,
  generic.key,
];

export interface ApiErrorOptions {
  readonly cause: unknown;
  readonly key: ErrorKey;
  readonly values: ErrorValues;
}

/**
 * A failed API call. `key` and `values` are what the web app shows, through its `errors` catalog;
 * `message` is English for logs and Sentry, never shown. `cause` is the original error.
 */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly key: ErrorKey;
  readonly values: ErrorValues;

  constructor(message: string, options: ApiErrorOptions) {
    super(message, { cause: options.cause });
    this.key = options.key;
    this.values = options.values;
  }
}

const describe = (cause: unknown): Described<ErrorKey> => {
  for (const entry of Object.values(errors)) {
    const described = entry.describe(cause);

    if (described) return described;
  }

  return Schema.isSchemaError(cause) ? invalidInput : generic;
};

export function toApiError(cause: unknown): ApiError {
  const { key, message, values } = describe(cause);

  return new ApiError(message, { cause, key, values });
}
