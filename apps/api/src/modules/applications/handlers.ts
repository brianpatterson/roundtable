import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, max, sql } from 'drizzle-orm';
import { Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import {
  ApplicationHasForks,
  ApplicationHasNoPersona,
  ApplicationNotFound,
  ApplicationSent,
  CurrentUser,
  DOCUMENT_KINDS,
  ForkNotFound,
  MAX_PREP_TASKS,
  MAX_TAGS,
  PersonaArchived,
  PrepTaskNotFound,
  RoundtableApi,
  TooManyPrepTasks,
  TooManyTags,
  sameTag,
  type DocumentKind,
  type Persona,
  type RoundRating,
  type RoundSchedule,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { Documents, Personas, Skills } from '../personas/index.js';
import { roundAdded, statusChanged, type Transaction } from './round-lifecycle.js';
import { changeRound, deleteRound, withPrepTasks, type RoundPath } from './rounds.js';
import { applications, prepTasks, rounds } from './schema.js';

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

    const ownedBy = (userId: string, id: string) =>
      and(eq(applications.id, id), eq(applications.userId, userId));

    /**
     * A Skill id a request names: the signed-in user's (archived or not), or `SkillNotFound`.
     * Run it before `changeRound`, not inside its transaction: it's personas' read, and no
     * transaction spans two modules (ADR-0044). Skills are never deleted, so one can't go missing
     * in between.
     */
    const checkSkill = (skillId: string | null | undefined) =>
      Effect.gen(function* () {
        if (skillId === undefined || skillId === null) return;

        const user = yield* CurrentUser;

        yield* skills.findOwned(user.id, skillId);
      });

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

    /**
     * Fails with `PersonaArchived` if the picked `persona` is archived, unless it's the one the
     * Application has already (`current`): that one stays, even if it was archived since. Only a
     * newly picked Persona must be active.
     */
    const checkPicked = (persona: Persona | undefined, current: string | null) =>
      persona === undefined || persona.archivedAt === null || persona.id === current
        ? Effect.void
        : Effect.fail(new PersonaArchived());

    /**
     * What the Application `id` is sent with (GLOSSARY.md, ADR-0092): its Forks, marked sent, and
     * its Persona's Documents frozen for each kind without one, through personas'
     * `Documents.freezeForSend`, or none without a Persona. Run it before the write's transaction,
     * not inside it: no transaction spans two modules (ADR-0044), so personas writes first and
     * applications records second.
     */
    const freezeFor = (id: string, personaId: string | null) =>
      Effect.gen(function* () {
        if (personaId === null) return { sentResumeId: null, sentCoverLetterId: null };

        const user = yield* CurrentUser;
        const frozen = yield* documents.freezeForSend(user.id, personaId, id);

        return { sentResumeId: frozen.resume, sentCoverLetterId: frozen.coverLetter };
      });

    /**
     * For an update that sends the Application `id` (a status other than `saved`): the Versions it's
     * sent with, if it's still saved when read here, frozen from the Persona it will have: `picked`
     * when the request names one (`personaId` isn't undefined), otherwise the one it has. Undefined
     * if it's missing or sent already: nothing is frozen. Answers the Persona it froze for with
     * them, so the update's transaction records them only if the row is still saved, with that
     * Persona, when it reads it; Versions frozen for a send that lost a race stay, unused
     * (ADR-0044 rule 4).
     */
    const freezeOnSend = (
      id: string,
      personaId: string | null | undefined,
      picked: Persona | undefined,
    ) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;

        const [current] = yield* db
          .select({ status: applications.status, personaId: applications.personaId })
          .from(applications)
          .where(ownedBy(user.id, id))
          .pipe(Effect.orDie);

        if (!current || current.status !== 'saved') return undefined;

        // Refused before freezing, so a refused Persona freezes nothing. The transaction checks
        // again against the row it holds.
        yield* checkPicked(picked, current.personaId);

        const frozenFor = personaId === undefined ? current.personaId : (picked?.id ?? null);

        return { personaId: frozenFor, versions: yield* freezeFor(id, frozenFor) };
      });

    /**
     * For an update that moves the Application `id` back to saved: if it reads as sent, personas
     * clears its Forks' `sentAt` first, so the transaction that follows clears its record second
     * (ADR-0092). One that reads as saved unmarks nothing: Forks a failed send marked stay marked,
     * for sending again to record.
     */
    const unmarkOnUnsend = (id: string) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;

        const [current] = yield* db
          .select({ status: applications.status })
          .from(applications)
          .where(ownedBy(user.id, id))
          .pipe(Effect.orDie);

        if (!current || current.status === 'saved') return;

        yield* documents.unmarkSent(user.id, id);
      });

    /**
     * The signed-in user's Application `id`, as Forks need it: its status and Persona, or
     * `ApplicationNotFound`, before personas is asked anything.
     */
    const findApplication = (id: string) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;

        const [application] = yield* db
          .select({ status: applications.status, personaId: applications.personaId })
          .from(applications)
          .where(ownedBy(user.id, id))
          .pipe(Effect.orDie);

        if (!application) return yield* new ApplicationNotFound();

        return { userId: user.id, ...application };
      });

    /**
     * For a change to a Fork (GLOSSARY.md) of the signed-in user's Application `id`: its user and
     * Persona, if it's saved (`ApplicationSent` otherwise). One with no Persona has no Fork.
     */
    const forkToChange = (id: string) =>
      Effect.gen(function* () {
        const application = yield* findApplication(id);

        if (application.status !== 'saved') return yield* new ApplicationSent();

        if (application.personaId === null) return yield* new ForkNotFound();

        return { userId: application.userId, personaId: application.personaId };
      });

    /**
     * Fails with `ApplicationHasForks` if the update changes or clears the Persona of the
     * Application `id` (`personaId` isn't undefined, nor the one it has) and it has Forks. Run
     * before the update's transaction: it's personas' read (ADR-0044). A tailoring racing the
     * change can leave a stray, which personas ignores (ADR-0092).
     */
    const refuseForkedPersonaChange = (id: string, personaId: string | null | undefined) =>
      Effect.gen(function* () {
        if (personaId === undefined) return;

        const user = yield* CurrentUser;

        const [current] = yield* db
          .select({ personaId: applications.personaId })
          .from(applications)
          .where(ownedBy(user.id, id))
          .pipe(Effect.orDie);

        if (!current || current.personaId === null || current.personaId === personaId) return;

        if (yield* documents.hasForks(user.id, current.personaId, id)) {
          return yield* new ApplicationHasForks();
        }
      });

    /** Fails with `PrepTaskNotFound` unless the Round `roundId` has the task `taskId`. */
    const findTask = (tx: Transaction, roundId: string, taskId: string) =>
      Effect.gen(function* () {
        const [task] = yield* tx
          .select({ id: prepTasks.id })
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
            .select()
            .from(applications)
            .where(eq(applications.userId, user.id))
            .orderBy(desc(applications.updatedAt));
        }).pipe(Effect.orDie),

      get: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          const [row] = yield* db
            .select()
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

          // A new Application has no Persona yet, so an archived one is never the one it keeps.
          yield* checkPicked(persona, null);

          // Its id is chosen here, so it can be sent before it's inserted: it has no Forks yet.
          const id = randomUUID();

          const [row] = yield* db
            .insert(applications)
            .values({
              ...payload,
              id,
              userId: user.id,
              // A saved application isn't sent yet. Any other status (none is applied) was sent
              // now: applied_at's default, and its Persona's Documents frozen as it's sent with.
              ...(payload.status === 'saved'
                ? { appliedAt: null }
                : yield* freezeFor(id, persona?.id ?? null)),
            })
            .returning()
            .pipe(Effect.orDie);

          // Stryker disable next-line StringLiteral: an insert with returning always returns its row, so the message is never used
          if (!row) return yield* Effect.die(new Error('insert returned no row'));

          return row;
        }),

      update: ({ params, payload: { timeZone, ...changes } }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const persona = yield* findPersona(changes.personaId);

          // Before anything is frozen, so a refused change freezes nothing.
          yield* refuseForkedPersonaChange(params.id, changes.personaId);

          const sending = changes.status !== undefined && changes.status !== 'saved';

          const sent = sending
            ? yield* freezeOnSend(params.id, changes.personaId, persona)
            : undefined;

          if (changes.status === 'saved') yield* unmarkOnUnsend(params.id);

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

                yield* checkPicked(persona, before.personaId);

                const keeps =
                  changes.personaId === undefined ? before.personaId : changes.personaId;

                // The Versions frozen before the transaction, if this send moves the row out of
                // `saved` and they're the Persona's it keeps: one changed in between (another
                // request picking another) froze the wrong Documents, so it records none.
                const recorded =
                  before.status === 'saved' && sent?.personaId === keeps
                    ? sent.versions
                    : undefined;

                const [updated] = yield* tx
                  .update(applications)
                  .set({
                    ...changes,
                    // Back to saved means not sent: no date, no Versions. Any other status was
                    // sent: one moving out of `saved` gets its applied date now, from Postgres's
                    // clock, and the Versions frozen for it; one already sent keeps both. (One read
                    // as sent before the transaction but saved again in it froze nothing, so it
                    // keeps the none its move back to saved left, and so does one whose Persona
                    // changed after its Versions were frozen.)
                    ...(changes.status === 'saved' && {
                      appliedAt: null,
                      sentResumeId: null,
                      sentCoverLetterId: null,
                    }),
                    ...(sending && {
                      appliedAt: sql`coalesce(${applications.appliedAt}, now())`,
                      ...recorded,
                    }),
                  })
                  .where(ownedBy(user.id, params.id))
                  .returning()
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

      listDocuments: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          const [application] = yield* db
            .select({
              status: applications.status,
              personaId: applications.personaId,
              sentResumeId: applications.sentResumeId,
              sentCoverLetterId: applications.sentCoverLetterId,
            })
            .from(applications)
            .where(ownedBy(user.id, params.id))
            .pipe(Effect.orDie);

          if (!application) return yield* new ApplicationNotFound();

          if (application.status === 'saved') {
            if (application.personaId === null) {
              return DOCUMENT_KINDS.map((kind) => ({ kind, source: 'none' as const }));
            }

            return yield* documents.toSend(user.id, application.personaId, params.id).pipe(
              // The Application's Persona was the user's when it was picked, and Personas are
              // never deleted.
              Effect.catchTag('PersonaNotFound', Effect.die),
            );
          }

          // Sent: what it recorded, resolved by personas, which knows whether each id is a Fork's
          // or a Version's (ADR-0092).
          const recorded = {
            resume: application.sentResumeId,
            'cover-letter': application.sentCoverLetterId,
          } satisfies Record<DocumentKind, string | null>;

          return yield* Effect.forEach(DOCUMENT_KINDS, (kind) =>
            Effect.gen(function* () {
              const id = recorded[kind];
              const sent = id === null ? undefined : yield* documents.findSent(user.id, id);

              return sent ?? { kind, source: 'none' as const };
            }),
          );
        }),

      tailorFork: ({ params }) =>
        Effect.gen(function* () {
          const application = yield* findApplication(params.id);

          if (application.status !== 'saved') return yield* new ApplicationSent();

          if (application.personaId === null) return yield* new ApplicationHasNoPersona();

          return yield* documents
            .tailor(application.userId, application.personaId, params.id, params.kind)
            .pipe(
              // The Application's Persona was the user's when it was picked, and Personas are
              // never deleted.
              Effect.catchTag('PersonaNotFound', Effect.die),
            );
        }),

      getFork: ({ params }) =>
        Effect.gen(function* () {
          const application = yield* findApplication(params.id);

          if (application.personaId === null) return yield* new ForkNotFound();

          return yield* documents.getFork(
            application.userId,
            application.personaId,
            params.id,
            params.kind,
          );
        }),

      putFork: ({ params, payload }) =>
        Effect.gen(function* () {
          const { userId, personaId } = yield* forkToChange(params.id);

          return yield* documents.putFork(userId, personaId, params.id, params.kind, payload);
        }),

      discardFork: ({ params }) =>
        Effect.gen(function* () {
          const { userId, personaId } = yield* forkToChange(params.id);

          yield* documents.discardFork(userId, personaId, params.id, params.kind);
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

      createRound: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          // One transaction holding the application's row, so two first Rounds added at once
          // can't both miss each other, and a Round is never added to an application being
          // deleted.
          const row = yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                const [application] = yield* tx
                  .select({ id: applications.id, status: applications.status })
                  .from(applications)
                  .where(ownedBy(user.id, params.id))
                  .for('update');

                if (!application) return undefined;

                const earlier = yield* tx
                  .select()
                  .from(rounds)
                  .where(eq(rounds.applicationId, application.id));

                const [round] = yield* tx
                  .insert(rounds)
                  .values({
                    applicationId: application.id,
                    interviewType: payload.interviewType,
                    ...scheduleOf(payload),
                  })
                  .returning();

                // Stryker disable next-line StringLiteral: an insert with returning always returns its row, so the message is never used
                if (!round) return yield* Effect.die(new Error('insert returned no row'));

                yield* roundAdded(tx, application, earlier, round, payload.timeZone);

                // Answered as every Round is: a new one has no prep tasks yet.
                const [answer] = yield* withPrepTasks(tx, [round]);

                // Stryker disable next-line StringLiteral: one Round in is one answer out, so the message is never used
                if (!answer) return yield* Effect.die(new Error('the round has no answer'));

                return answer;
              }),
            )
            .pipe(Effect.orDie);

          if (!row) return yield* new ApplicationNotFound();

          return row;
        }),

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
      // place.
      addPrepTask: ({ params, payload }) =>
        Effect.andThen(
          checkSkill(payload.skillId),
          changeRound(db, params, (tx, { id: roundId }) =>
            Effect.gen(function* () {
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
                  skillId: payload.skillId ?? null,
                  // Stryker disable next-line OptionalChaining,UnaryOperator: the aggregate always answers one row, and positions only order a Round's tasks, so where they start doesn't show
                  position: (existing?.last ?? -1) + 1,
                })
                .pipe(Effect.orDie);
            }),
          ),
        ),

      // Marking a done task done keeps the date it was first done.
      updatePrepTask: ({ params, payload }) =>
        Effect.andThen(
          checkSkill(payload.skillId),
          changeRound(db, params, (tx, round) =>
            Effect.gen(function* () {
              const task = yield* findTask(tx, round.id, params.taskId);

              yield* tx
                .update(prepTasks)
                .set({
                  ...(payload.title !== undefined && { title: payload.title }),
                  ...(payload.skillId !== undefined && { skillId: payload.skillId }),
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
