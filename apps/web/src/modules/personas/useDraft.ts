import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import type { Document, DocumentKind, Fork } from '@roundtable/contract';
import { api } from '../../shared/api';
import { createDrafts, type Draft, type Drafts, type OpenOptions, type Saved } from './draft';
import { documentQueryKey } from './queries';

// One `Drafts` per app (per QueryClient), so a save sent as an editor closed is still seen by the
// next page that opens the same Document or Fork.
const appDrafts = new WeakMap<QueryClient, Drafts>();

/** The app's drafts (`draft.ts`), writing through the typed client and the browser's timers. */
export function useDrafts(): Drafts {
  const queryClient = useQueryClient();
  const existing = appDrafts.get(queryClient);

  if (existing) return existing;

  const drafts = createDrafts({ api, queryClient });

  appDrafts.set(queryClient, drafts);

  return drafts;
}

/** Whether a save of Persona `personaId`'s draft of `kind` is being sent. */
export function useDraftSaving(personaId: string, kind: DocumentKind) {
  const drafts = useDrafts();

  return useSyncExternalStore(drafts.subscribe, () => drafts.isSaving(personaId, kind));
}

/** Whether a save of Application `applicationId`'s Fork of `kind` is being sent. */
export function useForkSaving(applicationId: string, kind: DocumentKind) {
  const drafts = useDrafts();

  return useSyncExternalStore(drafts.subscribe, () => drafts.isForkSaving(applicationId, kind));
}

/**
 * Whose text `useLatestText` reads: Persona `personaId`'s draft of `kind`, or Application
 * `applicationId`'s Fork of `kind`, which applications caches under `queryKey` and reads with
 * `read` (rejecting when it's gone), as it opens a Draft of it.
 */
export type LatestTextSource =
  | { readonly of: 'draft'; readonly personaId: string; readonly kind: DocumentKind }
  | {
      readonly of: 'fork';
      readonly applicationId: string;
      readonly kind: DocumentKind;
      readonly queryKey: QueryKey;
      readonly read: () => Promise<Fork>;
    };

/** What `useLatestText` answers: the text that will be sent, or that it's loading, or failed. */
export type LatestText =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly text: string }
  | { readonly state: 'failed'; readonly error: Error };

/** What the last read answered, for the source it was made for. */
interface LastRead {
  readonly key: string;
  readonly text?: string;
  readonly error?: Error;
}

const sourceKey = (source: LatestTextSource) =>
  source.of === 'draft'
    ? `draft/${source.personaId}/${source.kind}`
    : `fork/${source.applicationId}/${source.kind}`;

/**
 * Whether `held` and `answer` are the same draft or Fork, so their revisions compare: a Persona's
 * draft of a kind is always the same one, but a Fork discarded and tailored again is another,
 * which starts again at revision 1.
 */
const sameSaved = (held: Saved, answer: Saved) =>
  !('id' in answer) || ('id' in held && held.id === answer.id);

/**
 * The text that will be sent of `source`, read from the API: when it mounts and whenever the window
 * gets focus, each time once any save on its way has landed (a Draft's, from any page), since the
 * cached copy is otherwise kept as it was read. What it reads goes in the same cache entry an
 * editor opens from. It answers loading until its first read since mounting has answered, then the
 * text, or failed with the error (a Fork that's gone is a failure). A later read keeps the last
 * text until it has answered, so a button that uses it never turns off under a click; if that read
 * fails, it answers failed. An answer older than the revision the cache holds of the same draft or
 * Fork is dropped, for the text held.
 */
export function useLatestText(source: LatestTextSource): LatestText {
  const queryClient = useQueryClient();
  const drafts = useDrafts();
  const key = sourceKey(source);

  const saving = useSyncExternalStore(drafts.subscribe, () =>
    source.of === 'draft'
      ? drafts.isSaving(source.personaId, source.kind)
      : drafts.isForkSaving(source.applicationId, source.kind),
  );

  // Reads asked for since mounting (the first, then one per focus), and the last answered.
  const [asked, setAsked] = useState(1);
  const answered = useRef({ key, count: 0 });
  const [last, setLast] = useState<LastRead>({ key });

  useEffect(() => {
    const again = () => setAsked((count) => count + 1);

    window.addEventListener('focus', again);

    return () => window.removeEventListener('focus', again);
  }, []);

  const read = useEffectEvent(async (): Promise<Saved> => {
    if (source.of === 'fork') return source.read();

    return api.getDocument(source.personaId, source.kind);
  });

  const cacheKey = useEffectEvent(() =>
    source.of === 'fork' ? source.queryKey : documentQueryKey(source.personaId, source.kind),
  );

  useEffect(() => {
    if (answered.current.key !== key) answered.current = { key, count: 0 };

    // A save on its way leaves the server ahead of any read now: this one waits for it to land.
    if (saving || answered.current.count >= asked) return;

    let current = true;
    const count = asked;

    read().then(
      (answer) => {
        if (!current) return;

        answered.current = { key, count };

        const entry = cacheKey();
        const held = queryClient.getQueryData<Saved | null>(entry);

        if (held && sameSaved(held, answer) && held.revision > answer.revision) {
          setLast({ key, text: held.text });

          return;
        }

        queryClient.setQueryData(entry, answer);
        setLast({ key, text: answer.text });
      },
      (error: Error) => {
        if (!current) return;

        answered.current = { key, count };
        setLast((was) => ({ key, text: was.key === key ? was.text : undefined, error }));
      },
    );

    return () => {
      current = false;
    };
  }, [key, asked, saving, queryClient]);

  if (last.key !== key) return { state: 'loading' };

  if (last.error) return { state: 'failed', error: last.error };

  return last.text === undefined ? { state: 'loading' } : { state: 'ready', text: last.text };
}

/** A Draft for this editor, opened once by `open`, and its state, which re-renders it. */
function useOpenedDraft<T extends Saved>(open: (drafts: Drafts) => Draft<T>) {
  const drafts = useDrafts();
  const [draft] = useState(() => open(drafts));
  const state = useSyncExternalStore(draft.subscribe, draft.getState);

  return { draft, state };
}

/** A Draft of a Document for this editor, opened once on `initial`, and its state. */
export function useDraft(initial: Document, options?: OpenOptions) {
  return useOpenedDraft((drafts) => drafts.open(initial, options));
}

/**
 * A Draft of a Fork for this editor, opened once on `initial` and cached under `queryKey` (its
 * module's key for it), and its state.
 */
export function useForkDraft(initial: Fork, queryKey: QueryKey, options?: OpenOptions) {
  return useOpenedDraft((drafts) => drafts.openFork(initial, queryKey, options));
}
