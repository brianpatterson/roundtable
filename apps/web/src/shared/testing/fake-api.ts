// For tests: an in-memory adapter of the contract's RoundtableApi (ADR-0071). The web modules
// call the API through the typed client; in tests, that client's `fetch` reaches this instead of
// a server. Its handlers are the contract's own groups (HttpApiBuilder), so params, payloads and
// answers are decoded and encoded by the contract's schemas, an endpoint without a handler here
// fails to compile, and no test matches paths of its own. Its rules are the contract's too
// (OPEN_APPLICATION_STATUSES, isUpcoming, inAgendaOrder, inRoundOrder, sameTag), never copies.
//
// It stores what it's told and infers nothing: no Outcome inference and no move to interviewing.
// A test that needs one seeds it, or makes the change in an override. Inference is tested on the
// real API (inference.test.ts, rounds.test.ts).
import { Cause, Effect, ErrorReporter, Layer, Option } from 'effect';
import {
  HttpEffect,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';
import { HttpApiBuilder, HttpApiMiddleware } from 'effect/http-api';
import { afterEach, beforeEach, vi } from 'vitest';
import {
  ApplicationHasForks,
  ApplicationHasNoPersona,
  ApplicationNotFound,
  ApplicationSent,
  Authorization,
  ConnectedAppNotFound,
  CurrentUser,
  DOCUMENT_KINDS,
  DocumentEmpty,
  DraftChanged,
  ExerciseNotFound,
  ForkNotFound,
  ForkSent,
  ForkTooLong,
  MAX_DOCUMENT_TEXT,
  MAX_PREP_TASKS,
  MAX_TAGS,
  OPEN_APPLICATION_STATUSES,
  OptionalSession,
  PersonaNotFound,
  PrepTaskNotFound,
  ReportNotFound,
  RoundNotFound,
  RoundtableApi,
  SkillArchived,
  SkillNotFound,
  SuggestionNoLongerFits,
  SuggestionNotFound,
  TooManyPrepTasks,
  TooManyTags,
  Unauthorized,
  VersionNotFound,
  Viewer,
  applySuggestion,
  fitsOnce,
  planAcceptAll,
  inAgendaOrder,
  inRoundOrder,
  isUpcoming,
  sameTag,
  type AcceptAllSuggestions,
  type AcceptSuggestion,
  type AddPersonaSkill,
  type AgendaQuery,
  type Application,
  type ApplicationDocument,
  type ApplicationStatus,
  type Archetype,
  type AuthProvider,
  type ConnectedApp,
  type CreateApplication,
  type CreateExercise,
  type CreatePersona,
  type CreatePrepTask,
  type CreateReport,
  type CreateRound,
  type CreateSkill,
  type CreateVersion,
  type Document,
  type DocumentKind,
  type Exercise,
  type Fork,
  type HidePersonaSkill,
  type ImportDocument,
  type PaperSize,
  type Persona,
  type PersonaSkill,
  type PutDocument,
  type PutJobDescription,
  type Round,
  type RoundOutcome,
  type RoundPrepNotes,
  type RoundRating,
  type RoundSchedule,
  type RoundTag,
  type SetPersonaArchetypes,
  type Skill,
  type SkillExercises,
  type SkillNode,
  type SubskillNode,
  type Suggestion,
  type ThemeChoice,
  type UpdateApplication,
  type UpdateExercise,
  type UpdatePersona,
  type UpdatePreferences,
  type UpdatePrepTask,
  type UpdateRound,
  type UpdateSkill,
  type Version,
} from '@roundtable/contract';

/** When factory-made Applications and Rounds were created, unless a test says otherwise. */
const CREATED = new Date('2026-11-01T00:00:00.000Z');

/** An Application with every field defaulted: a test names only what it cares about. */
export const application = (fields: Partial<Application> = {}): Application => ({
  id: crypto.randomUUID(),
  company: 'Acme',
  jobTitle: 'Engineer',
  jobUrl: null,
  status: 'applied',
  appliedAt: CREATED,
  personaId: null,
  // The fake freezes no Versions: a test that needs them names them.
  sentResumeId: null,
  sentCoverLetterId: null,
  createdAt: CREATED,
  updatedAt: CREATED,
  ...fields,
});

/** A Round with every field defaulted: a test names only what it cares about. */
export const round = (fields: Partial<Round> = {}): Round => ({
  id: crypto.randomUUID(),
  applicationId: crypto.randomUUID(),
  interviewType: 'coding',
  tags: [],
  skillIds: [],
  startsAt: null,
  durationMinutes: null,
  dueOn: null,
  selfRating: null,
  ratingNote: null,
  outcome: 'pending',
  outcomeSetByUser: false,
  prepNotes: null,
  prepTasks: [],
  createdAt: CREATED,
  updatedAt: CREATED,
  ...fields,
});

/** A Skill with every field defaulted: a test names only what it cares about. */
export const skill = (fields: Partial<Skill> = {}): Skill => ({
  id: crypto.randomUUID(),
  name: 'System design',
  parentId: null,
  standsFor: null,
  archivedAt: null,
  createdAt: CREATED,
  ...fields,
});

/**
 * A subskill in the Skill tree, every field defaulted (one of the user's own, available, unmatched):
 * for `seedSkillTree`, a test names only what it cares about.
 */
export const subskillNode = (fields: Partial<SubskillNode> = {}): SubskillNode => ({
  id: crypto.randomUUID(),
  name: 'Caching',
  inherited: false,
  available: true,
  archivedAt: null,
  otherId: null,
  ...fields,
});

/**
 * A top-level Skill in the Skill tree, every field defaulted (one of the user's own, available,
 * unmatched, with no subskills): for `seedSkillTree`, a test names only what it cares about.
 */
export const treeNode = (fields: Partial<SkillNode> = {}): SkillNode => ({
  ...subskillNode({ name: 'System design' }),
  interviewTypes: [],
  subskills: [],
  ...fields,
});

/** An Exercise of the user's own, every field defaulted: a test names only what it cares about. */
export const exercise = (fields: Partial<Exercise> = {}): Exercise => ({
  id: crypto.randomUUID(),
  title: 'Design a news feed',
  link: null,
  note: null,
  skillIds: [],
  inherited: false,
  archivedAt: null,
  ...fields,
});

/** A Persona with every field defaulted: a test names only what it cares about. */
export const persona = (fields: Partial<Persona> = {}): Persona => ({
  id: crypto.randomUUID(),
  name: 'Backend engineer',
  archivedAt: null,
  skillIds: [],
  archetypeIds: [],
  hiddenSkillIds: [],
  allSkills: [],
  createdAt: CREATED,
  ...fields,
});

/**
 * A Suggestion with every field but its passage defaulted: a test names only what it cares about.
 */
export const suggestion = (
  fields: Partial<Suggestion> & Pick<Suggestion, 'passage'>,
): Suggestion => ({
  id: crypto.randomUUID(),
  replacement: '',
  reason: 'The posting asks for it.',
  jobQuote: null,
  newClaim: false,
  replaced: null,
  jobQuoteChecked: true,
  createdAt: CREATED,
  ...fields,
});

/** The signed-in user, as Better Auth's session answers it. */
export interface FakeUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** The account's Theme, not decoded (as Better Auth answers it); null is the default. */
  readonly theme: string | null;
}

// Corporate, not the default: the component tests keep asking for Corporate's Frame and words,
// as the browser tests' shared account does. A test of another Theme seeds it (`seedUserTheme`).
const ADA: FakeUser = {
  id: 'user-1',
  name: 'Ada',
  email: 'ada@example.com',
  theme: 'corporate',
};

type Params = { readonly id: string };

type RoundParams = { readonly id: string; readonly roundId: string };

type PrepTaskParams = RoundParams & { readonly taskId: string };

type PersonaSkillParams = Params & { readonly skillId: string };

type DocumentParams = Params & { readonly kind: DocumentKind };

type SuggestionParams = DocumentParams & { readonly suggestionId: string };

/**
 * What each endpoint received, as the contract decoded it: the payload, or the query, or the
 * params when that's all it has. Better Auth's own routes (outside the contract) record nothing.
 */
export interface Received {
  'system.health': object;
  'identity.authConfig': object;
  'me.setTheme': ThemeChoice;
  'me.getPreferences': object;
  'me.updatePreferences': UpdatePreferences;
  'me.listConnectedApps': object;
  'me.disconnectApp': Params;
  'applications.list': object;
  'applications.get': Params;
  'applications.create': CreateApplication;
  'applications.update': UpdateApplication;
  'applications.delete': Params;
  'applications.listDocuments': Params;
  'applications.getJobDescription': Params;
  'applications.putJobDescription': PutJobDescription;
  'applications.tailorFork': DocumentParams;
  'applications.getFork': DocumentParams;
  'applications.putFork': PutDocument;
  'applications.discardFork': DocumentParams;
  'applications.listSuggestions': DocumentParams;
  'applications.acceptSuggestion': AcceptSuggestion;
  'applications.acceptAllSuggestions': AcceptAllSuggestions;
  'applications.dismissSuggestion': SuggestionParams;
  'applications.listRounds': Params;
  'applications.createRound': CreateRound;
  'applications.updateRound': UpdateRound;
  'applications.scheduleRound': RoundSchedule;
  'applications.rateRound': RoundRating;
  'applications.setRoundOutcome': RoundOutcome;
  'applications.deleteRound': RoundParams;
  'applications.addTag': RoundTag;
  'applications.removeTag': RoundTag;
  'applications.setPrepNotes': RoundPrepNotes;
  'applications.addPrepTask': CreatePrepTask;
  'applications.updatePrepTask': UpdatePrepTask;
  'applications.deletePrepTask': PrepTaskParams;
  'agenda.list': AgendaQuery;
  'skills.list': object;
  'skills.tree': object;
  'skills.create': CreateSkill;
  'skills.update': UpdateSkill;
  'exercises.listForSkill': Params;
  'exercises.create': CreateExercise;
  'exercises.update': UpdateExercise;
  'personas.list': object;
  'personas.create': CreatePersona;
  'personas.update': UpdatePersona;
  'personas.addSkill': AddPersonaSkill;
  'personas.removeSkill': PersonaSkillParams;
  'personas.setArchetypes': SetPersonaArchetypes;
  'personas.hideSkill': HidePersonaSkill;
  'personas.showSkill': PersonaSkillParams;
  'archetypes.list': object;
  'documents.get': DocumentParams;
  'documents.put': PutDocument;
  'documents.importDraft': ImportDocument;
  'documents.createVersion': CreateVersion;
  'documents.listVersions': DocumentParams;
  'versions.get': Params;
  'support.createReport': CreateReport;
  'factoryReports.get': Params;
  'auth.getSession': object;
  'auth.signIn': object;
  'auth.signOut': object;
}

export type Endpoint = keyof Received;

/**
 * Replaces an endpoint's answer until the next test: given the request (a copy, its body unread),
 * a Response to answer with (a 500, say), or nothing to go on to the in-memory answer. It can wait
 * first, to hold a request in flight.
 */
export type Override = (request: Request) => Response | undefined | Promise<Response | undefined>;

/** One request the fake received: which endpoint answered it (none if none did), and its status. */
export interface Call {
  readonly endpoint: Endpoint | undefined;
  readonly status: number;
}

/** A 500 from the fake that no override asked for: its answer broke the contract, or it crashed. */
export class FakeApiViolation extends Error {
  override readonly name = 'FakeApiViolation';
}

/** A 500, the way a server failing for a reason of its own answers. */
export const serverError = () => new Response(null, { status: 500 });

/** Each request's place in `calls`, so a handler can say which endpoint it was. */
const CALL_HEADER = 'x-fake-api-call';

const OPEN = new Set<ApplicationStatus>(OPEN_APPLICATION_STATUSES);

export function createFakeApi() {
  let applications: Application[] = [];
  let rounds: Round[] = [];
  let skills: Skill[] = [];
  /** The Skill tree a test seeded (`seedSkillTree`); unseeded, it's the fake's own Skills'. */
  let seededSkillTree: readonly SkillNode[] | undefined;
  let personas: Persona[] = [];
  /** The Archetypes `GET /api/archetypes` lists: none until a test seeds them. */
  let archetypes: Archetype[] = [];
  /** The user's own Exercises, in the order added. */
  let ownExercises: Exercise[] = [];
  /** The inherited Exercises and credits a test seeded for a Skill id (`seedSkillExercises`). */
  const seededSkillExercises = new Map<string, SkillExercises>();
  let documents: Document[] = [];
  let versions: Version[] = [];
  let forks: Fork[] = [];
  /** Pending Suggestions, each with its Fork's id, in Suggestion order (the order seeded). */
  let suggestions: { forkId: string; suggestion: Suggestion }[] = [];
  let connectedApps: ConnectedApp[] = [];
  /**
   * Each Application's Job description, by its id, and whether Claude saved it: one without an
   * entry has none.
   */
  let jobDescriptions = new Map<string, { text: string; savedByClaude: boolean }>();
  /** Ada's account, kept across sign-out and sign-in: what `user` is while she's signed in. */
  let account: FakeUser = ADA;
  /** The account's stored Paper size: Letter, as the API answers for a user with no row. */
  let paperSize: PaperSize = 'letter';
  let user: FakeUser | null = account;
  let protectedCallsLeft = Number.POSITIVE_INFINITY;
  let sessionNumber = 1;
  let providers: readonly AuthProvider[] = [];
  let reportCount = 0;
  const overrides = new Map<Endpoint, Override>();
  const received: { endpoint: Endpoint; input: Received[Endpoint] }[] = [];

  const calls: {
    endpoint: Endpoint | undefined;
    status: number;
    overridden: boolean;
    /** The request as sent, its body unread, for the endpoint's override. */
    request: Request;
  }[] = [];

  const violations: FakeApiViolation[] = [];
  /** Why the fake failed unexpectedly (an answer the contract can't encode, say), not yet told. */
  const failures: string[] = [];

  const findApplication = (id: string) => applications.find((a) => a.id === id);

  const findRound = ({ id, roundId }: RoundParams) =>
    rounds.find((r) => r.id === roundId && r.applicationId === id);

  const replaceRound = (changed: Round) => {
    rounds = rounds.map((r) => (r.id === changed.id ? changed : r));

    return changed;
  };

  /**
   * Freezes Persona `params.id`'s draft of `params.kind`, like the API: the latest Version if the
   * draft hasn't changed, else the next one, labeled `label`. None for an empty draft.
   */
  const freeze = (params: DocumentParams, label: string | null) => {
    const draft = documents.find((d) => d.personaId === params.id && d.kind === params.kind);

    if (!draft || draft.text === '') return undefined;

    const [latest] = versions
      .filter((v) => v.personaId === params.id && v.kind === params.kind)
      .sort((a, b) => b.number - a.number);

    if (latest?.text === draft.text) return latest;

    const created: Version = {
      id: crypto.randomUUID(),
      personaId: params.id,
      kind: params.kind,
      number: (latest?.number ?? 0) + 1,
      label,
      text: draft.text,
      createdAt: new Date(),
    };

    versions = [...versions, created];

    return created;
  };

  /** Application `id`'s Fork of `kind`, of the Persona it has: strays aren't kept here. */
  const findFork = (id: string, kind: DocumentKind) =>
    forks.find((f) => f.applicationId === id && f.kind === kind);

  /** The Fork `forkId`'s pending Suggestions, in Suggestion order. */
  const pendingOn = (forkId: string) =>
    suggestions.filter((s) => s.forkId === forkId).map((s) => s.suggestion);

  /** Deletes the Suggestions `ids` of the Fork `forkId`, decided or expired. */
  const dropSuggestions = (forkId: string, ids?: readonly string[]) => {
    suggestions = suggestions.filter(
      (s) => s.forkId !== forkId || (ids !== undefined && !ids.includes(s.suggestion.id)),
    );
  };

  /** Saves `text` as the Fork `stored`'s next revision, as a text save does, and answers it. */
  const saveForkText = (stored: Fork, text: string) => {
    const saved: Fork = { ...stored, text, revision: stored.revision + 1, updatedAt: new Date() };

    forks = forks.map((f) => (f.id === saved.id ? saved : f));

    return saved;
  };

  /**
   * Application `id`'s Fork of `kind`, unsent on a saved Application, for a change to the Fork: or
   * not found, `ApplicationSent`, `ForkNotFound`, or `ForkSent`.
   */
  const forkToChange = (id: string, kind: DocumentKind) =>
    Effect.gen(function* () {
      const existing = findApplication(id);

      if (!existing) return yield* new ApplicationNotFound();

      if (existing.status !== 'saved') return yield* new ApplicationSent();

      const fork = findFork(id, kind);

      if (!fork) return yield* new ForkNotFound();

      if (fork.sentAt) return yield* new ForkSent();

      return fork;
    });

  /**
   * Notes that call `index` reached `endpoint` with `input`, and answers with the endpoint's
   * override when it has one that answers.
   */
  const overridden = async <E extends Endpoint>(endpoint: E, index: number, input: Received[E]) => {
    const call = calls[index];

    if (call) call.endpoint = endpoint;

    received.push({ endpoint, input });

    if (!call) return undefined;

    const response = await overrides.get(endpoint)?.(call.request);

    if (response) call.overridden = true;

    return response;
  };

  /** An endpoint's answer: its override's, or `inMemory`'s. */
  const answer = <N extends Endpoint, A, E, R>(
    endpoint: N,
    input: Received[N],
    inMemory: Effect.Effect<A, E, R>,
  ) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const index = Number(request.headers[CALL_HEADER]);
      const response = yield* Effect.promise(() => overridden(endpoint, index, input));

      if (response) return HttpServerResponse.fromWeb(response);

      return yield* inMemory;
    });

  const notFound = () => new ApplicationNotFound();

  const roundNotFound = () => new RoundNotFound();

  /** Changes Round `params` with `change`, or fails: not found. */
  const changeRound = (params: RoundParams, change: (round: Round) => Round) =>
    Effect.suspend(() => {
      const existing = findRound(params);

      return existing
        ? Effect.succeed(replaceRound({ ...change(existing), updatedAt: new Date() }))
        : Effect.fail(roundNotFound());
    });

  /**
   * Changes the Prep of Round `params` with `change`, or fails: the Round not found, whether it or
   * its Application is missing. Answers the Round as it is afterwards.
   */
  const changePrep = <E>(
    params: RoundParams,
    change: (round: Round) => Effect.Effect<Round, E>,
  ): Effect.Effect<Round, E | RoundNotFound> =>
    Effect.gen(function* () {
      const existing = findRound(params);

      if (!existing) return yield* roundNotFound();

      const changed = yield* change(existing);

      return replaceRound({ ...changed, updatedAt: new Date() });
    });

  /** A Skill id a Persona names: one the fake holds, archived or not, or `SkillNotFound`. */
  const checkSkill = (skillId: string | null | undefined) =>
    skillId === undefined || skillId === null || skills.some((s) => s.id === skillId)
      ? Effect.void
      : Effect.fail(new SkillNotFound());

  /**
   * The Skill tree: what a test seeded, or else the fake's own Skills, with the API's rule for
   * what's available (a Skill while it isn't archived, a subskill while neither it nor its Skill
   * is). Later rules come from what a test seeds, never from here.
   */
  const skillTree = (): readonly SkillNode[] => {
    if (seededSkillTree) return seededSkillTree;

    const byName = (a: Skill, b: Skill) =>
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

    return skills
      .filter((s) => s.parentId === null)
      .toSorted(byName)
      .map((s) => ({
        id: s.id,
        name: s.name,
        inherited: false,
        available: s.archivedAt === null,
        archivedAt: s.archivedAt,
        interviewTypes: [],
        otherId: null,
        subskills: skills
          .filter((sub) => sub.parentId === s.id)
          .toSorted(byName)
          .map((sub) => ({
            id: sub.id,
            name: sub.name,
            inherited: false,
            available: s.archivedAt === null && sub.archivedAt === null,
            archivedAt: sub.archivedAt,
            otherId: null,
          })),
      }));
  };

  /**
   * A Skill id a prep task names, given the one it names `already` (null for a new task), as the
   * API checks it: one the tree doesn't hold is `SkillNotFound`, and one that isn't available is
   * `SkillArchived`, unless the task names it already.
   */
  const checkPrepSkill = (skillId: string | null | undefined, already: string | null) => {
    if (skillId === undefined || skillId === null) return Effect.void;

    const node = skillTree()
      .flatMap((n) => [n, ...n.subskills])
      .find((n) => n.id === skillId || n.otherId === skillId);

    if (!node) return skillId === already ? Effect.void : Effect.fail(new SkillNotFound());

    const namesIt = already !== null && (already === node.id || already === node.otherId);

    return node.available || namesIt ? Effect.void : Effect.fail(new SkillArchived());
  };

  const SystemFake = HttpApiBuilder.group(RoundtableApi, 'system', (handlers) =>
    Effect.succeed(
      handlers.handle('health', () =>
        answer(
          'system.health',
          {},
          Effect.sync(() => ({ ok: true, db: 'up' as const, time: new Date().toISOString() })),
        ),
      ),
    ),
  );

  const IdentityFake = HttpApiBuilder.group(RoundtableApi, 'identity', (handlers) =>
    Effect.succeed(
      handlers.handle('authConfig', () =>
        answer(
          'identity.authConfig',
          {},
          Effect.sync(() => ({ providers })),
        ),
      ),
    ),
  );

  const MeFake = HttpApiBuilder.group(RoundtableApi, 'me', (handlers) =>
    Effect.succeed(
      handlers
        .handle('setTheme', ({ payload }) =>
          answer(
            'me.setTheme',
            payload,
            Effect.sync(() => {
              account = { ...account, theme: payload.theme };
              user = account;

              return { theme: payload.theme };
            }),
          ),
        )
        .handle('getPreferences', () =>
          answer(
            'me.getPreferences',
            {},
            Effect.sync(() => ({ paperSize })),
          ),
        )
        .handle('updatePreferences', ({ payload }) =>
          answer(
            'me.updatePreferences',
            payload,
            Effect.sync(() => {
              paperSize = payload.paperSize ?? paperSize;

              return { paperSize };
            }),
          ),
        )
        .handle('listConnectedApps', () =>
          answer(
            'me.listConnectedApps',
            {},
            Effect.sync(() => connectedApps),
          ),
        )
        .handle('disconnectApp', ({ params }) =>
          answer(
            'me.disconnectApp',
            params,
            Effect.suspend(() => {
              if (!connectedApps.some((app) => app.id === params.id)) {
                return Effect.fail(new ConnectedAppNotFound());
              }

              connectedApps = connectedApps.filter((app) => app.id !== params.id);

              return Effect.void;
            }),
          ),
        ),
    ),
  );

  const ApplicationsFake = HttpApiBuilder.group(RoundtableApi, 'applications', (handlers) =>
    Effect.succeed(
      handlers.handleAll({
        // Most recently updated first, like the API.
        list: () =>
          answer(
            'applications.list',
            {},
            Effect.sync(() =>
              applications.toSorted((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
            ),
          ),

        get: ({ params }) =>
          answer(
            'applications.get',
            params,
            Effect.suspend(() => {
              const existing = findApplication(params.id);

              return existing ? Effect.succeed(existing) : Effect.fail(notFound());
            }),
          ),

        create: ({ payload }) =>
          answer(
            'applications.create',
            payload,
            Effect.sync(() => {
              const now = new Date();
              const status = payload.status ?? 'applied';

              const created = application({
                company: payload.company,
                jobTitle: payload.jobTitle,
                jobUrl: payload.jobUrl ?? null,
                status,
                // A saved application isn't sent yet; any other was sent now.
                appliedAt: status === 'saved' ? null : now,
                personaId: payload.personaId ?? null,
                createdAt: now,
                updatedAt: now,
              });

              applications = [...applications, created];

              return created;
            }),
          ),

        // Stores the change and dates an application leaving `saved`, with the earlier of
        // `appliedAt` and now (ADR-0130). Infers nothing.
        update: ({ params, payload }) =>
          answer(
            'applications.update',
            payload,
            Effect.suspend(
              (): Effect.Effect<Application, ApplicationNotFound | ApplicationHasForks> => {
                const existing = findApplication(params.id);

                if (!existing) return Effect.fail(notFound());

                const { timeZone: _, appliedAt: given, ...changes } = payload;

                if (
                  changes.personaId !== undefined &&
                  changes.personaId !== existing.personaId &&
                  forks.some((f) => f.applicationId === existing.id)
                ) {
                  return Effect.fail(new ApplicationHasForks());
                }

                const now = new Date();
                const status = changes.status ?? existing.status;
                const sentAt = given && given < now ? given : now;
                const appliedAt = status === 'saved' ? null : (existing.appliedAt ?? sentAt);

                const updated: Application = {
                  ...existing,
                  ...changes,
                  appliedAt: changes.status === undefined ? existing.appliedAt : appliedAt,
                  updatedAt: now,
                };

                applications = applications.map((a) => (a.id === updated.id ? updated : a));

                return Effect.succeed(updated);
              },
            ),
          ),

        delete: ({ params }) =>
          answer(
            'applications.delete',
            params,
            Effect.suspend(() => {
              if (!findApplication(params.id)) return Effect.fail(notFound());

              applications = applications.filter((a) => a.id !== params.id);
              rounds = rounds.filter((r) => r.applicationId !== params.id);

              for (const f of forks) {
                if (f.applicationId === params.id) dropSuggestions(f.id);
              }

              forks = forks.filter((f) => f.applicationId !== params.id);

              return Effect.void;
            }),
          ),

        // Like the API: a saved Application's Fork, or its Persona's draft with the number freezing
        // it would give, or none; a sent one's recorded Fork or Version, or none.
        listDocuments: ({ params }) =>
          answer(
            'applications.listDocuments',
            params,
            Effect.gen(function* () {
              const existing = findApplication(params.id);

              if (!existing) return yield* notFound();

              return DOCUMENT_KINDS.map((kind): ApplicationDocument => {
                const recordedId =
                  kind === 'resume' ? existing.sentResumeId : existing.sentCoverLetterId;

                const fork =
                  existing.status === 'saved'
                    ? findFork(params.id, kind)
                    : forks.find((f) => f.id === recordedId);

                if (fork) {
                  const number = versions.find((v) => v.id === fork.versionId)?.number ?? 1;

                  return {
                    kind,
                    source: 'fork',
                    fork: {
                      id: fork.id,
                      versionId: fork.versionId,
                      versionNumber: number,
                      sentAt: fork.sentAt,
                      updatedAt: fork.updatedAt,
                      // None once sent, like the API, whose send expires them.
                      pendingSuggestions: fork.sentAt ? 0 : pendingOn(fork.id).length,
                    },
                  };
                }

                if (existing.status !== 'saved') {
                  const sent = versions.find((v) => v.id === recordedId);

                  if (!sent) return { kind, source: 'none' };

                  const { text: _text, ...version } = sent;

                  return { kind, source: 'version', version };
                }

                const personaId = existing.personaId;
                const draft = documents.find((d) => d.personaId === personaId && d.kind === kind);

                if (personaId === null || !draft || draft.text === '') {
                  return { kind, source: 'none' };
                }

                const [latest] = versionsOf({ id: personaId, kind });

                return latest && latest.text === draft.text
                  ? {
                      kind,
                      source: 'draft',
                      personaId,
                      versionNumber: latest.number,
                      unchanged: true,
                    }
                  : {
                      kind,
                      source: 'draft',
                      personaId,
                      versionNumber: (latest?.number ?? 0) + 1,
                      unchanged: false,
                    };
              });
            }),
          ),

        getJobDescription: ({ params }) =>
          answer(
            'applications.getJobDescription',
            params,
            Effect.suspend(() =>
              findApplication(params.id)
                ? Effect.succeed(
                    jobDescriptions.get(params.id) ?? { text: null, savedByClaude: false },
                  )
                : Effect.fail(notFound()),
            ),
          ),

        // Like the API: the text as the contract trimmed it, empty stored as none, the user's
        // either way, and the Application moved to the top of the list.
        putJobDescription: ({ params, payload }) =>
          answer(
            'applications.putJobDescription',
            payload,
            Effect.suspend(() => {
              const existing = findApplication(params.id);

              if (!existing) return Effect.fail(notFound());

              if (payload.text === '') jobDescriptions.delete(params.id);
              else jobDescriptions.set(params.id, { text: payload.text, savedByClaude: false });

              const updated: Application = { ...existing, updatedAt: new Date() };

              applications = applications.map((a) => (a.id === updated.id ? updated : a));

              return Effect.succeed({
                text: payload.text === '' ? null : payload.text,
                savedByClaude: false,
              });
            }),
          ),

        // Like the API: the Fork it has, or one copied from its Persona's draft, frozen.
        tailorFork: ({ params }) =>
          answer(
            'applications.tailorFork',
            params,
            Effect.gen(function* () {
              const existing = findApplication(params.id);

              if (!existing) return yield* notFound();

              if (existing.status !== 'saved') return yield* new ApplicationSent();

              if (existing.personaId === null) return yield* new ApplicationHasNoPersona();

              const had = findFork(params.id, params.kind);

              if (had) return had;

              const version = freeze({ id: existing.personaId, kind: params.kind }, null);

              if (!version) return yield* new DocumentEmpty();

              const created: Fork = {
                id: crypto.randomUUID(),
                applicationId: params.id,
                kind: params.kind,
                versionId: version.id,
                text: version.text,
                revision: 1,
                sentAt: null,
                updatedAt: new Date(),
              };

              forks = [...forks, created];

              return created;
            }),
          ),

        getFork: ({ params }) =>
          answer(
            'applications.getFork',
            params,
            Effect.gen(function* () {
              if (!findApplication(params.id)) return yield* notFound();

              const fork = findFork(params.id, params.kind);

              if (!fork) return yield* new ForkNotFound();

              return fork;
            }),
          ),

        // Saved as the next revision only from the one stored, like a Document's draft.
        putFork: ({ params, payload }) =>
          answer(
            'applications.putFork',
            payload,
            Effect.gen(function* () {
              const stored = yield* forkToChange(params.id, params.kind);

              if (stored.revision !== payload.revision) return yield* new DraftChanged();

              const saved: Fork = {
                ...stored,
                text: payload.text,
                revision: stored.revision + 1,
                updatedAt: new Date(),
              };

              forks = forks.map((f) => (f.id === saved.id ? saved : f));

              return saved;
            }),
          ),

        discardFork: ({ params }) =>
          answer(
            'applications.discardFork',
            params,
            Effect.gen(function* () {
              const stored = yield* forkToChange(params.id, params.kind);

              dropSuggestions(stored.id);
              forks = forks.filter((f) => f.id !== stored.id);
            }),
          ),

        // Suggestions, decided as the API decides them (ADR-0124), with the contract's rules.
        // A sent Fork's are listed as none, as sending expired them.
        listSuggestions: ({ params }) =>
          answer(
            'applications.listSuggestions',
            params,
            Effect.gen(function* () {
              if (!findApplication(params.id)) return yield* notFound();

              const fork = findFork(params.id, params.kind);

              if (!fork) return yield* new ForkNotFound();

              return fork.sentAt ? [] : pendingOn(fork.id);
            }),
          ),

        acceptSuggestion: ({ params, payload }) =>
          answer(
            'applications.acceptSuggestion',
            payload,
            Effect.gen(function* () {
              const fork = yield* forkToChange(params.id, params.kind);
              const found = pendingOn(fork.id).find((s) => s.id === params.suggestionId);

              if (!found) return yield* new SuggestionNotFound();

              if (fork.revision !== payload.revision) return yield* new DraftChanged();

              if (!fitsOnce(fork.text, found.passage)) return yield* new SuggestionNoLongerFits();

              const text = applySuggestion(fork.text, found.passage, found.replacement);

              if (text.length > MAX_DOCUMENT_TEXT) {
                return yield* new ForkTooLong({ max: MAX_DOCUMENT_TEXT });
              }

              const saved = saveForkText(fork, text);

              dropSuggestions(fork.id, [found.id]);

              return saved;
            }),
          ),

        // Only the pending ones named; the Fork answered unchanged when none is taken.
        acceptAllSuggestions: ({ params, payload }) =>
          answer(
            'applications.acceptAllSuggestions',
            payload,
            Effect.gen(function* () {
              const fork = yield* forkToChange(params.id, params.kind);

              if (fork.revision !== payload.revision) return yield* new DraftChanged();

              const named = pendingOn(fork.id).filter((s) => payload.ids.includes(s.id));
              const plan = planAcceptAll(fork.text, named, payload.includeNewClaims);

              if (plan.accepted.length === 0) {
                return { fork, accepted: plan.accepted, skipped: plan.skipped };
              }

              const saved = saveForkText(fork, plan.text);

              dropSuggestions(fork.id, plan.accepted);

              return { fork: saved, accepted: plan.accepted, skipped: plan.skipped };
            }),
          ),

        dismissSuggestion: ({ params }) =>
          answer(
            'applications.dismissSuggestion',
            params,
            Effect.gen(function* () {
              const fork = yield* forkToChange(params.id, params.kind);

              if (!pendingOn(fork.id).some((s) => s.id === params.suggestionId)) {
                return yield* new SuggestionNotFound();
              }

              dropSuggestions(fork.id, [params.suggestionId]);
            }),
          ),

        // Round order in UTC, like the API's list (ADR-0054).
        listRounds: ({ params }) =>
          answer(
            'applications.listRounds',
            params,
            Effect.suspend(() =>
              findApplication(params.id)
                ? Effect.succeed(
                    inRoundOrder(
                      rounds.filter((r) => r.applicationId === params.id),
                      'UTC',
                    ),
                  )
                : Effect.fail(notFound()),
            ),
          ),

        createRound: ({ params, payload }) =>
          answer(
            'applications.createRound',
            payload,
            Effect.suspend(() => {
              if (!findApplication(params.id)) return Effect.fail(notFound());

              const now = new Date();

              const created = round({
                applicationId: params.id,
                interviewType: payload.interviewType,
                // Stored as sent: the fake checks no Skill.
                skillIds: payload.skillIds ?? [],
                startsAt: payload.startsAt ?? null,
                durationMinutes: payload.durationMinutes ?? null,
                dueOn: payload.dueOn ?? null,
                createdAt: now,
                updatedAt: now,
              });

              rounds = [...rounds, created];

              return Effect.succeed(created);
            }),
          ),

        // The type, Skills and schedule as a whole: what isn't given is cleared. The Skills are
        // stored as sent: the fake checks none.
        updateRound: ({ params, payload }) =>
          answer(
            'applications.updateRound',
            payload,
            changeRound(params, (existing) => ({
              ...existing,
              interviewType: payload.interviewType,
              skillIds: payload.skillIds ?? [],
              startsAt: payload.startsAt ?? null,
              durationMinutes: payload.durationMinutes ?? null,
              dueOn: payload.dueOn ?? null,
            })),
          ),

        // The whole schedule: what isn't given is cleared.
        scheduleRound: ({ params, payload }) =>
          answer(
            'applications.scheduleRound',
            payload,
            changeRound(params, (existing) => ({
              ...existing,
              startsAt: payload.startsAt ?? null,
              durationMinutes: payload.durationMinutes ?? null,
              dueOn: payload.dueOn ?? null,
            })),
          ),

        // The whole Self-rating: what isn't given is cleared, and so is a blank note.
        rateRound: ({ params, payload }) =>
          answer(
            'applications.rateRound',
            payload,
            changeRound(params, (existing) => ({
              ...existing,
              selfRating: payload.selfRating ?? null,
              ratingNote: payload.ratingNote?.trim() ? payload.ratingNote : null,
            })),
          ),

        setRoundOutcome: ({ params, payload }) =>
          answer(
            'applications.setRoundOutcome',
            payload,
            changeRound(params, (existing) => ({
              ...existing,
              outcome: payload.outcome,
              outcomeSetByUser: true,
            })),
          ),

        deleteRound: ({ params }) =>
          answer(
            'applications.deleteRound',
            params,
            Effect.suspend(() => {
              if (!findRound(params)) return Effect.fail(roundNotFound());

              rounds = rounds.filter((r) => r.id !== params.roundId);

              return Effect.void;
            }),
          ),

        // One it has already stays as it is; a full Round fails.
        addTag: ({ params, payload }) =>
          answer(
            'applications.addTag',
            payload,
            Effect.gen(function* () {
              const existing = findRound(params);

              if (!existing) return yield* roundNotFound();

              if (existing.tags.some((tag) => sameTag(tag, payload.tag))) return existing;

              if (existing.tags.length >= MAX_TAGS) return yield* new TooManyTags();

              return yield* changeRound(params, (r) => ({ ...r, tags: [...r.tags, payload.tag] }));
            }),
          ),

        removeTag: ({ params, query }) =>
          answer(
            'applications.removeTag',
            query,
            changeRound(params, (existing) => ({
              ...existing,
              tags: existing.tags.filter((tag) => !sameTag(tag, query.tag)),
            })),
          ),

        // A blank note is no note.
        setPrepNotes: ({ params, payload }) =>
          answer(
            'applications.setPrepNotes',
            payload,
            changePrep(params, (existing) =>
              Effect.succeed({
                ...existing,
                prepNotes: payload.notes?.trim() ? payload.notes : null,
              }),
            ),
          ),

        addPrepTask: ({ params, payload }) =>
          answer(
            'applications.addPrepTask',
            payload,
            changePrep(params, (existing) =>
              Effect.gen(function* () {
                // As the API: a bad Skill before the limit.
                yield* checkPrepSkill(payload.skillId, null);

                if (existing.prepTasks.length >= MAX_PREP_TASKS) {
                  return yield* new TooManyPrepTasks();
                }

                const task = {
                  id: crypto.randomUUID(),
                  title: payload.title,
                  skillId: payload.skillId ?? null,
                  completedAt: null,
                };

                return { ...existing, prepTasks: [...existing.prepTasks, task] };
              }),
            ),
          ),

        updatePrepTask: ({ params, payload }) =>
          answer(
            'applications.updatePrepTask',
            payload,
            changePrep(params, (existing) =>
              Effect.gen(function* () {
                const named = existing.prepTasks.find((task) => task.id === params.taskId);

                if (!named) return yield* new PrepTaskNotFound();

                yield* checkPrepSkill(payload.skillId, named.skillId);

                const prepTasks = existing.prepTasks.map((task) =>
                  task.id === params.taskId
                    ? {
                        ...task,
                        title: payload.title ?? task.title,
                        skillId: payload.skillId === undefined ? task.skillId : payload.skillId,
                        completedAt:
                          payload.done === undefined
                            ? task.completedAt
                            : payload.done
                              ? (task.completedAt ?? new Date())
                              : null,
                      }
                    : task,
                );

                return { ...existing, prepTasks };
              }),
            ),
          ),

        deletePrepTask: ({ params }) =>
          answer(
            'applications.deletePrepTask',
            params,
            changePrep(params, (existing) =>
              existing.prepTasks.some((task) => task.id === params.taskId)
                ? Effect.succeed({
                    ...existing,
                    prepTasks: existing.prepTasks.filter((task) => task.id !== params.taskId),
                  })
                : Effect.fail(new PrepTaskNotFound()),
            ),
          ),
      }),
    ),
  );

  // The Agenda as the API answers it (ADR-0070): the upcoming Rounds of open Applications, in
  // Agenda order, with today in the user's time zone.
  const AgendaFake = HttpApiBuilder.group(RoundtableApi, 'agenda', (handlers) =>
    Effect.succeed(
      handlers.handle('list', ({ query }) =>
        answer(
          'agenda.list',
          query,
          Effect.sync(() => {
            const timeZone = query.timeZone ?? 'UTC';
            const now = new Date();

            // Without Prep notes: the Agenda doesn't carry them.
            const onAgenda = rounds.flatMap(({ prepNotes: _prepNotes, ...r }) => {
              const owner = findApplication(r.applicationId);

              return owner && OPEN.has(owner.status)
                ? [{ ...r, company: owner.company, jobTitle: owner.jobTitle }]
                : [];
            });

            return inAgendaOrder(
              onAgenda.filter((r) => isUpcoming(r, now, timeZone)),
              timeZone,
            );
          }),
        ),
      ),
    ),
  );

  // The skill library: stores what it's told. It enforces neither the name rule, the limit, a
  // parent's rules nor a match's (the API does); a test that needs a 409, a 404 or a 400 overrides
  // the endpoint.
  const SkillsFake = HttpApiBuilder.group(RoundtableApi, 'skills', (handlers) =>
    Effect.succeed(
      handlers.handleAll({
        list: () =>
          answer(
            'skills.list',
            {},
            Effect.sync(() =>
              skills.toSorted((a, b) =>
                a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
              ),
            ),
          ),

        tree: () => answer('skills.tree', {}, Effect.sync(skillTree)),

        create: ({ payload }) =>
          answer(
            'skills.create',
            payload,
            Effect.sync(() => {
              const created = skill({
                name: payload.name,
                parentId: payload.parentId ?? null,
                createdAt: new Date(),
              });

              skills = [...skills, created];

              return created;
            }),
          ),

        update: ({ params, payload }) =>
          answer(
            'skills.update',
            payload,
            Effect.suspend(() => {
              const existing = skills.find((s) => s.id === params.id);

              if (!existing) return Effect.fail(new SkillNotFound());

              const archivedAt =
                payload.archived === undefined
                  ? existing.archivedAt
                  : payload.archived
                    ? (existing.archivedAt ?? new Date())
                    : null;

              // A match is stored as sent: the tree a test needs from it is seeded.
              const updated: Skill = {
                ...existing,
                name: payload.name ?? existing.name,
                standsFor: payload.standsFor === undefined ? existing.standsFor : payload.standsFor,
                archivedAt,
              };

              skills = skills.map((s) => (s.id === updated.id ? updated : s));

              return Effect.succeed(updated);
            }),
          ),
      }),
    ),
  );

  /**
   * The ids an Exercise names to be listed for `skillId`, as the API finds them: by either id of a
   * node of the Skill tree, a top-level Skill's with its subskills', a subskill's alone. One the
   * tree doesn't hold is only itself.
   */
  const idsForSkill = (skillId: string): ReadonlySet<string> => {
    const both = (node: { id: string; otherId: string | null }) =>
      node.otherId === null ? [node.id] : [node.id, node.otherId];

    for (const node of skillTree()) {
      if (both(node).includes(skillId)) {
        return new Set([node, ...node.subskills].flatMap(both));
      }

      const sub = node.subskills.find((each) => both(each).includes(skillId));

      if (sub) return new Set(both(sub));
    }

    return new Set([skillId]);
  };

  // Exercises: the user's own stored as told, after the inherited ones and the credits a test
  // seeded (`seedSkillExercises`). It works out no availability and enforces neither the Skills'
  // rules nor the limit (the API does); a test that needs one overrides the endpoint.
  const ExercisesFake = HttpApiBuilder.group(RoundtableApi, 'exercises', (handlers) =>
    Effect.succeed(
      handlers.handleAll({
        listForSkill: ({ params }) =>
          answer(
            'exercises.listForSkill',
            params,
            Effect.sync(() => {
              const seeded = seededSkillExercises.get(params.id);
              const ids = idsForSkill(params.id);

              return {
                exercises: [
                  ...(seeded?.exercises ?? []),
                  ...ownExercises.filter((e) => e.skillIds.some((id) => ids.has(id))),
                ],
                credits: seeded?.credits ?? [],
              };
            }),
          ),

        create: ({ payload }) =>
          answer(
            'exercises.create',
            payload,
            Effect.sync(() => {
              const created = exercise({
                title: payload.title,
                link: payload.link ?? null,
                note: payload.note?.trim() ? payload.note : null,
                skillIds: [...payload.skillIds],
              });

              ownExercises = [...ownExercises, created];

              return created;
            }),
          ),

        update: ({ params, payload }) =>
          answer(
            'exercises.update',
            payload,
            Effect.suspend(() => {
              const existing = ownExercises.find((e) => e.id === params.id);

              if (!existing) return Effect.fail(new ExerciseNotFound());

              const updated: Exercise = {
                ...existing,
                title: payload.title ?? existing.title,
                link: payload.link === undefined ? existing.link : payload.link,
                note:
                  payload.note === undefined
                    ? existing.note
                    : payload.note?.trim()
                      ? payload.note
                      : null,
                skillIds: payload.skillIds === undefined ? existing.skillIds : payload.skillIds,
                archivedAt:
                  payload.archived === undefined
                    ? existing.archivedAt
                    : payload.archived
                      ? (existing.archivedAt ?? new Date())
                      : null,
              };

              ownExercises = ownExercises.map((e) => (e.id === updated.id ? updated : e));

              return Effect.succeed(updated);
            }),
          ),
      }),
    ),
  );

  /** Changes Persona `id` with `change`, or fails: not found. */
  const changePersona = (id: string, change: (persona: Persona) => Persona) =>
    Effect.suspend(() => {
      const existing = personas.find((p) => p.id === id);

      if (!existing) return Effect.fail(new PersonaNotFound());

      const changed = change(existing);

      personas = personas.map((p) => (p.id === id ? changed : p));

      return Effect.succeed(changed);
    });

  /** `skillIds` in Skill name order, as the API answers them. */
  const bySkillName = (skillIds: readonly string[]) =>
    skillIds.toSorted((a, b) =>
      (skills.find((s) => s.id === a)?.name ?? '').localeCompare(
        skills.find((s) => s.id === b)?.name ?? '',
        'en',
        { sensitivity: 'base' },
      ),
    );

  /**
   * A Persona's `allSkills` with one of the user's own Skills added (`has`) or taken away, by name
   * as the API lists them; what it inherits stays as seeded.
   */
  const withOwnSkill = (all: readonly PersonaSkill[], skillId: string, has: boolean) => {
    const rest = all.filter((each) => each.inherited || each.id !== skillId);
    const kept = all.find((each) => !each.inherited && each.id === skillId);
    const next = has ? [...rest, kept ?? { id: skillId, inherited: false, subskillIds: [] }] : rest;
    const nameOf = (id: string) => skillTree().find((node) => node.id === id)?.name ?? '';

    return next.toSorted((a, b) =>
      nameOf(a.id).localeCompare(nameOf(b.id), 'en', { sensitivity: 'base' }),
    );
  };

  // Personas: store what they're told, like the skill library. They enforce neither the name rule,
  // the limits nor archived Skills (the API does); a test that needs one overrides the endpoint.
  const PersonasFake = HttpApiBuilder.group(RoundtableApi, 'personas', (handlers) =>
    Effect.succeed(
      handlers.handleAll({
        list: () =>
          answer(
            'personas.list',
            {},
            Effect.sync(() =>
              personas.toSorted((a, b) =>
                a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
              ),
            ),
          ),

        create: ({ payload }) =>
          answer(
            'personas.create',
            payload,
            Effect.sync(() => {
              const created = persona({
                name: payload.name,
                archetypeIds: [...new Set(payload.archetypeIds ?? [])],
                createdAt: new Date(),
              });

              personas = [...personas, created];

              return created;
            }),
          ),

        update: ({ params, payload }) =>
          answer(
            'personas.update',
            payload,
            changePersona(params.id, (existing) => ({
              ...existing,
              name: payload.name ?? existing.name,
              archivedAt:
                payload.archived === undefined
                  ? existing.archivedAt
                  : payload.archived
                    ? (existing.archivedAt ?? new Date())
                    : null,
            })),
          ),

        addSkill: ({ params, payload }) =>
          answer(
            'personas.addSkill',
            payload,
            checkSkill(payload.skillId).pipe(
              Effect.andThen(
                changePersona(params.id, (existing) => ({
                  ...existing,
                  skillIds: existing.skillIds.includes(payload.skillId)
                    ? existing.skillIds
                    : bySkillName([...existing.skillIds, payload.skillId]),
                  allSkills: withOwnSkill(existing.allSkills, payload.skillId, true),
                })),
              ),
            ),
          ),

        removeSkill: ({ params }) =>
          answer(
            'personas.removeSkill',
            params,
            checkSkill(params.skillId).pipe(
              Effect.andThen(
                changePersona(params.id, (existing) => ({
                  ...existing,
                  skillIds: existing.skillIds.filter((id) => id !== params.skillId),
                  allSkills: withOwnSkill(existing.allSkills, params.skillId, false),
                })),
              ),
            ),
          ),

        // What a Persona is based on and hides: stored as told. Nothing is worked out from it (its
        // inherited `allSkills` stay as seeded), and there's no LosesOwnItems: a test that needs one
        // overrides the endpoint.
        setArchetypes: ({ params, payload }) =>
          answer(
            'personas.setArchetypes',
            payload,
            changePersona(params.id, (existing) => ({
              ...existing,
              archetypeIds: [...new Set(payload.archetypeIds)],
            })),
          ),

        hideSkill: ({ params, payload }) =>
          answer(
            'personas.hideSkill',
            payload,
            changePersona(params.id, (existing) => ({
              ...existing,
              hiddenSkillIds: existing.hiddenSkillIds.includes(params.skillId)
                ? existing.hiddenSkillIds
                : [...existing.hiddenSkillIds, params.skillId],
            })),
          ),

        showSkill: ({ params }) =>
          answer(
            'personas.showSkill',
            params,
            changePersona(params.id, (existing) => ({
              ...existing,
              hiddenSkillIds: existing.hiddenSkillIds.filter((id) => id !== params.skillId),
            })),
          ),
      }),
    ),
  );

  const ArchetypesFake = HttpApiBuilder.group(RoundtableApi, 'archetypes', (handlers) =>
    Effect.succeed(
      handlers.handle('list', () =>
        answer(
          'archetypes.list',
          {},
          Effect.sync(() => archetypes),
        ),
      ),
    ),
  );

  /** Persona `params.id`'s Document of `params.kind`: the empty draft if never saved, or not found. */
  const findDocument = (params: DocumentParams) =>
    Effect.suspend(() =>
      personas.some((p) => p.id === params.id)
        ? Effect.succeed(
            documents.find((d) => d.personaId === params.id && d.kind === params.kind) ?? {
              personaId: params.id,
              kind: params.kind,
              text: '',
              revision: 0,
              updatedAt: null,
            },
          )
        : Effect.fail(new PersonaNotFound()),
    );

  /** The Versions of Persona `params.id`'s Document of `params.kind`, newest first. */
  const versionsOf = (params: DocumentParams) =>
    versions
      .filter((v) => v.personaId === params.id && v.kind === params.kind)
      .sort((a, b) => b.number - a.number);

  // A Persona's Documents: saved as the next revision only from the one stored, like the API.
  const DocumentsFake = HttpApiBuilder.group(RoundtableApi, 'documents', (handlers) =>
    Effect.succeed(
      handlers.handleAll({
        get: ({ params }) => answer('documents.get', params, findDocument(params)),

        put: ({ params, payload }) =>
          answer(
            'documents.put',
            payload,
            Effect.gen(function* () {
              const stored = yield* findDocument(params);

              if (stored.revision !== payload.revision) return yield* new DraftChanged();

              const saved: Document = {
                ...stored,
                text: payload.text,
                revision: stored.revision + 1,
                updatedAt: new Date(),
              };

              documents = [
                ...documents.filter((d) => d.personaId !== params.id || d.kind !== params.kind),
                saved,
              ];

              return saved;
            }),
          ),

        // Like the API: freezes the draft, then saves the text, or neither on a stale revision.
        importDraft: ({ params, payload }) =>
          answer(
            'documents.importDraft',
            payload,
            Effect.gen(function* () {
              const stored = yield* findDocument(params);

              if (stored.revision !== payload.revision) return yield* new DraftChanged();

              const frozen = freeze(params, payload.label ? payload.label : null);

              const document: Document = {
                ...stored,
                text: payload.text,
                revision: stored.revision + 1,
                updatedAt: new Date(),
              };

              documents = [
                ...documents.filter((d) => d.personaId !== params.id || d.kind !== params.kind),
                document,
              ];

              if (!frozen) return { document, version: null };

              const { text: _text, ...version } = frozen;

              return { document, version };
            }),
          ),

        // Like the API: the latest Version if the draft hasn't changed, else the next one.
        createVersion: ({ params, payload }) =>
          answer(
            'documents.createVersion',
            payload,
            Effect.gen(function* () {
              yield* findDocument(params);

              const frozen = freeze(params, payload.label ? payload.label : null);

              if (!frozen) return yield* new DocumentEmpty();

              return frozen;
            }),
          ),

        listVersions: ({ params }) =>
          answer(
            'documents.listVersions',
            params,
            findDocument(params).pipe(
              Effect.map(() => versionsOf(params).map(({ text: _text, ...summary }) => summary)),
            ),
          ),
      }),
    ),
  );

  const VersionsFake = HttpApiBuilder.group(RoundtableApi, 'versions', (handlers) =>
    Effect.succeed(
      handlers.handle('get', ({ params }) =>
        answer(
          'versions.get',
          params,
          Effect.suspend(() => {
            const found = versions.find((v) => v.id === params.id);

            return found ? Effect.succeed(found) : Effect.fail(new VersionNotFound());
          }),
        ),
      ),
    ),
  );

  const SupportFake = HttpApiBuilder.group(RoundtableApi, 'support', (handlers) =>
    Effect.succeed(
      handlers.handle('createReport', ({ payload }) =>
        answer(
          'support.createReport',
          payload,
          Effect.sync(() => {
            reportCount += 1;

            return { id: `report-${reportCount}` };
          }),
        ),
      ),
    ),
  );

  const FactoryReportsFake = HttpApiBuilder.group(RoundtableApi, 'factoryReports', (handlers) =>
    Effect.succeed(
      handlers.handle('get', ({ params }) =>
        answer('factoryReports.get', params, Effect.fail(new ReportNotFound())),
      ),
    ),
  );

  /** The session's user for a call behind Authorization; the session ends once its calls run out. */
  const sessionUser = () => {
    if (user && protectedCallsLeft <= 0) user = null;

    protectedCallsLeft -= 1;

    return user;
  };

  const AuthorizationFake = Layer.succeed(
    Authorization,
    Authorization.of((httpEffect) =>
      Effect.gen(function* () {
        const signedIn = sessionUser();

        if (!signedIn) return yield* new Unauthorized();

        return yield* Effect.provideService(httpEffect, CurrentUser, { id: signedIn.id });
      }),
    ),
  );

  const OptionalSessionFake = Layer.succeed(
    OptionalSession,
    OptionalSession.of((httpEffect) =>
      Effect.suspend(() =>
        Effect.provideService(
          httpEffect,
          Viewer,
          Option.fromNullishOr(user).pipe(Option.map(({ id }) => ({ id }))),
        ),
      ),
    ),
  );

  /** Better Auth's session, as its client reads it: each sign-in is a new one. */
  const sessionOf = (signedIn: FakeUser) => ({
    session: {
      id: `session-${sessionNumber}`,
      userId: signedIn.id,
      token: `token-${sessionNumber}`,
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: CREATED.toISOString(),
      updatedAt: CREATED.toISOString(),
    },
    user: {
      ...signedIn,
      emailVerified: true,
      createdAt: CREATED.toISOString(),
      updatedAt: CREATED.toISOString(),
    },
  });

  /** One of Better Auth's own routes, outside the contract, the way the identity module mounts it. */
  const authRoute = (path: HttpRouter.PathInput, endpoint: Endpoint, respond: () => Response) =>
    HttpRouter.add(
      '*',
      path,
      HttpEffect.fromWebHandler(async (request) => {
        const response = await overridden(endpoint, Number(request.headers.get(CALL_HEADER)), {});

        return response ?? respond();
      }),
    );

  const BetterAuthFake = Layer.mergeAll(
    authRoute('/api/auth/get-session', 'auth.getSession', () =>
      Response.json(user ? sessionOf(user) : null),
    ),
    // Any email and password sign in as Ada, for as long as the test needs.
    authRoute('/api/auth/sign-in/email', 'auth.signIn', () => {
      user = account;
      sessionNumber += 1;
      protectedCallsLeft = Number.POSITIVE_INFINITY;

      const { session, user: signedIn } = sessionOf(account);

      return Response.json({ redirect: false, token: session.token, user: signedIn });
    }),
    authRoute('/api/auth/sign-out', 'auth.signOut', () => {
      user = null;

      return Response.json({ success: true });
    }),
  );

  const api = HttpApiBuilder.layer(RoundtableApi).pipe(
    Layer.provide([
      SystemFake,
      IdentityFake,
      MeFake,
      ApplicationsFake,
      AgendaFake,
      SkillsFake,
      ExercisesFake,
      ArchetypesFake,
      PersonasFake,
      DocumentsFake,
      VersionsFake,
      SupportFake,
      FactoryReportsFake,
    ]),
    Layer.provide([AuthorizationFake, OptionalSessionFake]),
    // An answer that doesn't encode with the contract is a 500 that says why, like the API's.
    Layer.provide(HttpApiMiddleware.layerProblemDetails({ includeDetails: true })),
  );

  // The cause of each unexpected failure, so a violation says what was wrong, not only "500".
  const failureReporter = ErrorReporter.layer([
    ErrorReporter.make(({ cause }) => {
      failures.push(Cause.pretty(cause));
    }),
  ]);

  const { handler } = HttpRouter.toWebHandler(
    Layer.mergeAll(api, BetterAuthFake).pipe(
      Layer.provideMerge(failureReporter),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );

  /** For the typed client and Better Auth's: answers as the API would, from memory. */
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);

    const index =
      calls.push({ endpoint: undefined, status: 0, overridden: false, request: request.clone() }) -
      1;

    request.headers.set(CALL_HEADER, String(index));

    const response = await handler(request);
    const call = calls[index];

    if (call) call.status = response.status;

    if (response.status >= 500 && !call?.overridden) {
      const violation = new FakeApiViolation(
        `The fake API failed ${request.method} ${new URL(request.url).pathname} (${call?.endpoint ?? 'no endpoint'}): ${await response.text()}\n${failures.splice(0).join('\n')}`,
      );

      violations.push(violation);
      throw violation;
    }

    return response;
  };

  return {
    fetch,

    /** Adds an Application, every field defaulted, and returns it. */
    seedApplication(fields: Partial<Application> = {}) {
      const seeded = application(fields);

      applications = [...applications, seeded];

      return seeded;
    },

    /** Adds a Round to the Application `applicationId`, every field defaulted, and returns it. */
    seedRound(applicationId: string, fields: Partial<Round> = {}) {
      const seeded = round({ ...fields, applicationId });

      rounds = [...rounds, seeded];

      return seeded;
    },

    /** Connects an app, Claude unless told otherwise, and returns it. */
    seedConnectedApp(fields: Partial<ConnectedApp> = {}) {
      const seeded: ConnectedApp = {
        id: `client-${connectedApps.length + 1}`,
        clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
        name: 'Claude',
        connectedAt: new Date('2026-12-01T12:00:00Z'),
        lastUsedAt: new Date('2026-12-10T12:00:00Z'),
        ...fields,
      };

      connectedApps = [...connectedApps, seeded];

      return seeded;
    },

    /** Adds a Skill, every field defaulted, and returns it. */
    seedSkill(fields: Partial<Skill> = {}) {
      const seeded = skill(fields);

      skills = [...skills, seeded];

      return seeded;
    },

    /**
     * Sets the Skill tree `GET /api/skills/tree` answers, and prep tasks are checked against, in
     * place of the fake's own Skills': inherited Skills, matches and hidden ones come from here.
     */
    seedSkillTree(nodes: readonly SkillNode[]) {
      seededSkillTree = nodes;
    },

    /**
     * Sets what `GET /api/skills/:id/exercises` answers for `skillId` before the user's own: the
     * inherited Exercises, as the API would list them, and the credits.
     */
    seedSkillExercises(skillId: string, seeded: SkillExercises) {
      seededSkillExercises.set(skillId, seeded);
    },

    /** Adds an Exercise of the user's own, every field defaulted, and returns it. */
    seedExercise(fields: Partial<Exercise> = {}) {
      const seeded = exercise(fields);

      ownExercises = [...ownExercises, seeded];

      return seeded;
    },

    /** Sets the Archetypes `GET /api/archetypes` lists, in this order. */
    seedArchetypes(seeded: readonly Archetype[]) {
      archetypes = [...seeded];
    },

    /** Adds a Persona, every field defaulted, and returns it. */
    seedPersona(fields: Partial<Persona> = {}) {
      const seeded = persona(fields);

      personas = [...personas, seeded];

      return seeded;
    },

    /**
     * Gives Application `applicationId` the Job description `text`, stored as the API would: the
     * user's, unless `savedByClaude` says Claude saved it through the Connector.
     */
    seedJobDescription(applicationId: string, text: string, savedByClaude = false) {
      jobDescriptions.set(applicationId, { text, savedByClaude });
    },

    /**
     * Saves Persona `personaId`'s Document of `kind` as `text`, one revision past what's stored, as
     * a save from another tab would, and returns it.
     */
    seedDocument(personaId: string, kind: DocumentKind, text: string) {
      const stored = documents.find((d) => d.personaId === personaId && d.kind === kind);

      const seeded: Document = {
        personaId,
        kind,
        text,
        revision: (stored?.revision ?? 0) + 1,
        updatedAt: new Date(),
      };

      documents = [
        ...documents.filter((d) => d.personaId !== personaId || d.kind !== kind),
        seeded,
      ];

      return seeded;
    },

    /**
     * Freezes `text` as Persona `personaId`'s Document of `kind`'s next Version, every other field
     * defaulted, and returns it. The draft is left as it is.
     */
    seedVersion(
      personaId: string,
      kind: DocumentKind,
      text: string,
      fields: Partial<Version> = {},
    ) {
      const [latest] = versionsOf({ id: personaId, kind });

      const seeded: Version = {
        id: crypto.randomUUID(),
        personaId,
        kind,
        number: (latest?.number ?? 0) + 1,
        label: null,
        text,
        createdAt: CREATED,
        ...fields,
      };

      versions = [...versions, seeded];

      return seeded;
    },

    /**
     * Gives Application `applicationId` a Fork of `kind` with `text`, tailored from Version
     * `versionId`, every other field defaulted, and returns it. A Fork it had of that kind is
     * replaced, one revision on, as a save from another tab would.
     */
    seedFork(
      applicationId: string,
      kind: DocumentKind,
      versionId: string,
      text: string,
      fields: Partial<Fork> = {},
    ) {
      const stored = findFork(applicationId, kind);

      const seeded: Fork = {
        id: stored?.id ?? crypto.randomUUID(),
        applicationId,
        kind,
        versionId,
        text,
        revision: (stored?.revision ?? 0) + 1,
        sentAt: null,
        updatedAt: new Date(),
        ...fields,
      };

      forks = [...forks.filter((f) => f !== stored), seeded];

      return seeded;
    },

    /**
     * Adds a pending Suggestion to Application `applicationId`'s Fork of `kind`, after any it has,
     * every field but its passage defaulted, and returns it. The fake checks nothing of it (not even
     * `fitsOnce`), so a test can seed one that no longer fits. The Fork must exist.
     */
    seedSuggestion(
      applicationId: string,
      kind: DocumentKind,
      fields: Partial<Suggestion> & Pick<Suggestion, 'passage'>,
    ) {
      const fork = findFork(applicationId, kind);

      if (!fork)
        throw new Error(`seedSuggestion: Application ${applicationId} has no ${kind} Fork`);

      const seeded = suggestion(fields);

      suggestions = [...suggestions, { forkId: fork.id, suggestion: seeded }];

      return seeded;
    },

    /**
     * Deletes Suggestions `ids` (all, without) of Application `applicationId`'s Fork of `kind`, as
     * Claude replacing them or a decision elsewhere would.
     */
    removeSuggestions(applicationId: string, kind: DocumentKind, ids?: readonly string[]) {
      const fork = findFork(applicationId, kind);

      if (fork) dropSuggestions(fork.id, ids);
    },

    /** Application `applicationId`'s Fork of `kind`'s pending Suggestions, in Suggestion order. */
    suggestions: (applicationId: string, kind: DocumentKind) => {
      const fork = findFork(applicationId, kind);

      return fork ? pendingOn(fork.id) : [];
    },

    /** Application `applicationId`'s Fork of `kind` as the fake holds it, if it has one. */
    fork: (applicationId: string, kind: DocumentKind) => findFork(applicationId, kind),

    /** Persona `personaId`'s Document of `kind` as the fake holds it, if it was ever saved. */
    document: (personaId: string, kind: DocumentKind) =>
      documents.find((d) => d.personaId === personaId && d.kind === kind),

    /** The Application `id` as the fake holds it now. */
    application: (id: string) => findApplication(id),

    /** The Application `applicationId`'s Rounds, in the order they were added. */
    rounds: (applicationId: string) => rounds.filter((r) => r.applicationId === applicationId),

    /** Changes an Application outside the app, as another tab would. */
    changeApplication(id: string, changes: Partial<Application>) {
      applications = applications.map((a) => (a.id === id ? { ...a, ...changes } : a));
    },

    /** Deletes an Application and its Rounds outside the app, as another tab would. */
    removeApplication(id: string) {
      applications = applications.filter((a) => a.id !== id);
      rounds = rounds.filter((r) => r.applicationId !== id);
    },

    /** Changes a Round outside the app, as another tab (or the API's inference) would. */
    changeRound(id: string, changes: Partial<Round>) {
      rounds = rounds.map((r) => (r.id === id ? { ...r, ...changes } : r));
    },

    /** Deletes a Round outside the app, as another tab would. */
    removeRound(id: string) {
      rounds = rounds.filter((r) => r.id !== id);
    },

    /** What `endpoint` received, oldest first, as the contract decoded it. */
    received<E extends Endpoint>(endpoint: E): Received[E][] {
      return received.flatMap((r) =>
        // SAFETY: `overridden` records each endpoint's own decoded input under its name.
        r.endpoint === endpoint ? [r.input as Received[E]] : [],
      );
    },

    /** Every request the fake received, oldest first. */
    calls: (): Call[] => calls.map(({ endpoint, status }) => ({ endpoint, status })),

    /** Overrides `endpoint`'s answer until the next test (see `Override`). */
    on(endpoint: Endpoint, override: Override) {
      overrides.set(endpoint, override);
    },

    /**
     * Holds `endpoint`'s requests until the returned function is called, then answers them with
     * `answer`, or from memory without one. Requests after the release are answered at once.
     */
    hold(endpoint: Endpoint, answer?: () => Response): () => void {
      let release = () => {};

      const held = new Promise<void>((resolve) => {
        release = resolve;
      });

      overrides.set(endpoint, async () => {
        await held;

        return answer?.();
      });

      return () => release();
    },

    /** Drops `endpoint`'s override: it answers from memory again. */
    off(endpoint: Endpoint) {
      overrides.delete(endpoint);
    },

    /** The social sign-in providers the sign-in page is offered. */
    offerProviders(offered: readonly AuthProvider[]) {
      providers = offered;
    },

    /**
     * Gives the account a Theme, as `PUT /api/me/theme` would, without the call: Better Auth's
     * session answers it as `user.theme`. Not decoded, so a test can seed one the app doesn't know.
     */
    seedUserTheme(theme: string | null) {
      account = { ...account, theme };

      if (user) user = account;
    },

    /** Gives the account a Paper size, as `PATCH /api/me/preferences` would, without the call. */
    seedPaperSize(size: PaperSize) {
      paperSize = size;
    },

    /** Signs the user out on the server: Better Auth's session answers null, the API 401. */
    endSession() {
      user = null;
    },

    /**
     * The session runs out after `calls` more calls behind Authorization: the next one answers 401
     * and Better Auth's session then answers null.
     */
    expireSessionAfter(callsLeft: number) {
      protectedCallsLeft = callsLeft;
    },

    /** The 500s the fake gave without an override asking, since the last check. */
    takeViolations: () => violations.splice(0),

    /** Empties the fake and drops every override: signed in as Ada, with nothing stored. */
    reset() {
      applications = [];
      rounds = [];
      skills = [];
      seededSkillTree = undefined;
      ownExercises = [];
      seededSkillExercises.clear();
      personas = [];
      archetypes = [];
      documents = [];
      versions = [];
      forks = [];
      suggestions = [];
      connectedApps = [];
      jobDescriptions = new Map();
      account = ADA;
      paperSize = 'letter';
      user = account;
      protectedCallsLeft = Number.POSITIVE_INFINITY;
      sessionNumber = 1;
      providers = [];
      reportCount = 0;
      overrides.clear();
      received.length = 0;
      calls.length = 0;
      violations.length = 0;
      failures.length = 0;
    },
  };
}

export type FakeApi = ReturnType<typeof createFakeApi>;

/**
 * A fake API for one test file: emptied before each test, with `fetch` pointing at it, and each
 * test failed afterwards if the fake broke the contract while answering it.
 */
export function setUpFakeApi() {
  const fake = createFakeApi();

  beforeEach(() => {
    fake.reset();
    vi.stubGlobal('fetch', fake.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();

    const [violation] = fake.takeViolations();

    if (violation) throw violation;
  });

  return fake;
}
