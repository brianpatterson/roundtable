// The web app's API client (ADR-0022 step 5): generated from the contract (`../index.ts`), so
// every call, payload and response is typed by it, and request bodies are checked before sending.
// TanStack Query wants Promises, so this is where Effect ends on the web side: each call runs to a
// Promise that resolves with the decoded response or rejects with an ApiError.
//
// It lives here rather than in apps/web so the API tests can run it against the real server
// (apps/api/test/client.test.ts) without a browser.
import { Effect } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { HttpApiClient } from 'effect/http-api';
import {
  RoundtableApi,
  type AcceptAllSuggestions,
  type AcceptSuggestion,
  type CreateApplication,
  type CreateExercise,
  type CreatePersona,
  type CreatePrepTask,
  type CreateReport,
  type CreateRound,
  type CreateSkill,
  type CreateVersion,
  type DocumentKind,
  type HidePersonaSkill,
  type ImportDocument,
  type PutDocument,
  type PutJobDescription,
  type RoundOutcome,
  type RoundRating,
  type RoundSchedule,
  type SetPersonaArchetypes,
  type ThemeChoice,
  type UpdateApplication,
  type UpdateExercise,
  type UpdatePersona,
  type UpdatePreferences,
  type UpdatePrepTask,
  type UpdateRound,
  type UpdateSkill,
} from '../index.js';
import { toApiError } from './errors.js';

export {
  ApiError,
  errorKeys,
  type ApiErrorOptions,
  type ErrorKey,
  type ErrorValues,
} from './errors.js';

export interface ApiClientOptions {
  /** Where the API is. The web app passes its own origin; paths already start with /api. */
  readonly baseUrl: string;
  /** Replaces the global fetch, e.g. to call a server in-process from tests. */
  readonly fetch?: typeof globalThis.fetch;
}

type Client = HttpApiClient.ForApi<typeof RoundtableApi>;

export function makeApiClient(options: ApiClientOptions) {
  const run = <A, E>(call: (client: Client) => Effect.Effect<A, E>): Promise<A> =>
    Effect.runPromise(
      HttpApiClient.make(RoundtableApi, { baseUrl: options.baseUrl }).pipe(
        Effect.flatMap(call),
        Effect.mapError(toApiError),
        Effect.catchDefect((defect) => Effect.fail(toApiError(defect))),
        Effect.provide(FetchHttpClient.layer),
        options.fetch ? Effect.provideService(FetchHttpClient.Fetch, options.fetch) : (e) => e,
      ),
    );

  return {
    authConfig: () => run((client) => client.identity.authConfig()),
    setTheme: (payload: ThemeChoice) => run((client) => client.me.setTheme({ payload })),
    getPreferences: () => run((client) => client.me.getPreferences()),
    updatePreferences: (payload: UpdatePreferences) =>
      run((client) => client.me.updatePreferences({ payload })),
    listConnectedApps: () => run((client) => client.me.listConnectedApps()),
    disconnectApp: (id: string) => run((client) => client.me.disconnectApp({ params: { id } })),
    listApplications: () => run((client) => client.applications.list()),
    getApplication: (id: string) => run((client) => client.applications.get({ params: { id } })),
    createApplication: (payload: CreateApplication) =>
      run((client) => client.applications.create({ payload })),
    updateApplication: (id: string, payload: UpdateApplication) =>
      run((client) => client.applications.update({ params: { id }, payload })),
    deleteApplication: (id: string) =>
      run((client) => client.applications.delete({ params: { id } })),
    listRounds: (applicationId: string) =>
      run((client) => client.applications.listRounds({ params: { id: applicationId } })),
    createRound: (applicationId: string, payload: CreateRound) =>
      run((client) => client.applications.createRound({ params: { id: applicationId }, payload })),
    updateRound: (applicationId: string, roundId: string, payload: UpdateRound) =>
      run((client) =>
        client.applications.updateRound({ params: { id: applicationId, roundId }, payload }),
      ),
    scheduleRound: (applicationId: string, roundId: string, payload: RoundSchedule) =>
      run((client) =>
        client.applications.scheduleRound({ params: { id: applicationId, roundId }, payload }),
      ),
    rateRound: (applicationId: string, roundId: string, payload: RoundRating) =>
      run((client) =>
        client.applications.rateRound({ params: { id: applicationId, roundId }, payload }),
      ),
    setRoundOutcome: (applicationId: string, roundId: string, payload: RoundOutcome) =>
      run((client) =>
        client.applications.setRoundOutcome({ params: { id: applicationId, roundId }, payload }),
      ),
    deleteRound: (applicationId: string, roundId: string) =>
      run((client) => client.applications.deleteRound({ params: { id: applicationId, roundId } })),
    addTag: (applicationId: string, roundId: string, tag: string) =>
      run((client) =>
        client.applications.addTag({ params: { id: applicationId, roundId }, payload: { tag } }),
      ),
    removeTag: (applicationId: string, roundId: string, tag: string) =>
      run((client) =>
        client.applications.removeTag({ params: { id: applicationId, roundId }, query: { tag } }),
      ),
    /** Sets a Round's Prep notes; blank or null clears them. */
    setPrepNotes: (applicationId: string, roundId: string, notes: string | null) =>
      run((client) =>
        client.applications.setPrepNotes({
          params: { id: applicationId, roundId },
          payload: { notes },
        }),
      ),
    addPrepTask: (applicationId: string, roundId: string, payload: CreatePrepTask) =>
      run((client) =>
        client.applications.addPrepTask({ params: { id: applicationId, roundId }, payload }),
      ),
    updatePrepTask: (
      applicationId: string,
      roundId: string,
      taskId: string,
      payload: UpdatePrepTask,
    ) =>
      run((client) =>
        client.applications.updatePrepTask({
          params: { id: applicationId, roundId, taskId },
          payload,
        }),
      ),
    deletePrepTask: (applicationId: string, roundId: string, taskId: string) =>
      run((client) =>
        client.applications.deletePrepTask({ params: { id: applicationId, roundId, taskId } }),
      ),
    /** The upcoming Rounds across open Applications, with today in `timeZone` (UTC without). */
    agenda: (timeZone?: string) =>
      run((client) => client.agenda.list({ query: timeZone === undefined ? {} : { timeZone } })),
    /** Every Skill of the user's, subskills and archived ones included, by name ignoring case. */
    listSkills: () => run((client) => client.skills.list()),
    /** The Skill tree (ADR-0138): every Skill the user can name, each with its subskills. */
    getSkillTree: () => run((client) => client.skills.tree()),
    /** Adds a Skill: a subskill of the Skill `parentId`, or top-level without one. */
    createSkill: (payload: CreateSkill) => run((client) => client.skills.create({ payload })),
    /**
     * Renames, archives (`archived: true`) or restores (`archived: false`) a Skill, or matches it
     * to the inherited Skill `standsFor` (null undoes it).
     */
    updateSkill: (id: string, payload: UpdateSkill) =>
      run((client) => client.skills.update({ params: { id }, payload })),
    /**
     * The Exercises of a Skill, by either id of its node, and its subskills', or of a subskill
     * alone: the inherited ones first, then the user's own, archived ones included, with the
     * credits its page shows.
     */
    listSkillExercises: (skillId: string) =>
      run((client) => client.exercises.listForSkill({ params: { id: skillId } })),
    /** Adds an Exercise of the user's own, for 1 to 3 Skills or subskills. */
    createExercise: (payload: CreateExercise) =>
      run((client) => client.exercises.create({ payload })),
    /**
     * Changes one of the user's own Exercises, archives (`archived: true`) or restores
     * (`archived: false`) it; a null link or note clears it.
     */
    updateExercise: (id: string, payload: UpdateExercise) =>
      run((client) => client.exercises.update({ params: { id }, payload })),
    /** Every Persona of the user's, archived ones included, by name ignoring case. */
    listPersonas: () => run((client) => client.personas.list()),
    createPersona: (payload: CreatePersona) => run((client) => client.personas.create({ payload })),
    /** Renames, archives (`archived: true`) or restores (`archived: false`) a Persona. */
    updatePersona: (id: string, payload: UpdatePersona) =>
      run((client) => client.personas.update({ params: { id }, payload })),
    addPersonaSkill: (id: string, skillId: string) =>
      run((client) => client.personas.addSkill({ params: { id }, payload: { skillId } })),
    removePersonaSkill: (id: string, skillId: string) =>
      run((client) => client.personas.removeSkill({ params: { id, skillId } })),
    /** The Archetypes, in the files' order, retired ones included. */
    listArchetypes: () => run((client) => client.archetypes.list()),
    /**
     * Replaces the Archetypes a Persona is based on; one that would make the user's own subskills
     * unavailable is `LosesOwnItems` until it's sent with `confirmed: true`.
     */
    setPersonaArchetypes: (id: string, payload: SetPersonaArchetypes) =>
      run((client) => client.personas.setArchetypes({ params: { id }, payload })),
    /** Hides an inherited Skill or subskill from a Persona, as `setPersonaArchetypes` confirms. */
    hidePersonaSkill: (id: string, skillId: string, payload: HidePersonaSkill = {}) =>
      run((client) => client.personas.hideSkill({ params: { id, skillId }, payload })),
    /** Shows an inherited Skill or subskill a Persona hid; one it doesn't hide is a no-op. */
    showPersonaSkill: (id: string, skillId: string) =>
      run((client) => client.personas.showSkill({ params: { id, skillId } })),
    /** A Persona's Document of `kind`: the empty draft at revision 0 if never saved. */
    getDocument: (personaId: string, kind: DocumentKind) =>
      run((client) => client.documents.get({ params: { id: personaId, kind } })),
    /** Saves the draft from `payload.revision`; a save made since elsewhere is `DraftChanged`. */
    putDocument: (personaId: string, kind: DocumentKind, payload: PutDocument) =>
      run((client) => client.documents.put({ params: { id: personaId, kind }, payload })),
    /**
     * Imports a file's text into the draft: freezes the draft as a Version labeled
     * `payload.label`, then saves `payload.text` from `payload.revision`, whole or not at all.
     * Answers the saved draft and the Version (null when the draft was empty). A save made since
     * elsewhere is `DraftChanged`; a new Version past the limit is `TooManyVersions`.
     */
    importDocument: (personaId: string, kind: DocumentKind, payload: ImportDocument) =>
      run((client) => client.documents.importDraft({ params: { id: personaId, kind }, payload })),
    /**
     * Freezes the Document's draft as its next Version, or answers with the latest one if the
     * draft hasn't changed since; an empty draft is `DocumentEmpty`.
     */
    createVersion: (personaId: string, kind: DocumentKind, payload: CreateVersion) =>
      run((client) => client.documents.createVersion({ params: { id: personaId, kind }, payload })),
    /** The Document's Versions, newest first, without their text. */
    listVersions: (personaId: string, kind: DocumentKind) =>
      run((client) => client.documents.listVersions({ params: { id: personaId, kind } })),
    /** One of the user's Versions, with its text. */
    getVersion: (id: string) => run((client) => client.versions.get({ params: { id } })),
    /**
     * What an Application sends, or sent, of each kind of Document: its Fork, its Persona's draft,
     * the Version it recorded, or none (ADR-0092).
     */
    listApplicationDocuments: (applicationId: string) =>
      run((client) => client.applications.listDocuments({ params: { id: applicationId } })),
    /** An Application's Job description: its text, or null for none. */
    getJobDescription: (applicationId: string) =>
      run((client) => client.applications.getJobDescription({ params: { id: applicationId } })),
    /** Replaces an Application's Job description, trimmed; empty clears it. */
    putJobDescription: (applicationId: string, payload: PutJobDescription) =>
      run((client) =>
        client.applications.putJobDescription({ params: { id: applicationId }, payload }),
      ),
    /**
     * Tailors a saved Application's Fork of `kind` from its Persona's draft, frozen first; one it
     * has already is answered as it is.
     */
    tailorFork: (applicationId: string, kind: DocumentKind) =>
      run((client) => client.applications.tailorFork({ params: { id: applicationId, kind } })),
    /** An Application's Fork of `kind`; one it doesn't have is `ForkNotFound`. */
    getFork: (applicationId: string, kind: DocumentKind) =>
      run((client) => client.applications.getFork({ params: { id: applicationId, kind } })),
    /**
     * Saves the Fork from `payload.revision`, as a Document's draft: a save made since elsewhere is
     * `DraftChanged`, and a sent one `ForkSent` or `ApplicationSent`.
     */
    putFork: (applicationId: string, kind: DocumentKind, payload: PutDocument) =>
      run((client) =>
        client.applications.putFork({ params: { id: applicationId, kind }, payload }),
      ),
    /** Discards the Fork; the Version it came from stays. */
    discardFork: (applicationId: string, kind: DocumentKind) =>
      run((client) => client.applications.discardFork({ params: { id: applicationId, kind } })),
    /** The Fork's pending Suggestions, in Suggestion order; none on a sent one. */
    listSuggestions: (applicationId: string, kind: DocumentKind) =>
      run((client) => client.applications.listSuggestions({ params: { id: applicationId, kind } })),
    /**
     * Accepts a Suggestion against the Fork's `payload.revision` and answers the Fork at the next
     * one: a save made since is `DraftChanged`, a passage that no longer fits
     * `SuggestionNoLongerFits`.
     */
    acceptSuggestion: (
      applicationId: string,
      kind: DocumentKind,
      suggestionId: string,
      payload: AcceptSuggestion,
    ) =>
      run((client) =>
        client.applications.acceptSuggestion({
          params: { id: applicationId, kind, suggestionId },
          payload,
        }),
      ),
    /**
     * Accept all of the pending Suggestions in `payload.ids` that `planAcceptAll` takes, as one
     * revision; answers the Fork and the ids accepted and skipped.
     */
    acceptAllSuggestions: (
      applicationId: string,
      kind: DocumentKind,
      payload: AcceptAllSuggestions,
    ) =>
      run((client) =>
        client.applications.acceptAllSuggestions({ params: { id: applicationId, kind }, payload }),
      ),
    /** Dismisses a Suggestion; the Fork doesn't change. */
    dismissSuggestion: (applicationId: string, kind: DocumentKind, suggestionId: string) =>
      run((client) =>
        client.applications.dismissSuggestion({
          params: { id: applicationId, kind, suggestionId },
        }),
      ),
    createReport: (payload: CreateReport) =>
      run((client) => client.support.createReport({ payload })),
  };
}

export type ApiClient = ReturnType<typeof makeApiClient>;
