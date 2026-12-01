// Every write of a Document's draft (GLOSSARY.md: Autosave), in one place and free of React: the
// editor's autosave, Save version's "save it now", Reload, and Copy to draft. It owns the save
// delay, one save at a time from the revision the last returned, the stop on `DraftChanged`, and
// the `documentQueryKey` cache entry. The editor reaches it through `useDraft.ts`; tests drive it
// directly, with the in-memory API and a clock of their own.
import type { QueryClient } from '@tanstack/react-query';
import type { Document, DocumentKind } from '@roundtable/contract';
import type { ApiClient } from '@roundtable/contract/client';
import { isDraftChanged } from './errors';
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
  readonly api: Pick<ApiClient, 'getDocument' | 'putDocument'>;
  /** Holds each Document's draft under `documentQueryKey`, which every write here keeps current. */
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
}

/** One editor's draft of one Document, from the Document it opened on. */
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
   * save failed (`onSaveFailed` heard why) or the draft changed elsewhere.
   */
  readonly saveNow: () => Promise<boolean>;
  /** Whether closing now would lose an edit: a save is being sent, or one is still to be. */
  readonly hasUnsavedChanges: () => boolean;
  /** Reads the latest draft, which replaces the edit here, and starts autosave again from it. */
  readonly reload: () => Promise<void>;
}

export interface OpenOptions {
  /** A save failed for any reason but `DraftChanged`; the next pause tries again. */
  readonly onSaveFailed?: (error: Error) => void;
}

/** Every Document's draft, as one app (one `QueryClient`) writes it. */
export interface Drafts {
  /** A Draft that starts from `document`, as the editor opening on it reads it. */
  readonly open: (document: Document, options?: OpenOptions) => Draft;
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
  /** Calls `listener` whenever `isSaving` may have changed. Returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void;
}

export function createDrafts({ api, queryClient, clock = realClock }: DraftDependencies): Drafts {
  const sending = new Map<string, number>();
  const listeners = new Set<() => void>();
  const keyOf = (personaId: string, kind: DocumentKind) => `${personaId}/${kind}`;

  const count = (key: string, by: number) => {
    const now = (sending.get(key) ?? 0) + by;

    if (now === 0) sending.delete(key);
    else sending.set(key, now);

    for (const listener of listeners) listener();
  };

  const keep = (document: Document) =>
    queryClient.setQueryData(documentQueryKey(document.personaId, document.kind), document);

  /** The one way a draft is written: counted while it's sent, and cached once it lands. */
  const put = async (
    personaId: string,
    kind: DocumentKind,
    payload: { text: string; revision: number },
  ) => {
    const key = keyOf(personaId, kind);

    count(key, 1);

    try {
      const document = await api.putDocument(personaId, kind, payload);

      keep(document);

      return document;
    } finally {
      count(key, -1);
    }
  };

  const open = (initial: Document, { onSaveFailed }: OpenOptions = {}): Draft => {
    const { personaId, kind } = initial;
    // The draft as the server holds it, as far as this Draft knows,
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
    // and whether autosave stopped because the draft changed elsewhere.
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

      inFlight = put(personaId, kind, { text: sent, revision: saved.revision })
        .then(
          (document) => {
            saved = { text: document.text, revision: document.revision };
            set({ status: latest === sent ? 'saved' : undefined });
          },
          (error: Error) => {
            if (isDraftChanged(error)) {
              stopped = true;
              set({ status: undefined, changedElsewhere: true });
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
        const document = await api.getDocument(personaId, kind);

        cancelTimer();
        saved = { text: document.text, revision: document.revision };
        latest = document.text;
        again = false;
        stopped = false;
        keep(document);
        set({ text: document.text, status: undefined, changedElsewhere: false });
      },
    };
  };

  const replace = async (personaId: string, kind: DocumentKind, text: string) => {
    const attempt = async () => {
      const { revision } = await api.getDocument(personaId, kind);

      return put(personaId, kind, { text, revision });
    };

    // A save from another tab between the read and the write: read again and try once more.
    return attempt().catch((error: Error) => {
      if (isDraftChanged(error)) return attempt();

      throw error;
    });
  };

  return {
    open,
    replace,
    isSaving: (personaId, kind) => sending.has(keyOf(personaId, kind)),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
