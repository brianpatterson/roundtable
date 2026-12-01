import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState, useSyncExternalStore } from 'react';
import type { Document, DocumentKind } from '@roundtable/contract';
import { api } from '../../shared/api';
import { createDrafts, type Drafts, type OpenOptions } from './draft';

// One `Drafts` per app (per QueryClient), so a save sent as an editor closed is still seen by the
// next page that opens the same Document.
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

/** A Draft for this editor, opened once on `initial`, and its state, which re-renders it. */
export function useDraft(initial: Document, options?: OpenOptions) {
  const drafts = useDrafts();
  const [draft] = useState(() => drafts.open(initial, options));
  const state = useSyncExternalStore(draft.subscribe, draft.getState);

  return { draft, state };
}
