import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useState, useSyncExternalStore } from 'react';
import type { Document, DocumentKind, Fork } from '@roundtable/contract';
import { api } from '../../shared/api';
import { createDrafts, type Draft, type Drafts, type OpenOptions, type Saved } from './draft';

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
