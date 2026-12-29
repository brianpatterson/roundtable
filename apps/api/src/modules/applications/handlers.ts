import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, max, sql } from 'drizzle-orm';
import { Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import {
  ApplicationNotFound,
  CurrentUser,
  MAX_APPLICATIONS,
  MAX_PREP_TASKS,
  MAX_ROUNDS,
  MAX_TAGS,
  PrepTaskNotFound,
  RoundtableApi,
  TooManyApplications,
  TooManyPrepTasks,
  TooManyRounds,
  TooManyTags,
  sameTag,
  type RoundRating,
  type RoundSchedule,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import {
  Documents,
  Personas,
  Skills,
  Suggestions,
  checkNamedSkills,
  type ResolvedSkill,
} from '../personas/index.js';
import { forkToChange, forkToRead, forkToTailor } from './fork-access.js';
import { readJobDescription, saveJobDescription } from './job-description.js';
import { ownedBy } from './owned-by.js';
import { roundAdded, statusChanged, type Transaction } from './round-lifecycle.js';
import { changeRound, deleteRound, withPrepTasks, type RoundPath } from './rounds.js';
import { applications, prepTasks, rounds } from './schema.js';
import {
  documentsOf,
  prepareUpdate,
  recordOnUpdate,
  sendOnCreate,
  type Change,
  type Sender,
} from './sending.js';

/**
 * An Application's own columns, as the contract's `Application` has them: every query that answers
 * one selects these, so its Job description (./job-description.ts) never rides along in the list.
 */
const applicationColumns = {
  id: applications.id,
  company: applications.company,
  jobTitle: applications.jobTitle,
  jobUrl: applications.jobUrl,
  status: applications.status,
  appliedAt: applications.appliedAt,
  personaId: applications.personaId,
  sentResumeId: applications.sentResumeId,
  sentCoverLetterId: applications.sentCoverLetterId,
  createdAt: applications.createdAt,
  updatedAt: applications.updatedAt,
};

/** A whole schedule as columns: what the request leaves out is cleared. */
const scheduleOf = (schedule: RoundSchedule) => ({
  startsAt: schedule.startsAt ?? null,
  durationMinutes: schedule.durationMinutes ?? null,
  dueOn: schedule.dueOn ?? null,
});

/** A whole Self-rating as columns: what the request leaves out is cleared, and so is a blank note. */
const ratingOf = (rating: RoundRating) => ({
  selfRating: rating.selfRating ?? null,
  ratingNote: rating.ratingNote?.trim() ? rating.ratingNote : null,
});

/**
 * A Round's date for the list: its start, or the start of its due date's day (UTC: the server
 * doesn't know the user's time zone). Undated Rounds come last. This is Round order in UTC
 * (ADR-0054); inference and the web order in the user's zone with the contract's `inRoundOrder`.
 */
const roundDate = sql`coalesce(${rounds.startsAt}, ${rounds.dueOn}::timestamp at time zone 'UTC') asc nulls last`;

/**
 * Every query filters on the signed-in user (CurrentUser, from the Authorization middleware).
 * Another user's row and a missing row are the same 404, so the API never confirms an id exists.
 * Database failures are defects: a 500, reported to Sentry with the redaction in
 * platform/observability/redact.ts.
 */
export const ApplicationsLive = HttpApiBuilder.group(
  RoundtableApi,
  'applications',
  Effect.fn(function* (handlers) {
    const db = yield* Database;
    const skills = yield* Skills;
    const personas = yield* Personas;
    const documents = yield* Documents;
    const suggestions = yield* Suggestions;

    /**
     * Fails with `TooManyApplications` if the user has `MAX_APPLICATIONS` already, read through
     * `reader`. Decisive only inside a transaction holding the user's Applications lock
     * (`lockApplications`).
     */
    const checkRoomForApplication = (reader: Database['Service'] | Transaction, userId: string) =>
      Effect.gen(function* () {
        const [existing] = yield* reader
          .select({ count: count() })
          .from(applications)
          .where(eq(applications.userId, userId))
          .pipe(Effect.orDie);

        if ((existing?.count ?? 0) >= MAX_APPLICATIONS) return yield* new TooManyApplications();
      });

    /** Takes the user's Applications lock until `tx` ends: creates wait for each other on it. */
    const lockApplications = (tx: Transaction, userId: string) =>
      tx
        .execute(sql`select pg_advisory_xact_lock(hashtext('applications'), hashtext(${userId}))`)
        .pipe(Effect.orDie);

    /**
     * What personas' tree holds for the Skill id a request names, none when it names none. Run it
     * before `changeRound`, not inside its transaction: it's personas' read, and no transaction
     * spans two modules (ADR-0044). Inside, `skillToStore` compares it with what the task holds.
     * A Skill archived in between is then saved, which a task may name anyway (ADR-0138).
     */
    const resolveSkill = (skillId: string | null | undefined) =>
      Effect.gen(function* () {
        if (skillId === undefined || skillId === null) return new Map<string, ResolvedSkill>();

        const user = yield* CurrentUser;

        return yield* skills.resolve(user.id, [skillId]);
      });

    /**
     * The Skill id to store for a task, given what `resolveSkill` found and the id the task names
     * now (null for a new one), read inside the transaction holding its Round: `SkillNotFound` for
     * one that isn't the user's, `SkillArchived` for one newly named that isn't available.
     */
    const skillToStore = (
      found: ReadonlyMap<string, ResolvedSkill>,
      skillId: string | null,
      already: string | null,
    ) =>
      skillId === null
        ? Effect.succeed(null)
        : checkNamedSkills(found, [skillId], already === null ? [] : [already]).pipe(
            Effect.map((ids) => ids[0] ?? null),
          );

    /**
     * What personas' tree holds for the Skill ids a Round's request names. Run it before the
     * Round's transaction, as `resolveSkill` is.
     */
    const resolveSkills = (skillIds: readonly string[] | undefined) =>
      Effect.gen(function* () {
        if (skillIds === undefined || skillIds.length === 0) {
          return new Map<string, ResolvedSkill>();
        }

        const user = yield* CurrentUser;

        return yield* skills.resolve(user.id, skillIds);
      });

    /**
     * The Skill ids to store for a Round, given what `resolveSkills` found and the ids the Round
     * holds now (none for a new one), read inside the transaction holding it: `checkNamedSkills`
     * passes them all, then a subskill of a whole Skill also sent is dropped (this module's rule).
     * A subskill is under a sent Skill when its `parentId` is that Skill's node id, so it works
     * whichever of a matched Skill's ids was sent. The rest stay as sent, in that order.
     */
    const roundSkillsToStore = (
      found: ReadonlyMap<string, ResolvedSkill>,
      skillIds: readonly string[] | undefined,
      already: readonly string[],
    ) =>
      checkNamedSkills(found, skillIds ?? [], already).pipe(
        Effect.map((kept) => {
          const wholeSkills = new Set(
            kept.flatMap((id) => {
              const resolved = found.get(id);

              return resolved !== undefined && resolved.parentId === null
                ? [resolved.id.toLowerCase()]
                : [];
            }),
          );

          return kept.filter((id) => {
            const parentId = found.get(id)?.parentId;

            return (
              parentId === undefined ||
              parentId === null ||
              !wholeSkills.has(parentId.toLowerCase())
            );
          });
        }),
      );

    /**
     * The Persona a request picks for an Application: the signed-in user's (archived or not), or
     * `PersonaNotFound`; none when it picks none. Run it before the write's transaction, not
     * inside it: it's personas' read, and no transaction spans two modules (ADR-0044). Personas
     * are never deleted, so one can't go missing in between.
     */
    const findPersona = (personaId: string | null | undefined) =>
      Effect.gen(function* () {
        if (personaId === undefined || personaId === null) return undefined;

        const user = yield* CurrentUser;

        return yield* personas.findOwned(user.id, personaId);
      });

    /** Sending (./sending.ts) as the signed-in user. */
    const sender = Effect.gen(function* () {
      const user = yield* CurrentUser;

      return { db, documents, userId: user.id } satisfies Sender;
    });

    /**
     * The signed-in user's Application `id`'s Fork (GLOSSARY.md), resolved by Fork access
     * (./fork-access.ts) for what the route means to do, before personas is asked anything.
     */
    const forkOf = <A, E>(
      access: (db: Database['Service'], userId: string, id: string) => Effect.Effect<A, E>,
      id: string,
    ) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;

        return yield* access(db, user.id, id);
      });

    /**
     * The task `taskId` of the Round `roundId`, with the Skill it names, or `PrepTaskNotFound`.
     */
    const findTask = (tx: Transaction, roundId: string, taskId: string) =>
      Effect.gen(function* () {
        const [task] = yield* tx
          .select({ id: prepTasks.id, skillId: prepTasks.skillId })
          .from(prepTasks)
          .where(and(eq(prepTasks.id, taskId), eq(prepTasks.roundId, roundId)))
          .pipe(Effect.orDie);

        if (!task) return yield* new PrepTaskNotFound();

        return task;
      });

    /** Sets the Round `path`'s columns to `columns`, and answers it. */
    const setRound = (path: RoundPath, columns: Partial<typeof rounds.$inferInsert>) =>
      changeRound(db, path, (tx, round) =>
        tx.update(rounds).set(columns).where(eq(rounds.id, round.id)).pipe(Effect.orDie),
      );

    /**
     * Sets a Round's Tags to what `change` makes of them. The Round's row is held while it reads
     * them, so two changes at once can't both pass the limit or both miss each other. Tags
     * `change` leaves as many as they were (adding one it has, removing one it hasn't) aren't
     * written. Answers the Round.
     */
    const changeTags = (path: RoundPath, change: (tags: readonly string[]) => readonly string[]) =>
      changeRound(db, path, (tx, round) => {
        const tags = change(round.tags);

        return tags.length === round.tags.length
          ? Effect.void
          : tx
              .update(rounds)
              .set({ tags: [...tags] })
              .where(eq(rounds.id, round.id))
              .pipe(Effect.orDie);
      });

    return handlers.handleAll({
      list: () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* db
            .select(applicationColumns)
            .from(applications)
            .where(eq(applications.userId, user.id))
            .orderBy(desc(applications.updatedAt));
        }).pipe(Effect.orDie),

      get: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          const [row] = yield* db
            .select(applicationColumns)
            .from(applications)
            .where(ownedBy(user.id, params.id))
            .pipe(Effect.orDie);

          if (!row) return yield* new ApplicationNotFound();

          return row;
        }),

      create: ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          const persona = yield* findPersona(payload.personaId);

          // A user has at most `MAX_APPLICATIONS`. Checked first, so one refused freezes nothing
          // below; a create at once can still pass it, and the check under the lock decides. A
          // create refused there may have frozen a Version for its send, which stays (one at most,
          // and it counts toward MAX_VERSIONS), as an update's send can (sending.ts).
          yield* checkRoomForApplication(db, user.id);

          // Its id is chosen here, so it can be sent before it's inserted.
          const id = randomUUID();
          const sent = yield* sendOnCreate(yield* sender, id, payload.status, persona);

          // Counted and inserted under the user's lock, so two at once can't both pass the limit.
          const row = yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* lockApplications(tx, user.id);
                yield* checkRoomForApplication(tx, user.id);

                const [inserted] = yield* tx
                  .insert(applications)
                  .values({ ...payload, id, userId: user.id, ...sent })
                  .returning(applicationColumns)
                  .pipe(Effect.orDie);

                return inserted;
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));

          // Stryker disable next-line StringLiteral: an insert with returning always returns its row, so the message is never used
          if (!row) return yield* Effect.die(new Error('insert returned no row'));

          return row;
        }),

      update: ({ params, payload: { timeZone, appliedAt, ...changes } }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const persona = yield* findPersona(changes.personaId);

          const change = {
            status: changes.status,
            personaId: changes.personaId,
            picked: persona,
            appliedAt,
          } satisfies Change;

          // Personas writes first (ADR-0092).
          const frozen = yield* prepareUpdate(yield* sender, params.id, change);

          // One transaction holding the application's row, so the status it changes from is the
          // one it had, the Persona it keeps is the one it has, the Versions it's sent with are
          // recorded only by the send that moves it out of `saved`, and the Rounds a rejection
          // fails fail with it.
          const row = yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                const [before] = yield* tx
                  .select({ status: applications.status, personaId: applications.personaId })
                  .from(applications)
                  .where(ownedBy(user.id, params.id))
                  .for('update')
                  .pipe(Effect.orDie);

                if (!before) return undefined;

                // Applications records second.
                const recorded = yield* recordOnUpdate(before, change, frozen);

                const [updated] = yield* tx
                  .update(applications)
                  .set({ ...changes, ...recorded })
                  .where(ownedBy(user.id, params.id))
                  .returning(applicationColumns)
                  .pipe(Effect.orDie);

                if (updated) yield* statusChanged(tx, before, updated, timeZone).pipe(Effect.orDie);

                return updated;
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));

          if (!row) return yield* new ApplicationNotFound();

          return row;
        }),

      delete: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          const [row] = yield* db
            .delete(applications)
            .where(ownedBy(user.id, params.id))
            .returning({ id: applications.id })
            .pipe(Effect.orDie);

          if (!row) return yield* new ApplicationNotFound();

          // The row first, then its Forks (ADR-0044 rule 4): a failure between them leaves Forks
          // nothing reaches, never an Application whose Forks are gone.
          yield* documents.deleteForks(user.id, row.id);
        }),

      listDocuments: ({ params }) => Effect.flatMap(sender, (s) => documentsOf(s, params.id)),

      getJobDescription: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* readJobDescription(db, user.id, params.id);
        }),

      putJobDescription: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* saveJobDescription(db, user.id, params.id, payload.text);
        }),

      tailorFork: ({ params }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToTailor, params.id);

          return yield* documents
            .tailor(fork.userId, fork.personaId, fork.applicationId, params.kind)
            .pipe(
              // The Application's Persona was the user's when it was picked, and Personas are
              // never deleted.
              Effect.catchTag('PersonaNotFound', Effect.die),
              Effect.map(({ fork }) => fork),
            );
        }),

      getFork: ({ params }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToRead, params.id);

          return yield* documents.getFork(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
          );
        }),

      putFork: ({ params, payload }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToChange, params.id);

          return yield* documents.putFork(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
            payload,
          );
        }),

      discardFork: ({ params }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToChange, params.id);

          yield* documents.discardFork(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
          );
        }),

      // Suggestions (ADR-0124): resolved as the Fork's routes are, then decided by personas.
      listSuggestions: ({ params }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToRead, params.id);

          return yield* suggestions.list(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
          );
        }),

      acceptSuggestion: ({ params, payload }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToChange, params.id);

          return yield* suggestions.accept(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
            params.suggestionId,
            payload.revision,
          );
        }),

      acceptAllSuggestions: ({ params, payload }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToChange, params.id);

          return yield* suggestions.acceptAll(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
            payload.revision,
            payload.ids,
            payload.includeNewClaims,
          );
        }),

      dismissSuggestion: ({ params }) =>
        Effect.gen(function* () {
          const fork = yield* forkOf(forkToChange, params.id);

          yield* suggestions.dismiss(
            fork.userId,
            fork.personaId,
            fork.applicationId,
            params.kind,
            params.suggestionId,
          );
        }),

      listRounds: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          const [owned] = yield* db
            .select({ id: applications.id })
            .from(applications)
            .where(ownedBy(user.id, params.id))
            .pipe(Effect.orDie);

          if (!owned) return yield* new ApplicationNotFound();

          const listed = yield* db
            .select()
            .from(rounds)
            .where(eq(rounds.applicationId, owned.id))
            .orderBy(roundDate, asc(rounds.createdAt), asc(rounds.id))
            .pipe(Effect.orDie);

          return yield* withPrepTasks(db, listed);
        }),

      // A missing Application is answered before a bad Skill, and a bad Skill before the limit.
      createRound: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const found = yield* resolveSkills(payload.skillIds);

          // One transaction holding the application's row, so two first Rounds added at once
          // can't both miss each other, two at once can't both pass `MAX_ROUNDS`, and a Round is
          // never added to an application being deleted.
          const row = yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                const [application] = yield* tx
                  .select({ id: applications.id, status: applications.status })
                  .from(applications)
                  .where(ownedBy(user.id, params.id))
                  .for('update')
                  .pipe(Effect.orDie);

                if (!application) return undefined;

                const skillIds = yield* roundSkillsToStore(found, payload.skillIds, []);

                const earlier = yield* tx
                  .select()
                  .from(rounds)
                  .where(eq(rounds.applicationId, application.id))
                  .pipe(Effect.orDie);

                // An Application has at most `MAX_ROUNDS` Rounds.
                if (earlier.length >= MAX_ROUNDS) return yield* new TooManyRounds();

                const [round] = yield* tx
                  .insert(rounds)
                  .values({
                    applicationId: application.id,
                    interviewType: payload.interviewType,
                    skillIds: [...skillIds],
                    ...scheduleOf(payload),
                  })
                  .returning()
                  .pipe(Effect.orDie);

                // Stryker disable next-line StringLiteral: an insert with returning always returns its row, so the message is never used
                if (!round) return yield* Effect.die(new Error('insert returned no row'));

                yield* roundAdded(tx, application, earlier, round, payload.timeZone).pipe(
                  Effect.orDie,
                );

                // Answered as every Round is: a new one has no prep tasks yet.
                const [answer] = yield* withPrepTasks(tx, [round]).pipe(Effect.orDie);

                // Stryker disable next-line StringLiteral: one Round in is one answer out, so the message is never used
                if (!answer) return yield* Effect.die(new Error('the round has no answer'));

                return answer;
              }),
            )
            .pipe(Effect.catchTag('SqlError', Effect.die));

          if (!row) return yield* new ApplicationNotFound();

          return row;
        }),

      // The Round's type, Skills and schedule, as a whole; nothing else of it changes. A missing
      // Round is answered before a bad Skill; one the Round names already may stay, whatever it
      // has become, unknown ones included (ADR-0138).
      updateRound: ({ params, payload }) =>
        Effect.flatMap(resolveSkills(payload.skillIds), (found) =>
          changeRound(db, params, (tx, round) =>
            Effect.gen(function* () {
              const skillIds = yield* roundSkillsToStore(found, payload.skillIds, round.skillIds);

              yield* tx
                .update(rounds)
                .set({
                  interviewType: payload.interviewType,
                  skillIds: [...skillIds],
                  ...scheduleOf(payload),
                })
                .where(eq(rounds.id, round.id))
                .pipe(Effect.orDie);
            }),
          ),
        ),

      // Kept for tabs opened before `updateRound`, which replaces it: roadmap step 12 removes it.
      scheduleRound: ({ params, payload }) => setRound(params, scheduleOf(payload)),

      rateRound: ({ params, payload }) => setRound(params, ratingOf(payload)),

      setRoundOutcome: ({ params, payload }) =>
        setRound(params, { outcome: payload.outcome, outcomeSetByUser: true }),

      deleteRound: ({ params }) => deleteRound(db, params),

      addTag: ({ params, payload }) => {
        const hasIt = (tags: readonly string[]) => tags.some((tag) => sameTag(tag, payload.tag));

        // One it has already, ignoring case and spaces, stays as it is; so does a full Round,
        // which comes back without the Tag.
        return changeTags(params, (tags) =>
          hasIt(tags) || tags.length >= MAX_TAGS ? tags : [...tags, payload.tag],
        ).pipe(
          Effect.filterOrFail(
            (round) => hasIt(round.tags),
            () => new TooManyTags(),
          ),
        );
      },

      removeTag: ({ params, query }) =>
        changeTags(params, (tags) => tags.filter((tag) => !sameTag(tag, query.tag))),

      // A blank note is no note.
      setPrepNotes: ({ params, payload }) =>
        setRound(params, { prepNotes: payload.notes?.trim() ? payload.notes : null }),

      // The Round's row is held, so two tasks added at once can't both pass the limit or take one
      // place. A missing Round is answered before a bad Skill, and a bad Skill before the limit.
      addPrepTask: ({ params, payload }) =>
        Effect.flatMap(resolveSkill(payload.skillId), (found) =>
          changeRound(db, params, (tx, { id: roundId }) =>
            Effect.gen(function* () {
              const skillId = yield* skillToStore(found, payload.skillId ?? null, null);

              const [existing] = yield* tx
                .select({ count: count(), last: max(prepTasks.position) })
                .from(prepTasks)
                .where(eq(prepTasks.roundId, roundId))
                .pipe(Effect.orDie);

              // Stryker disable next-line OptionalChaining: an aggregate with no GROUP BY always answers one row
              if ((existing?.count ?? 0) >= MAX_PREP_TASKS) return yield* new TooManyPrepTasks();

              yield* tx
                .insert(prepTasks)
                .values({
                  roundId,
                  title: payload.title,
                  skillId,
                  // Stryker disable next-line OptionalChaining,UnaryOperator: the aggregate always answers one row, and positions only order a Round's tasks, so where they start doesn't show
                  position: (existing?.last ?? -1) + 1,
                })
                .pipe(Effect.orDie);
            }),
          ),
        ),

      // Marking a done task done keeps the date it was first done. A missing Round or task is
      // answered before a bad Skill; the Skill the task names already may stay, available or not.
      updatePrepTask: ({ params, payload }) =>
        Effect.flatMap(resolveSkill(payload.skillId), (found) =>
          changeRound(db, params, (tx, round) =>
            Effect.gen(function* () {
              const task = yield* findTask(tx, round.id, params.taskId);

              const skillId =
                payload.skillId === undefined
                  ? undefined
                  : yield* skillToStore(found, payload.skillId, task.skillId);

              yield* tx
                .update(prepTasks)
                .set({
                  ...(payload.title !== undefined && { title: payload.title }),
                  ...(skillId !== undefined && { skillId }),
                  ...(payload.done !== undefined && {
                    completedAt: payload.done
                      ? sql`coalesce(${prepTasks.completedAt}, now())`
                      : null,
                  }),
                })
                .where(eq(prepTasks.id, task.id))
                .pipe(Effect.orDie);
            }),
          ),
        ),

      deletePrepTask: ({ params }) =>
        changeRound(db, params, (tx, round) =>
          Effect.gen(function* () {
            const task = yield* findTask(tx, round.id, params.taskId);

            yield* tx.delete(prepTasks).where(eq(prepTasks.id, task.id)).pipe(Effect.orDie);
          }),
        ),
    });
  }),
);
