// Every write of a Document's draft or an Application's Fork (GLOSSARY.md: Autosave), in one place
// and free of React: the editor's autosave, Save version's and Compare's "save it now", Reload, and
// Copy to draft. It owns the save delay, one save at a time from the revision the last returned,
// the stop on `DraftChanged` (and on a Fork that was sent), and the cache entry of what it saves:
// `documentQueryKey` for a draft, the key its module gives for a Fork. The editor reaches it through
// `useDraft.ts`; tests drive it directly, with the in-memory API and a clock of their own.
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { Document, DocumentKind, Fork, PutDocument } from '@roundtable/contract';
import type { ApiClient } from '@roundtable/contract/client';
import { isUnauthorized } from '../../shared/api-errors';
import { isDraftChanged, isForkLocked } from './errors';
import { documentQueryKey } from './queries';

/** How long after the last edit the draft is saved. */
export const SAVE_DELAY_MS = 1000;

/** Runs `callback` once, `ms` from now, unless the function it returns is called first. */
export interface Clock {
  readonly after: (ms: number, callback: () => void) => () => void;
}

/** The browser's timers. */
export const realClock: Clock = {
  after: (ms, callback) => {
    const handle = setTimeout(callback, ms);

    return () => clearTimeout(handle);
  },
};

export interface DraftDependencies {
  readonly api: Pick<ApiClient, 'getDocument' | 'putDocument' | 'getFork' | 'putFork'>;
  /**
   * Holds each Document's draft under `documentQueryKey`, and each Fork under the key it was opened
   * with, which every write here keeps current.
   */
  readonly queryClient: QueryClient;
  readonly clock?: Clock;
}

/** Where the last save stands: being sent, landed with what the editor holds, or failed. */
export type SaveStatus = 'saving' | 'saved' | 'failed';

/** What an editor shows of its draft. */
export interface DraftState {
  /** What the editor holds, saved or not. */
  readonly text: string;
  /** Unset until a save starts, and again once the text moves on from what was saved. */
  readonly status: SaveStatus | undefined;
  /** A save was answered `DraftChanged`: nothing is saved until `reload`. */
  readonly changedElsewhere: boolean;
  /**
   * Why a save was refused for good (a Fork, or its Application, was sent): nothing more is saved.
   * Unset until then.
   */
  readonly locked?: Error;
}

/** One editor's draft of one Document, or of one Fork, from what it opened on. */
export interface Draft {
  readonly getState: () => DraftState;
  /** Calls `listener` whenever `getState` changes. Returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void;
  /** The user changed the text: it's saved `SAVE_DELAY_MS` after the last edit. */
  readonly edit: (text: string) => void;
  /** Saves what the editor holds at once, rather than after the pause, without waiting. */
  readonly flush: () => void;
  /**
   * Saves what the editor holds at once and waits for every save that follows from it, including
   * the edits made while it waits. True once the server holds what the editor does; false if a
   * save failed (`onSaveFailed` heard why), the draft changed elsewhere, or it's locked.
   */
  readonly saveNow: () => Promise<boolean>;
  /** Whether closing now would lose an edit: a save is being sent, or one is still to be. */
  readonly hasUnsavedChanges: () => boolean;
  /** Reads the latest draft, which replaces the edit here, and starts autosave again from it. */
  readonly reload: () => Promise<void>;
  /** What it saves is gone (a Fork was discarded): the pending edit is dropped, and nothing saved. */
  readonly discard: () => void;
}

export interface OpenOptions {
  /**
   * A save failed for any reason but `DraftChanged`, a lock or an ended session (`Unauthorized`,
   * which the shell handles through the mutation cache and which stops autosave); the next pause
   * tries again.
   */
  readonly onSaveFailed?: (error: Error) => void;
}

/** Every Document's draft and every Fork, as one app (one `QueryClient`) writes them. */
export interface Drafts {
  /** A Draft that starts from `document`, as the editor opening on it reads it. */
  readonly open: (document: Document, options?: OpenOptions) => Draft;
  /**
   * A Draft that starts from `fork`, cached under `queryKey`, the key its module reads it by. A
   * save answered `ForkSent` or `ApplicationSent` locks it.
   */
  readonly openFork: (fork: Fork, queryKey: QueryKey, options?: OpenOptions) => Draft;
  /**
   * Replaces Persona `personaId`'s draft of `kind` with `text` (Copy to draft), from the revision
   * it's at now; on `DraftChanged`, reads it again and tries once more. Rejects with why it failed.
   */
  readonly replace: (personaId: string, kind: DocumentKind, text: string) => Promise<Document>;
  /**
   * Whether a save of that draft is being sent, from any Draft, an editor closed since included.
   * Until it lands, the cached draft is at an older revision, and an editor opened from it would
   * take its own save for another tab's.
   */
  readonly isSaving: (personaId: string, kind: DocumentKind) => boolean;
  /** Whether a save of Application `applicationId`'s Fork of `kind` is being sent, as `isSaving`. */
  readonly isForkSaving: (applicationId: string, kind: DocumentKind) => boolean;
  /** Calls `listener` whenever `isSaving` or `isForkSaving` may have changed. Returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** What a save answers with: a Document or a Fork, each holding at least these. */
interface Saved {
  readonly text: string;
  readonly revision: number;
}

/** One thing a Draft saves: how it's named among the app's drafts, cached, read and written. */
interface Target<T extends Saved> {
  readonly key: string;
  readonly queryKey: QueryKey;
  readonly get: () => Promise<T>;
  readonly put: (payload: PutDocument) => Promise<T>;
  /** Whether a failed save means it can never be saved. */
  readonly locks: (error: Error) => boolean;
}

const documentKey = (personaId: string, kind: DocumentKind) => `document/${personaId}/${kind}`;

const forkKey = (applicationId: string, kind: DocumentKind) => `fork/${applicationId}/${kind}`;

export function createDrafts({ api, queryClient, clock = realClock }: DraftDependencies): Drafts {
  const sending = new Map<string, number>();
  const listeners = new Set<() => void>();

  const count = (key: string, by: number) => {
    // Stryker disable next-line ArithmeticOperator: only whether the count is zero is read, the same counted down as up
    const now = (sending.get(key) ?? 0) + by;

    if (now === 0) sending.delete(key);
    else sending.set(key, now);

    for (const listener of listeners) listener();
  };

  /**
   * The one way anything is written: counted while it's sent (from the moment it's asked for), sent
   * through `send`, and cached once it lands.
   */
  const put = async <T extends Saved>(
    target: Target<T>,
    payload: PutDocument,
    send: (write: () => Promise<T>) => Promise<T> = (write) => write(),
  ) => {
    count(target.key, 1);

    try {
      const saved = await send(() => target.put(payload));

      queryClient.setQueryData(target.queryKey, saved);

      return saved;
    } finally {
      count(target.key, -1);
    }
  };

  /**
   * Runs an autosave as a mutation of the app's cache, so the shell's MutationCache hears how it
   * failed, as it does every other write's: an Unauthorized returns to sign-in from there. Sent
   * whatever the browser thinks of the network, and never retried by the cache: the Draft decides.
   * `replace` doesn't need it: Copy to draft calls it from a mutation of its own.
   */
  const asMutation = <T>(send: () => Promise<T>) =>
    queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: send, networkMode: 'always', retry: false })
      .execute(undefined);

  const documentTarget = (personaId: string, kind: DocumentKind): Target<Document> => ({
    key: documentKey(personaId, kind),
    queryKey: documentQueryKey(personaId, kind),
    get: () => api.getDocument(personaId, kind),
    put: (payload) => api.putDocument(personaId, kind, payload),
    // Stryker disable next-line ArrowFunction: it's only read as a condition, where undefined is as false as false
    locks: () => false,
  });

  const openOn = <T extends Saved>(
    target: Target<T>,
    initial: T,
    { onSaveFailed }: OpenOptions = {},
  ): Draft => {
    // What the server holds, as far as this Draft knows,
    let saved = { text: initial.text, revision: initial.revision };
    // what the editor holds now,
    let latest = initial.text;
    // the save waiting for the pause,
    let cancelTimer = () => {};

    // whether a save is being sent, and whether another was asked for meanwhile,
    let busy = false;
    let again = false;
    // the save being sent, which settles (never rejects) once it's answered,
    let inFlight = Promise.resolve();
    // and whether autosave stopped: changed elsewhere, locked, discarded, or the session ended.
    let stopped = false;

    let state: DraftState = { text: initial.text, status: undefined, changedElsewhere: false };
    const subscribers = new Set<() => void>();

    const set = (changes: Partial<DraftState>) => {
      state = { ...state, ...changes };

      for (const subscriber of subscribers) subscriber();
    };

    /** Sends what the editor holds, unless the server has it already or autosave has stopped. */
    const save = () => {
      cancelTimer();

      if (stopped || latest === saved.text) return;

      // One save at a time, each from the revision the last one returned.
      if (busy) {
        again = true;

        return;
      }

      const sent = latest;

      busy = true;
      set({ status: 'saving' });

      inFlight = put(target, { text: sent, revision: saved.revision }, asMutation)
        .then(
          (answer) => {
            saved = { text: answer.text, revision: answer.revision };
            set({ status: latest === sent ? 'saved' : undefined });
          },
          (error: Error) => {
            if (isDraftChanged(error)) {
              stopped = true;
              set({ status: undefined, changedElsewhere: true });
            } else if (target.locks(error)) {
              stopped = true;
              set({ status: undefined, locked: error });
            } else if (isUnauthorized(error)) {
              // The shell heard it through the mutation cache and returns to sign-in; a retry
              // can't bring the session back, and the page has nothing of its own to say.
              stopped = true;
              set({ status: undefined });
            } else {
              onSaveFailed?.(error);
              set({ status: 'failed' });
            }
          },
        )
        .finally(() => {
          busy = false;

          if (again) {
            again = false;
            save();
          }
        });
    };

    return {
      getState: () => state,

      subscribe: (subscriber) => {
        subscribers.add(subscriber);

        return () => subscribers.delete(subscriber);
      },

      edit: (text) => {
        latest = text;
        cancelTimer();

        if (!stopped) cancelTimer = clock.after(SAVE_DELAY_MS, save);

        set({ text, status: undefined });
      },

      flush: save,

      saveNow: async () => {
        let revision: number;

        // Each round sends what the editor holds; a round that saved nothing means a save failed.
        do {
          revision = saved.revision;
          save();

          while (busy) await inFlight;
        } while (!stopped && latest !== saved.text && saved.revision !== revision);

        return !stopped && latest === saved.text;
      },

      hasUnsavedChanges: () => busy || latest !== saved.text,

      reload: async () => {
        const answer = await target.get();

        cancelTimer();
        saved = { text: answer.text, revision: answer.revision };
        latest = answer.text;
        again = false;
        stopped = false;
        queryClient.setQueryData(target.queryKey, answer);
        set({ text: answer.text, status: undefined, changedElsewhere: false, locked: undefined });
      },

      discard: () => {
        // Stryker disable next-line CallExpression: a pause left running finds autosave stopped, so sends nothing, and reload cancels it
        cancelTimer();
        stopped = true;
        // Stryker disable next-line BooleanLiteral: a save asked for again finds autosave stopped, and reload clears it
        again = false;
        latest = saved.text;
      },
    };
  };

  const open = (initial: Document, options?: OpenOptions) =>
    openOn(documentTarget(initial.personaId, initial.kind), initial, options);

  const openFork = (initial: Fork, queryKey: QueryKey, options?: OpenOptions) => {
    const { applicationId, kind } = initial;

    const target: Target<Fork> = {
      key: forkKey(applicationId, kind),
      queryKey,
      get: () => api.getFork(applicationId, kind),
      put: (payload) => api.putFork(applicationId, kind, payload),
      locks: isForkLocked,
    };

    return openOn(target, initial, options);
  };

  const replace = async (personaId: string, kind: DocumentKind, text: string) => {
    const target = documentTarget(personaId, kind);

    const attempt = async () => {
      const { revision } = await target.get();

      return put(target, { text, revision });
    };

    // A save from another tab between the read and the write: read again and try once more.
    return attempt().catch((error: Error) => {
      if (isDraftChanged(error)) return attempt();

      throw error;
    });
  };

  return {
    open,
    openFork,
    replace,
    isSaving: (personaId, kind) => sending.has(documentKey(personaId, kind)),
    isForkSaving: (applicationId, kind) => sending.has(forkKey(applicationId, kind)),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
