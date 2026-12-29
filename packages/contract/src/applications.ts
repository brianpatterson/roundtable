// The applications module's contract: job applications, their Rounds, and their CRUD endpoints,
// all behind the identity module's Authorization middleware.
import { Effect, ErrorReporter, Schema, SchemaGetter, SchemaTransformation } from 'effect';
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api';
import { Authorization } from './identity.js';
import { InterviewType } from './interview-types.js';
import {
  DocumentEmpty,
  DocumentKind,
  DraftChanged,
  Fork,
  ForkNotFound,
  ForkSent,
  ForkTooLong,
  MAX_PENDING_SUGGESTIONS,
  PersonaArchived,
  PersonaNotFound,
  PutDocument,
  SkillArchived,
  SkillNotFound,
  Suggestion,
  SuggestionNoLongerFits,
  SuggestionNotFound,
  TooManyVersions,
  VersionSummary,
} from './personas.js';
import { isFreeOfNul, WebUrl } from './requests.js';

/**
 * The stages an application can be in, in display order (ADR-0045). `saved` is a posting not yet
 * sent; every other status means it was sent, on its `appliedAt` date. The Postgres enum is made
 * from it (apps/api/src/modules/applications/schema.ts), in this order.
 */
export const APPLICATION_STATUSES = [
  'saved',
  'applied',
  'interviewing',
  'offer',
  'accepted',
  'rejected',
  'withdrawn',
] as const;

export const ApplicationStatus = Schema.Literals(APPLICATION_STATUSES);

export type ApplicationStatus = typeof ApplicationStatus.Type;

/**
 * The statuses of an Application still in play: the Agenda shows their Rounds (ADR-0070). An
 * accepted, rejected or withdrawn one is over.
 */
export const OPEN_APPLICATION_STATUSES = [
  'saved',
  'applied',
  'interviewing',
  'offer',
] as const satisfies readonly ApplicationStatus[];

const MAX_TEXT = 200;

/**
 * Company and job title: 1–200 characters once trimmed. Trimmed in both directions: the server
 * trims what it receives, and the typed client trims what it sends. (`Schema.Trim` only trims on
 * decode, so the client would refuse to encode " Acme" from a form instead of sending "Acme".)
 */
const Text = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.makeFilter((value: string) => {
        const length = value.trim().length;

        if (length === 0) return 'must not be blank';

        return length > MAX_TEXT ? `must be at most ${MAX_TEXT} characters` : undefined;
      }),
    ),
    new SchemaTransformation.Transformation(SchemaGetter.trim(), SchemaGetter.trim()),
  ),
);

/** A posting's address: an http(s) URL of at most 2000 characters. */
const JobUrl = WebUrl(2000);

/**
 * Whether `value` names a time zone, like `America/New_York` or `UTC`: one `Intl` knows, written
 * as a name. An offset (`+05:30`) isn't one: places change offsets over the year.
 */
const isTimeZoneName = (value: string) => {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(value)) return false;

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });

    return true;
  } catch {
    return false;
  }
};

/**
 * The user's time zone, as the browser reports it. A request that changes what's inferred from a
 * Round's date sends it, so "the same day" is the user's day, not the server's. Without it, UTC.
 */
export const TimeZone = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.makeFilter((value: string) => (isTimeZoneName(value) ? undefined : 'must be a time zone')),
);

/** Whether `value` is a time zone the API accepts. */
export const isTimeZone = Schema.is(TimeZone);

/**
 * The Persona (GLOSSARY.md) an Application is made as: one of the user's, a UUID, or null for none.
 * A malformed one is a 400. Picking an archived one is `PersonaArchived`; keeping one that was
 * archived since isn't.
 */
const ApplicationPersonaId = Schema.NullOr(Schema.String.check(Schema.isUUID()));

export const CreateApplication = Schema.Struct({
  company: Text,
  jobTitle: Text,
  jobUrl: Schema.optional(Schema.NullOr(JobUrl)),
  status: Schema.optional(ApplicationStatus),
  personaId: Schema.optional(ApplicationPersonaId),
});

export type CreateApplication = typeof CreateApplication.Type;

/** The earliest applied date an update can give (ADR-0130). */
export const EARLIEST_APPLIED_AT = new Date('2000-01-01T00:00:00Z');

/** An applied date the user gives (ADR-0130): an instant, from `EARLIEST_APPLIED_AT` on. */
const AppliedAt = Schema.DateFromString.check(
  Schema.isGreaterThanOrEqualToDate(EARLIEST_APPLIED_AT),
);

export const UpdateApplication = Schema.Struct({
  company: Schema.optional(Text),
  jobTitle: Schema.optional(Text),
  jobUrl: Schema.optional(Schema.NullOr(JobUrl)),
  status: Schema.optional(ApplicationStatus),
  /** Changes its Persona, whatever its status; `null` clears it. */
  personaId: Schema.optional(ApplicationPersonaId),
  /** The user's time zone: a change to rejected fails the latest Rounds of their day. */
  timeZone: Schema.optional(TimeZone),
  /**
   * When it was sent, for one sent earlier than now (ADR-0130): only beside a `status` other than
   * `saved`. Used only when the update moves it out of `saved`, as the earlier of it and the
   * server's clock; ignored for one already sent. Without it, the server's clock.
   */
  appliedAt: Schema.optional(AppliedAt),
}).check(
  Schema.makeFilter((value) =>
    Object.keys(value).some((key) => key !== 'timeZone')
      ? undefined
      : 'At least one field is required',
  ),
  Schema.makeFilter((value) =>
    value.appliedAt !== undefined && (value.status === undefined || value.status === 'saved')
      ? 'An applied date needs a status other than saved'
      : undefined,
  ),
);

export type UpdateApplication = typeof UpdateApplication.Type;

/** An application as the API returns it: `Date`s in code, ISO 8601 strings on the wire. */
export const Application = Schema.Struct({
  id: Schema.String,
  company: Schema.String,
  jobTitle: Schema.String,
  jobUrl: Schema.NullOr(Schema.String),
  status: ApplicationStatus,
  /**
   * When it was sent: null while `saved`. Set by the server, never by a request (ADR-0045). A
   * server from before the column leaves it out, which reads as null.
   */
  appliedAt: Schema.NullOr(Schema.DateFromString).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * The Persona it's made as, archived or not (the web app marks an archived one), or null for
   * none: a plain id (ADR-0044). A server from before the column leaves it out, which reads as null.
   */
  personaId: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * The Version (GLOSSARY.md) of its Persona's resume it was sent with: frozen when it left
   * `saved`, a plain id (ADR-0044). Null while saved, with no Persona or an empty resume, or sent
   * before Versions were recorded. A server from before the field leaves it out, which reads as null.
   */
  sentResumeId: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** The Version of its Persona's cover letter it was sent with, as `sentResumeId`. */
  sentCoverLetterId: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  createdAt: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
});

export type Application = typeof Application.Type;

/** The longest Job description (GLOSSARY.md) an Application can have, in characters once trimmed. */
export const MAX_JOB_DESCRIPTION = 20000;

/**
 * A Job description's text as sent: trimmed in both directions, like `Text`, so the typed client
 * trims what it sends; at most `MAX_JOB_DESCRIPTION` characters once trimmed, counted on the
 * trimmed value because the check also runs on encode, before the trim; and, unlike `Text`, allowed
 * to be empty, which clears it. UTF-16 units, never stricter than the database's `char_length`.
 *
 * `description`, when given, goes on the text as sent, which a JSON Schema of it describes: one
 * annotated after the trimming transform would be lost there. The Connector's
 * `save_job_description` takes it so (ADR-0129).
 */
export const jobDescriptionText = (description?: string) =>
  (description === undefined ? Schema.String : Schema.String.annotate({ description })).pipe(
    Schema.decodeTo(
      Schema.String.check(
        Schema.makeFilter((value: string) =>
          value.trim().length > MAX_JOB_DESCRIPTION
            ? `must be at most ${MAX_JOB_DESCRIPTION} characters`
            : undefined,
        ),
      ),
      new SchemaTransformation.Transformation(SchemaGetter.trim(), SchemaGetter.trim()),
    ),
  );

const JobDescriptionText = jobDescriptionText();

/**
 * An Application's Job description (GLOSSARY.md): the posting's text, or null for none.
 * `savedByClaude` is true while the text is one the user's Claude saved through the Connector
 * (ADR-0129), until the user saves or clears it themselves; a server from before the field leaves
 * it out, which reads as false.
 */
export const JobDescription = Schema.Struct({
  text: Schema.NullOr(Schema.String),
  savedByClaude: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});

export type JobDescription = typeof JobDescription.Type;

/** Replaces an Application's Job description: empty (or only whitespace) clears it. */
export const PutJobDescription = Schema.Struct({ text: JobDescriptionText });

export type PutJobDescription = typeof PutJobDescription.Type;

// Expected outcomes set ErrorReporter.ignore, or Sentry reports every 404 as an error
// (ADR-0022). contract.test.ts fails if a 4xx error forgets it.

/** A missing application, or another user's: always 404, never 403, so existence never leaks. */
export class ApplicationNotFound extends Schema.TaggedError<
  ApplicationNotFound,
  { readonly brand: unique symbol }
>()('ApplicationNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The Application isn't saved (it was sent), so its Forks (GLOSSARY.md) can't be tailored, edited
 * or discarded: a 409.
 */
export class ApplicationSent extends Schema.TaggedError<
  ApplicationSent,
  { readonly brand: unique symbol }
>()('ApplicationSent', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The Application has no Persona, so it has no Documents to tailor a Fork from: a 409. */
export class ApplicationHasNoPersona extends Schema.TaggedError<
  ApplicationHasNoPersona,
  { readonly brand: unique symbol }
>()('ApplicationHasNoPersona', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * The Application has Forks of its Persona's Documents, so its Persona can't be changed or cleared
 * until they're discarded: a 409, and nothing changes.
 */
export class ApplicationHasForks extends Schema.TaggedError<
  ApplicationHasForks,
  { readonly brand: unique symbol }
>()('ApplicationHasForks', {}, { httpApiStatus: 409 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * What an Application sends, or sent, of one kind of Document (GLOSSARY.md, ADR-0092), told apart
 * by `source`:
 *
 * - `fork`: a saved Application's Fork, or the Fork a sent one recorded. `versionNumber` is the
 *   number of the Version it was tailored from.
 * - `version`: the Version a sent Application recorded.
 * - `draft`: a saved Application's Persona's non-empty draft, with no Fork of that kind. Sending
 *   freezes it as Version `versionNumber`: the latest, when the draft equals its text
 *   (`unchanged`), or the next one. Without the text.
 * - `none`: nothing: no Persona, an empty draft, or a sent Application that recorded nothing.
 */
export const ApplicationDocument = Schema.Union([
  Schema.Struct({
    kind: DocumentKind,
    source: Schema.Literal('fork'),
    fork: Schema.Struct({
      id: Schema.String,
      versionId: Schema.String,
      versionNumber: Schema.Int,
      sentAt: Schema.NullOr(Schema.DateFromString),
      updatedAt: Schema.DateFromString,
      /**
       * How many Suggestions (GLOSSARY.md) it has pending: 0 when none, and always 0 once sent. A
       * server from before Suggestions leaves it out, which reads as 0.
       */
      pendingSuggestions: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    }),
  }),
  Schema.Struct({
    kind: DocumentKind,
    source: Schema.Literal('version'),
    version: VersionSummary,
  }),
  Schema.Struct({
    kind: DocumentKind,
    source: Schema.Literal('draft'),
    personaId: Schema.String,
    versionNumber: Schema.Int,
    unchanged: Schema.Boolean,
  }),
  Schema.Struct({ kind: DocumentKind, source: Schema.Literal('none') }),
]);

export type ApplicationDocument = typeof ApplicationDocument.Type;

/** An application's id: a UUID. */
const ApplicationId = Schema.String.check(Schema.isUUID());

/**
 * Whether `value` could be an application's id. The web app checks a URL's id with it, so a
 * malformed one shows "not found" without asking the server.
 */
export const isApplicationId = Schema.is(ApplicationId);

/** A malformed id fails the params schema: 400 (ADR-0022), before any handler runs. */
const IdParams = { id: ApplicationId };

/** A Fork's path: its Application's id and the kind of Document it is. */
const ForkParams = { id: ApplicationId, kind: DocumentKind };

/** A Suggestion's id: a UUID. A malformed one is a 400, in a path or in Accept all's `ids`. */
const SuggestionId = Schema.String.check(Schema.isUUID());

/** A Suggestion's path: its Fork's, and its own id. */
const SuggestionParams = { ...ForkParams, suggestionId: SuggestionId };

/**
 * Accepts one Suggestion (ADR-0124), against `revision`, the Fork's revision the editor last
 * saved: at any other, `DraftChanged`.
 */
export const AcceptSuggestion = Schema.Struct({ revision: PutDocument.fields.revision });

export type AcceptSuggestion = typeof AcceptSuggestion.Type;

/**
 * The most ids Accept all takes: the most Suggestions a Fork of any kind can have pending, so the
 * two can't drift.
 */
export const MAX_ACCEPT_ALL_IDS = Math.max(...Object.values(MAX_PENDING_SUGGESTIONS));

/**
 * Accept all (ADR-0124), against `revision` as `AcceptSuggestion` is: takes, of the Fork's pending
 * Suggestions named in `ids` (the ones the panel showed), those `planAcceptAll` takes; new claims
 * only with `includeNewClaims`. Ids that aren't the Fork's pending Suggestions are ignored, and so
 * are duplicates; empty accepts nothing.
 */
export const AcceptAllSuggestions = Schema.Struct({
  revision: PutDocument.fields.revision,
  ids: Schema.Array(SuggestionId).check(Schema.isMaxLength(MAX_ACCEPT_ALL_IDS)),
  includeNewClaims: Schema.Boolean,
});

export type AcceptAllSuggestions = typeof AcceptAllSuggestions.Type;

/**
 * What Accept all did: the Fork as it left it (unchanged, at the same revision, when it accepted
 * nothing), and `planAcceptAll`'s ids it accepted and skipped, in Suggestion order.
 */
export const AcceptedSuggestions = Schema.Struct({
  fork: Fork,
  accepted: Schema.Array(Schema.String),
  skipped: Schema.Array(Schema.String),
});

export type AcceptedSuggestions = typeof AcceptedSuggestions.Type;

/** A duration's bounds, in whole minutes: a five-minute call to an eight-hour onsite. */
export const ROUND_DURATION_MINUTES = { minimum: 5, maximum: 480 } as const;

/** The earliest date a Round can have, and the latest: a date Postgres stores as given. */
const EARLIEST = '1970-01-01';

const LATEST = '9999-12-31';

/**
 * When a scheduled Round starts: an instant, an ISO 8601 string on the wire. The web app turns the
 * user's local date and time into it, and shows it back in their time zone.
 */
const StartsAt = Schema.DateFromString.check(
  Schema.isBetweenDate({
    minimum: new Date(`${EARLIEST}T00:00:00Z`),
    maximum: new Date(`${LATEST}T23:59:59Z`),
  }),
);

const DurationMinutes = Schema.Int.check(Schema.isBetween(ROUND_DURATION_MINUTES));

/** `2026-11-25`: a real calendar date in Postgres's range, with no time and no time zone. */
const isCalendarDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < EARLIEST) return false;

  const time = Date.parse(`${value}T00:00:00Z`);

  // `Date.parse` rolls 2026-02-30 over to March, so the date must come back unchanged.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
};

/** When a take-home is due: a calendar date (`YYYY-MM-DD`), the same wherever the user is. */
const DueOn = Schema.String.check(
  Schema.makeFilter((value: string) =>
    isCalendarDate(value) ? undefined : 'must be a date (YYYY-MM-DD)',
  ),
);

/**
 * A Round's schedule (GLOSSARY.md): a start, with a duration when the company gave one; a due date
 * (a take-home); or neither, not scheduled yet. Null and absent mean the same: not set.
 */
const scheduleFields = {
  startsAt: Schema.optional(Schema.NullOr(StartsAt)),
  durationMinutes: Schema.optional(Schema.NullOr(DurationMinutes)),
  dueOn: Schema.optional(Schema.NullOr(DueOn)),
};

interface ScheduleFields {
  readonly startsAt?: Date | null | undefined;
  readonly durationMinutes?: number | null | undefined;
  readonly dueOn?: string | null | undefined;
}

/** A start and a due date can't both be set, and a duration needs a start. */
const isConsistentSchedule = Schema.makeFilter((value: ScheduleFields) => {
  const starts = value.startsAt !== undefined && value.startsAt !== null;

  if (starts && value.dueOn !== undefined && value.dueOn !== null) {
    return 'A round has a start time or a due date, not both';
  }

  const hasDuration = value.durationMinutes !== undefined && value.durationMinutes !== null;

  return hasDuration && !starts ? 'A duration needs a start time' : undefined;
});

/** The most Skills one Round can name. The contract alone keeps it, as it does `MAX_TAGS`. */
export const MAX_ROUND_SKILLS = 10;

/**
 * The Skills a Round tests, as a request names them: at most `MAX_ROUND_SKILLS` UUIDs, each a Skill
 * in the user's tree (Skills, subskills, inherited ones). A malformed id or one too many is a 400.
 * A key that's left out, never null: absent is none, and a null is refused as malformed.
 */
const RoundSkillIds = Schema.optionalKey(
  Schema.Array(Schema.String.check(Schema.isUUID())).check(Schema.isMaxLength(MAX_ROUND_SKILLS)),
);

export const CreateRound = Schema.Struct({
  interviewType: InterviewType,
  skillIds: RoundSkillIds,
  ...scheduleFields,
  /** The user's time zone: it puts a take-home's due day among the other Rounds. */
  timeZone: Schema.optional(TimeZone),
}).check(isConsistentSchedule);

export type CreateRound = typeof CreateRound.Type;

/**
 * A Round's Interview type, Skills and schedule, replacing what it had: the type is required, and
 * what else isn't given is cleared, so no `skillIds` names none and no schedule makes it not
 * scheduled yet. Its schedule is checked as `RoundSchedule`'s is.
 */
export const UpdateRound = Schema.Struct({
  interviewType: InterviewType,
  skillIds: RoundSkillIds,
  ...scheduleFields,
}).check(isConsistentSchedule);

export type UpdateRound = typeof UpdateRound.Type;

/** The most Rounds one Application can have. */
export const MAX_ROUNDS = 50;

/** The most Tags one Round can have. */
export const MAX_TAGS = 10;

/** The most characters one Tag can have, once trimmed. */
export const MAX_TAG_LENGTH = 40;

/**
 * A Tag (GLOSSARY.md): free-form detail the Interview type doesn't carry, 1–40 characters once
 * trimmed. Trimmed in both directions, like `Text`.
 */
export const Tag = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.makeFilter((value: string) => {
        const length = value.trim().length;

        if (length === 0) return 'must not be blank';

        return length > MAX_TAG_LENGTH ? `must be at most ${MAX_TAG_LENGTH} characters` : undefined;
      }),
    ),
    new SchemaTransformation.Transformation(SchemaGetter.trim(), SchemaGetter.trim()),
  ),
);

/** Adds a Tag to a Round, or one in the request's path to remove. */
export const RoundTag = Schema.Struct({ tag: Tag });

export type RoundTag = typeof RoundTag.Type;

/** Whether two Tags are the same one: case and surrounding spaces don't count. */
export const sameTag = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A Round's whole schedule, replacing the one it had: what isn't given is cleared, so `{}` makes
 * it not scheduled yet.
 */
export const RoundSchedule = Schema.Struct(scheduleFields).check(isConsistentSchedule);

export type RoundSchedule = typeof RoundSchedule.Type;

/** A Self-rating's bounds: 1, it went badly, to 5, it went well. */
export const SELF_RATING = { minimum: 1, maximum: 5 } as const;

/** The longest note a Self-rating can have, in characters. */
export const MAX_RATING_NOTE = 2000;

const SelfRating = Schema.Int.check(Schema.isBetween(SELF_RATING));

const RatingNote = Schema.String.check(Schema.isMaxLength(MAX_RATING_NOTE));

/**
 * A Round's whole Self-rating (GLOSSARY.md), replacing the one it had: a score from 1 to 5 and a
 * note on what went wrong, each optional. What isn't given is cleared, so `{}` clears both, and a
 * blank note is no note.
 */
export const RoundRating = Schema.Struct({
  selfRating: Schema.optional(Schema.NullOr(SelfRating)),
  ratingNote: Schema.optional(Schema.NullOr(RatingNote)),
});

export type RoundRating = typeof RoundRating.Type;

/**
 * A Round's Outcome (GLOSSARY.md): whether the user advanced past it. `unknown` is never told.
 * The Postgres enum is made from it (apps/api/src/modules/applications/schema.ts), like
 * `INTERVIEW_TYPES`.
 */
export const OUTCOMES = ['pending', 'passed', 'failed', 'unknown'] as const;

export const Outcome = Schema.Literals(OUTCOMES);

export type Outcome = typeof Outcome.Type;

/** Sets a Round's Outcome, by the user: an inferred one never replaces it (ADR-0059). */
export const RoundOutcome = Schema.Struct({ outcome: Outcome });

export type RoundOutcome = typeof RoundOutcome.Type;

/** A field in a response. A server from before the field leaves it out: null. */
const ResponseField = <S extends Schema.Top>(schema: S) =>
  Schema.NullOr(schema).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));

/** The longest Prep notes a Round can have, in characters. */
export const MAX_PREP_NOTES = 10000;

/** The most prep tasks one Round can have. */
export const MAX_PREP_TASKS = 50;

/** The most characters a prep task's title can have, once trimmed. */
export const MAX_PREP_TASK_TITLE = 200;

/**
 * A prep task (GLOSSARY.md, Prep): one thing to do before a Round, optionally naming a Skill of the
 * user's, done once it has a `completedAt`.
 */
export const PrepTask = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  /** The Skill it practices, if any: a Skill's id, archived or not (ADR-0044). */
  skillId: Schema.NullOr(Schema.String),
  /** When it was done; null while it isn't. */
  completedAt: Schema.NullOr(Schema.DateFromString),
});

export type PrepTask = typeof PrepTask.Type;

/** A Round's fields the Agenda carries too: every one but its Prep notes. */
const roundFields = {
  id: Schema.String,
  applicationId: Schema.String,
  interviewType: InterviewType,
  /**
   * Its Tags, in the order they were added, none the same as another. A server from before Tags
   * leaves them out, which reads as none.
   */
  tags: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** When it starts, if it's scheduled. */
  startsAt: ResponseField(Schema.DateFromString),
  /** How long it lasts, in minutes: only with a start, and only when the company said. */
  durationMinutes: ResponseField(Schema.Int),
  /** When it's due (a take-home), as `YYYY-MM-DD`. Never set with a start. */
  dueOn: ResponseField(Schema.String),
  /** The user's Self-rating of it, 1 (went badly) to 5 (went well), if they gave one. */
  selfRating: ResponseField(Schema.Int),
  /** Their note on what went wrong, if they wrote one. */
  ratingNote: ResponseField(Schema.String),
  /** Whether the user advanced past it. A server from before Outcomes leaves it out: pending. */
  outcome: Outcome.pipe(Schema.withDecodingDefaultKey(Effect.succeed('pending' as const))),
  /**
   * Whether the user set the Outcome (true) or it's still the one the Round started with or was
   * inferred (false). A server from before Outcomes leaves it out: false.
   */
  outcomeSetByUser: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** Its prep tasks, in the order they were added. A server from before Prep leaves them out: none. */
  prepTasks: Schema.Array(PrepTask).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  createdAt: Schema.DateFromString,
  updatedAt: Schema.DateFromString,
};

/** A Round as the API returns it: one interview within an Application. */
export const Round = Schema.Struct({
  ...roundFields,
  /**
   * The Skills it tests, as sent, in that order: ids of Skills, subskills or inherited ones,
   * available or not (ADR-0138). A later match can make two of them one Skill, so whoever reads
   * them shows a node once. A server from before the field leaves it out, which reads as none.
   */
  skillIds: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** The notes the user wrote before it (Prep), if any. */
  prepNotes: ResponseField(Schema.String),
});

export type Round = typeof Round.Type;

/**
 * How far a Round's Prep has got: how many of its prep tasks are done, of how many. Null when it
 * has none, so there's nothing to show.
 */
export const prepProgress = ({ prepTasks }: Pick<Round, 'prepTasks'>) =>
  prepTasks.length === 0
    ? null
    : {
        done: prepTasks.filter((task) => task.completedAt !== null).length,
        total: prepTasks.length,
      };

/**
 * A Round's Prep notes, replacing the ones it had. Blank (or null) clears them; at most
 * `MAX_PREP_NOTES` characters as sent.
 */
export const RoundPrepNotes = Schema.Struct({
  notes: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MAX_PREP_NOTES))),
});

export type RoundPrepNotes = typeof RoundPrepNotes.Type;

/** A prep task's title: 1–200 characters once trimmed, trimmed in both directions like `Text`. */
const PrepTaskTitle = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.makeFilter((value: string) => {
        const length = value.trim().length;

        if (length === 0) return 'must not be blank';

        return length > MAX_PREP_TASK_TITLE
          ? `must be at most ${MAX_PREP_TASK_TITLE} characters`
          : undefined;
      }),
    ),
    new SchemaTransformation.Transformation(SchemaGetter.trim(), SchemaGetter.trim()),
  ),
);

/** A Skill's id in a prep task: a UUID, or null for none. A malformed one is a 400. */
const PrepTaskSkillId = Schema.NullOr(Schema.String.check(Schema.isUUID()));

/** Adds a prep task to a Round: last, not done. */
export const CreatePrepTask = Schema.Struct({
  title: PrepTaskTitle,
  skillId: Schema.optional(PrepTaskSkillId),
});

export type CreatePrepTask = typeof CreatePrepTask.Type;

/**
 * Changes a prep task: its title, its Skill (`null` clears it), or whether it's done. Marking a
 * done task done keeps the date it was first done.
 */
export const UpdatePrepTask = Schema.Struct({
  title: Schema.optional(PrepTaskTitle),
  skillId: Schema.optional(PrepTaskSkillId),
  done: Schema.optional(Schema.Boolean),
}).check(
  Schema.makeFilter((value) =>
    value.title === undefined && value.skillId === undefined && value.done === undefined
      ? 'At least one field is required'
      : undefined,
  ),
);

export type UpdatePrepTask = typeof UpdatePrepTask.Type;

/**
 * Whether a Round's Outcome was inferred (GLOSSARY.md): one the user didn't set that isn't the
 * pending every Round starts with. Only inference writes such a value (ADR-0061).
 */
export const isInferredOutcome = (round: Pick<Round, 'outcome' | 'outcomeSetByUser'>) =>
  !round.outcomeSetByUser && round.outcome !== 'pending';

// Round order (GLOSSARY.md): the order an Application's Rounds are listed in, in the user's time
// zone. Outcome inference in the API (ADR-0061) and the web's list both take it from here, so the
// order, and the time-zone arithmetic behind it, is defined once. The API's list keeps its own SQL
// order, by UTC days (ADR-0054).

/** What Round order reads of a Round: its start, or its due date, or neither. */
export type OrderedRound = Pick<Round, 'startsAt' | 'dueOn'>;

/** The calendar date and time an instant reads as in `timeZone`, as numbers. */
function zonedParts(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);

  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);

  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  };
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds. */
function offsetAt(instant: number, timeZone: string) {
  const { year, month, day, hour, minute, second } = zonedParts(instant, timeZone);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);

  return wallClock - (instant - (instant % 1000));
}

/** `2026-12-01` → the instant that day starts in `timeZone`. */
function startOfDay(date: string, timeZone: string) {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const midnightUtc = Date.UTC(year, month - 1, day);
  const guess = midnightUtc - offsetAt(midnightUtc, timeZone);

  // Again at the guess, in case an offset change falls between the two instants.
  return midnightUtc - offsetAt(guess, timeZone);
}

/** The calendar day an instant falls on in `timeZone`, `YYYY-MM-DD`. */
export function dayOf(instant: Date, timeZone: string) {
  const { year, month, day } = zonedParts(instant.getTime(), timeZone);

  return [year, month, day].map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0')).join('-');
}

/** When a Round sorts: its start, or the start of its due day in `timeZone`; none if unscheduled. */
const sortTime = ({ startsAt, dueOn }: OrderedRound, timeZone: string) =>
  startsAt?.getTime() ?? (dueOn === null ? null : startOfDay(dueOn, timeZone));

/**
 * The Rounds in Round order, as a sorted copy: dated ones first, a scheduled Round by its start
 * and a take-home by the start of its due day in `timeZone` (an IANA name, like `Asia/Tokyo`),
 * then the unscheduled ones. Rounds that tie keep the order given, so give them in the order they
 * were added.
 */
export function inRoundOrder<R extends OrderedRound>(rounds: readonly R[], timeZone: string): R[] {
  return rounds
    .map((round) => ({ round, time: sortTime(round, timeZone) }))
    .sort((a, b) => {
      if (a.time === null || b.time === null) {
        return (a.time === null ? 1 : 0) - (b.time === null ? 1 : 0);
      }

      return a.time - b.time;
    })
    .map(({ round }) => round);
}

/**
 * The calendar day a Round falls on in `timeZone`, `YYYY-MM-DD`: a take-home's due date as it is,
 * a scheduled Round's start as the user's day. Null for one not scheduled yet.
 */
export const roundDay = ({ startsAt, dueOn }: OrderedRound, timeZone: string): string | null =>
  dueOn ?? (startsAt ? dayOf(startsAt, timeZone) : null);

const MS_PER_MINUTE = 60_000;

/** `2026-12-01` → `2026-12-02`, by the calendar. */
const nextDay = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);

  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};

/**
 * Whether a Round is finished (GLOSSARY.md) at `now`: once its end has passed (its start, without
 * a duration), or a take-home once the day after its due day has begun in `timeZone`. One not
 * scheduled yet never is. Outcome inference (ADR-0133) and the Next step both read it from here.
 */
export function isFinished(
  round: OrderedRound & Pick<Round, 'durationMinutes'>,
  now: Date,
  timeZone: string,
) {
  if (round.startsAt) {
    const end = round.startsAt.getTime() + (round.durationMinutes ?? 0) * MS_PER_MINUTE;

    return end < now.getTime();
  }

  return round.dueOn !== null && dayOf(now, timeZone) >= nextDay(round.dueOn);
}

/**
 * A Round on the Agenda (GLOSSARY.md, ADR-0070): the Round, with its Application's company and job
 * title so it reads on its own. `applicationId` links to the Application. It carries the Round's
 * prep tasks, for Prep progress, but not its Prep notes.
 */
export const AgendaRound = Schema.Struct({
  ...roundFields,
  company: Schema.String,
  jobTitle: Schema.String,
});

export type AgendaRound = typeof AgendaRound.Type;

/**
 * Agenda order, as a sorted copy: Round order in `timeZone` across Applications, where dated Rounds
 * at the same moment go by company. Undated Rounds come last in the order given, so give them in
 * the order they were added.
 */
export function inAgendaOrder<R extends OrderedRound & { readonly company: string }>(
  rounds: readonly R[],
  timeZone: string,
): R[] {
  const byCompany = (a: R, b: R) => a.company.localeCompare(b.company, 'en');
  const dated = rounds.filter((round) => roundDay(round, timeZone) !== null).sort(byCompany);
  const undated = rounds.filter((round) => roundDay(round, timeZone) === null);

  return [...inRoundOrder(dated, timeZone), ...undated];
}

/**
 * Whether a Round is upcoming at `now` (ADR-0070): on today or later in `timeZone`, so it stays
 * until its day ends even after it starts, or not scheduled yet.
 */
export const isUpcoming = (round: OrderedRound, now: Date, timeZone: string) => {
  const day = roundDay(round, timeZone);

  return day === null || day >= dayOf(now, timeZone);
};

/** The Agenda's query: the user's time zone, which says what today is. Without it, UTC. */
export const AgendaQuery = Schema.Struct({ timeZone: Schema.optional(TimeZone) });

export type AgendaQuery = typeof AgendaQuery.Type;

/**
 * A missing Round, one of another application, or one of another user's: always 404, never 403.
 */
export class RoundNotFound extends Schema.TaggedError<
  RoundNotFound,
  { readonly brand: unique symbol }
>()('RoundNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A Round already has `MAX_TAGS` Tags, so a new one can't be added: a 400, like a bad body. */
export class TooManyTags extends Schema.TaggedError<
  TooManyTags,
  { readonly brand: unique symbol }
>()('TooManyTags', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/**
 * A missing prep task, one of another Round, or one of another user's: always 404, never 403.
 */
export class PrepTaskNotFound extends Schema.TaggedError<
  PrepTaskNotFound,
  { readonly brand: unique symbol }
>()('PrepTaskNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A Round already has `MAX_PREP_TASKS` prep tasks, so another can't be added: a 400. */
export class TooManyPrepTasks extends Schema.TaggedError<
  TooManyPrepTasks,
  { readonly brand: unique symbol }
>()('TooManyPrepTasks', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The most Applications one user can have. Deleting one makes room for another. */
export const MAX_APPLICATIONS = 1000;

/** The user already has `MAX_APPLICATIONS` Applications, so another can't be created: a 400. */
export class TooManyApplications extends Schema.TaggedError<
  TooManyApplications,
  { readonly brand: unique symbol }
>()('TooManyApplications', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The Application already has `MAX_ROUNDS` Rounds, so another can't be added: a 400. */
export class TooManyRounds extends Schema.TaggedError<
  TooManyRounds,
  { readonly brand: unique symbol }
>()('TooManyRounds', {}, { httpApiStatus: 400 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A Round's path: its application's id and its own, both UUIDs; a malformed one is a 400. */
const RoundParams = { id: ApplicationId, roundId: Schema.String.check(Schema.isUUID()) };

/** A prep task's path: its Round's, and its own id, a UUID. */
const PrepTaskParams = { ...RoundParams, taskId: Schema.String.check(Schema.isUUID()) };

export class ApplicationsApi extends HttpApiGroup.make('applications')
  .add(
    HttpApiEndpoint.get('list', '/', { success: Schema.Array(Application) }),
    HttpApiEndpoint.get('get', '/:id', {
      params: IdParams,
      success: Application,
      error: ApplicationNotFound,
    }),
    // A Persona that isn't the user's is a 404; an archived one can't be picked (409). A user with
    // `MAX_APPLICATIONS` can't create another; a send that would freeze a Version past
    // `MAX_VERSIONS` creates nothing.
    HttpApiEndpoint.post('create', '/', {
      payload: CreateApplication.check(isFreeOfNul),
      success: Application.pipe(HttpApiSchema.status(201)),
      error: [PersonaNotFound, PersonaArchived, TooManyApplications, TooManyVersions],
    }),
    // A change to rejected fails the latest pending Rounds whose Outcome the user hasn't set. A
    // Persona other than the one it has must be the user's and active; the one it has stays even
    // if it was archived since. One with Forks keeps its Persona (ApplicationHasForks). A send that
    // would freeze a Version past `MAX_VERSIONS` changes nothing (TooManyVersions).
    HttpApiEndpoint.patch('update', '/:id', {
      params: IdParams,
      payload: UpdateApplication.check(isFreeOfNul),
      success: Application,
      error: [
        ApplicationNotFound,
        PersonaNotFound,
        PersonaArchived,
        ApplicationHasForks,
        TooManyVersions,
      ],
    }),
    // Deletes the Application, and then its Forks.
    HttpApiEndpoint.delete('delete', '/:id', {
      params: IdParams,
      success: HttpApiSchema.NoContent,
      error: ApplicationNotFound,
    }),
    // What the Application sends, or sent, of each kind of Document, in `DOCUMENT_KINDS` order.
    HttpApiEndpoint.get('listDocuments', '/:id/documents', {
      params: IdParams,
      success: Schema.Array(ApplicationDocument),
      error: ApplicationNotFound,
    }),
    // Its Job description (GLOSSARY.md): the posting's text the user pasted, or null for none.
    HttpApiEndpoint.get('getJobDescription', '/:id/job-description', {
      params: IdParams,
      success: JobDescription,
      error: ApplicationNotFound,
    }),
    // Replaces it, at any status; empty clears it. Always moves the Application's `updatedAt`, so
    // it goes to the top of the list, as an update does.
    HttpApiEndpoint.put('putJobDescription', '/:id/job-description', {
      params: IdParams,
      payload: PutJobDescription.check(isFreeOfNul),
      success: JobDescription,
      error: ApplicationNotFound,
    }),
    // Forks (GLOSSARY.md, ADR-0092): a saved Application's own copy of its Persona's resume or
    // cover letter. A missing or another user's Application is ApplicationNotFound on each.
    // Tailors one: freezes the Persona's draft as a Version, as sending does, and copies it. One
    // the Application has already is answered as it is, and nothing is frozen. One that would
    // freeze a Version past `MAX_VERSIONS` makes no Fork (TooManyVersions).
    HttpApiEndpoint.post('tailorFork', '/:id/documents/:kind/fork', {
      params: ForkParams,
      success: Fork.pipe(HttpApiSchema.status(201)),
      error: [
        ApplicationNotFound,
        ApplicationSent,
        ApplicationHasNoPersona,
        DocumentEmpty,
        TooManyVersions,
      ],
    }),
    HttpApiEndpoint.get('getFork', '/:id/documents/:kind/fork', {
      params: ForkParams,
      success: Fork,
      error: [ApplicationNotFound, ForkNotFound],
    }),
    // Saves the Fork as the next revision, if it's still at the one sent, as a Document's draft.
    // A Fork marked sent is ForkSent, even on an Application that reads as saved.
    HttpApiEndpoint.put('putFork', '/:id/documents/:kind/fork', {
      params: ForkParams,
      payload: PutDocument.check(isFreeOfNul),
      success: Fork,
      error: [ApplicationNotFound, ApplicationSent, ForkNotFound, ForkSent, DraftChanged],
    }),
    // Discards the Fork; the Version it came from stays. A Fork marked sent is ForkSent.
    HttpApiEndpoint.delete('discardFork', '/:id/documents/:kind/fork', {
      params: ForkParams,
      success: HttpApiSchema.NoContent,
      error: [ApplicationNotFound, ApplicationSent, ForkNotFound, ForkSent],
    }),
    // Suggestions (GLOSSARY.md, ADR-0124): edits proposed to the Fork, decided here. A Suggestion
    // that isn't this Fork's pending one (another Fork's, another user's, decided) is
    // SuggestionNotFound. The Fork's pending Suggestions, in Suggestion order; none on a sent one.
    HttpApiEndpoint.get('listSuggestions', '/:id/documents/:kind/fork/suggestions', {
      params: ForkParams,
      success: Schema.Array(Suggestion),
      error: [ApplicationNotFound, ForkNotFound],
    }),
    // Accepts one: replaces its passage in the Fork's text as the next revision, in one
    // transaction, if the Fork is still at the revision sent. Answers the Fork.
    HttpApiEndpoint.post(
      'acceptSuggestion',
      '/:id/documents/:kind/fork/suggestions/:suggestionId/accept',
      {
        params: SuggestionParams,
        payload: AcceptSuggestion.check(isFreeOfNul),
        success: Fork,
        error: [
          ApplicationNotFound,
          ApplicationSent,
          ForkNotFound,
          ForkSent,
          SuggestionNotFound,
          DraftChanged,
          SuggestionNoLongerFits,
          ForkTooLong,
        ],
      },
    ),
    // Accept all: what `planAcceptAll` takes of the pending Suggestions named, as one revision.
    HttpApiEndpoint.post(
      'acceptAllSuggestions',
      '/:id/documents/:kind/fork/suggestions/accept-all',
      {
        params: ForkParams,
        payload: AcceptAllSuggestions.check(isFreeOfNul),
        success: AcceptedSuggestions,
        error: [ApplicationNotFound, ApplicationSent, ForkNotFound, ForkSent, DraftChanged],
      },
    ),
    // Dismisses one, whether or not it still fits; the Fork doesn't change.
    HttpApiEndpoint.delete(
      'dismissSuggestion',
      '/:id/documents/:kind/fork/suggestions/:suggestionId',
      {
        params: SuggestionParams,
        success: HttpApiSchema.NoContent,
        error: [ApplicationNotFound, ApplicationSent, ForkNotFound, ForkSent, SuggestionNotFound],
      },
    ),
    // An application's Rounds: dated ones first, in date order, then the rest in the order they
    // were added.
    HttpApiEndpoint.get('listRounds', '/:id/rounds', {
      params: IdParams,
      success: Schema.Array(Round),
      error: ApplicationNotFound,
    }),
    // Adding the first Round of an applied application moves it to interviewing, and passes the
    // pending Rounds before it whose Outcome the user hasn't set. An Application with `MAX_ROUNDS`
    // can't have another (TooManyRounds). A Skill that isn't the user's is a 404, and one that
    // isn't available (ADR-0138) a 409 SkillArchived; a whole Skill sent with some of its
    // subskills drops the subskills.
    HttpApiEndpoint.post('createRound', '/:id/rounds', {
      params: IdParams,
      payload: CreateRound.check(isFreeOfNul),
      success: Round.pipe(HttpApiSchema.status(201)),
      error: [ApplicationNotFound, TooManyRounds, SkillNotFound, SkillArchived],
    }),
    // Replaces a Round's Interview type, Skills and schedule, as a whole: its Outcome,
    // Self-rating, Tags and Prep stay. Skills are checked as on create, except that one the Round
    // names already may stay, whatever it has become.
    HttpApiEndpoint.put('updateRound', '/:id/rounds/:roundId', {
      params: RoundParams,
      payload: UpdateRound.check(isFreeOfNul),
      success: Round,
      error: [RoundNotFound, SkillNotFound, SkillArchived],
    }),
    // Sets, changes or clears a Round's schedule, as a whole. Kept for tabs opened before
    // `updateRound`: roadmap step 12 removes it.
    HttpApiEndpoint.put('scheduleRound', '/:id/rounds/:roundId/schedule', {
      params: RoundParams,
      payload: RoundSchedule.check(isFreeOfNul),
      success: Round,
      error: RoundNotFound,
    }),
    // Sets, changes or clears a Round's Self-rating and its note, as a whole.
    HttpApiEndpoint.put('rateRound', '/:id/rounds/:roundId/rating', {
      params: RoundParams,
      payload: RoundRating.check(isFreeOfNul),
      success: Round,
      error: RoundNotFound,
    }),
    // Sets a Round's Outcome, and records that the user set it.
    HttpApiEndpoint.put('setRoundOutcome', '/:id/rounds/:roundId/outcome', {
      params: RoundParams,
      payload: RoundOutcome.check(isFreeOfNul),
      success: Round,
      error: RoundNotFound,
    }),
    HttpApiEndpoint.delete('deleteRound', '/:id/rounds/:roundId', {
      params: RoundParams,
      success: HttpApiSchema.NoContent,
      error: RoundNotFound,
    }),
    // Adds a Tag to a Round. One the Round already has (ignoring case and surrounding spaces) is
    // left as it is. Answers the Round with its Tags.
    HttpApiEndpoint.post('addTag', '/:id/rounds/:roundId/tags', {
      params: RoundParams,
      payload: RoundTag.check(isFreeOfNul),
      success: Round,
      error: [RoundNotFound, TooManyTags],
    }),
    // Removes a Tag from a Round, matched ignoring case. One it doesn't have is already gone.
    // The Tag is in the query string: it's free-form, and a `/` in a path segment can't be.
    HttpApiEndpoint.delete('removeTag', '/:id/rounds/:roundId/tags', {
      params: RoundParams,
      query: RoundTag,
      success: Round,
      error: RoundNotFound,
    }),
    // Prep (GLOSSARY.md). Each answers the Round, with its notes and its prep tasks. A missing
    // Round, or one of a missing or another user's Application, is RoundNotFound, as on every
    // Round endpoint; another user's task, or a task of another Round, is PrepTaskNotFound.
    // Sets or clears a Round's Prep notes: blank clears them.
    HttpApiEndpoint.put('setPrepNotes', '/:id/rounds/:roundId/prep-notes', {
      params: RoundParams,
      payload: RoundPrepNotes.check(isFreeOfNul),
      success: Round,
      error: RoundNotFound,
    }),
    // Adds a prep task, last and not done. A Skill that isn't the user's is a 404, and one that
    // isn't available (ADR-0138) a 409 SkillArchived.
    HttpApiEndpoint.post('addPrepTask', '/:id/rounds/:roundId/prep-tasks', {
      params: RoundParams,
      payload: CreatePrepTask.check(isFreeOfNul),
      success: Round.pipe(HttpApiSchema.status(201)),
      error: [RoundNotFound, TooManyPrepTasks, SkillNotFound, SkillArchived],
    }),
    // Renames a prep task, changes or clears its Skill, or marks it done or not done. A new Skill
    // must be available; the one the task names already may stay, whatever it has become.
    HttpApiEndpoint.patch('updatePrepTask', '/:id/rounds/:roundId/prep-tasks/:taskId', {
      params: PrepTaskParams,
      payload: UpdatePrepTask.check(isFreeOfNul),
      success: Round,
      error: [RoundNotFound, PrepTaskNotFound, SkillNotFound, SkillArchived],
    }),
    HttpApiEndpoint.delete('deletePrepTask', '/:id/rounds/:roundId/prep-tasks/:taskId', {
      params: PrepTaskParams,
      success: Round,
      error: [RoundNotFound, PrepTaskNotFound],
    }),
  )
  .middleware(Authorization)
  .prefix('/api/applications') {}

/**
 * The Agenda (ADR-0070): the user's upcoming Rounds across their open Applications, cut off by the
 * day in `timeZone`. Its path doesn't name the applications module, so it can move to its own.
 */
export class AgendaApi extends HttpApiGroup.make('agenda')
  .add(
    HttpApiEndpoint.get('list', '/', {
      query: AgendaQuery,
      success: Schema.Array(AgendaRound),
    }),
  )
  .middleware(Authorization)
  .prefix('/api/agenda') {}
