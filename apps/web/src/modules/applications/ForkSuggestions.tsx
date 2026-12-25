import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApplicationDocument, Fork } from '@roundtable/contract';
import { Alert, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { useForkDraft, useForkSaving } from '../personas';
import { isApplicationNotFound, isForkNotFound } from './errors';
import { applicationDocumentsQueryKey, forkQueryKey, useFork } from './queries';
import styles from './SuggestionsPanel.module.css';
import { SuggestionsPanel } from './SuggestionsPanel';

/** A Document the list says is a Fork. */
export type ForkDocument = Extract<ApplicationDocument, { source: 'fork' }>;

/**
 * The Suggestions panel of the Fork the Documents list names (`document`), on the application's
 * page, deciding through a Draft of the Fork with no editor (`useForkDraft`, ADR-0127).
 *
 * `useFork` never asks again by itself, so this asks for the Fork once the list names it, after
 * any save of it still on its way from the Fork's page (only before the cards first show: a
 * decision's own save never hides them). It asks again, once for each new value of the list, when
 * the list names another Fork or a later `updatedAt` than the Fork held, and drops an answer older
 * than the revision held. A new Draft opens only for another Fork or a text that differs from the
 * Draft's, and never while a decision is being sent, so an Accept keeps the cards and focus.
 */
export function ForkSuggestions({
  applicationId,
  document,
  named,
  headingLevel,
  focusHeading,
}: {
  readonly applicationId: string;
  readonly document: ForkDocument;
  readonly named?: boolean;
  readonly headingLevel: 3 | 4;
  readonly focusHeading: () => void;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const { kind } = document;
  const saving = useForkSaving(applicationId, kind);
  const [shown, setShown] = useState(false);
  const waiting = saving && !shown;
  const fork = useFork(applicationId, kind, !waiting);
  const held = fork.data;
  const asked = useRef<string>(undefined);
  const listed = document.fork;
  const listedKey = `${listed.id}@${listed.updatedAt.getTime()}`;

  // There's no Fork after all (discarded elsewhere): the list says what the Application sends now.
  const gone = held === null;

  useEffect(() => {
    if (!gone) return;

    void queryClient.invalidateQueries({
      queryKey: applicationDocumentsQueryKey(applicationId),
      // Stryker disable next-line BooleanLiteral: no query key extends the Documents', so a prefix match refreshes the same one
      exact: true,
    });
  }, [gone, applicationId, queryClient]);

  // The list moved past the Fork held (another tab, Claude, the Fork's page): ask for it again.
  useEffect(() => {
    if (!held || asked.current === listedKey) return;

    if (held.id === listed.id && listed.updatedAt.getTime() <= held.updatedAt.getTime()) return;

    asked.current = listedKey;

    const key = forkQueryKey(applicationId, kind);

    api.getFork(applicationId, kind).then(
      (answer) => {
        const now = queryClient.getQueryData<Fork | null>(key);

        // An answer from before a write that landed meanwhile says less than what's held.
        if (now && now.id === answer.id && now.revision > answer.revision) return;

        queryClient.setQueryData(key, answer);
      },
      (error: Error) => {
        // Gone meanwhile: the list says what the Application sends now.
        if (isForkNotFound(error) || isApplicationNotFound(error)) {
          void queryClient.invalidateQueries({
            queryKey: applicationDocumentsQueryKey(applicationId),
            // Stryker disable next-line BooleanLiteral: no query key extends the Documents', so a prefix match refreshes the same one
            exact: true,
          });
        }
      },
    );
  }, [held, listed, listedKey, applicationId, kind, queryClient]);

  const ready = !waiting && Boolean(held);

  // The cards have shown: saves from now on are decisions', which never hide them. Marked a task
  // after they show, since an editor closing as this page opens (the Fork's page, left for this
  // one) sends its save only in its cleanup, after this page's first render: that save is waited
  // for too.
  useEffect(() => {
    if (!ready || shown) return;

    const timer = setTimeout(() => setShown(true));

    return () => clearTimeout(timer);
  }, [ready, shown]);

  if (fork.error) return <Alert tone="error">{errorText(fork.error)}</Alert>;

  if (!ready || !held) return <p className={styles.line}>{t('common.loading')}</p>;

  return (
    <DraftHolder
      applicationId={applicationId}
      fork={held}
      named={named}
      headingLevel={headingLevel}
      focusHeading={focusHeading}
    />
  );
}

/**
 * Opens a Draft on the Fork held, and a new one (with a new panel) when what's held is another
 * Fork, or a text the Draft doesn't hold, once no decision is being sent.
 */
function DraftHolder({
  fork,
  ...props
}: {
  readonly applicationId: string;
  readonly fork: Fork;
  readonly named?: boolean;
  readonly headingLevel: 3 | 4;
  readonly focusHeading: () => void;
}) {
  const [opened, setOpened] = useState({ fork, generation: 0 });

  return (
    <DraftedPanel
      key={`${opened.fork.id}/${opened.generation}`}
      {...props}
      initial={opened.fork}
      held={fork}
      onStale={() => setOpened((was) => ({ fork, generation: was.generation + 1 }))}
    />
  );
}

function DraftedPanel({
  applicationId,
  initial,
  held,
  named,
  headingLevel,
  focusHeading,
  onStale,
}: {
  readonly applicationId: string;
  readonly initial: Fork;
  readonly held: Fork;
  readonly named?: boolean;
  readonly headingLevel: 3 | 4;
  readonly focusHeading: () => void;
  readonly onStale: () => void;
}) {
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const [deciding, setDeciding] = useState(false);

  const { draft, state } = useForkDraft(initial, forkQueryKey(applicationId, initial.kind), {
    onSaveFailed: (error) => showSnackbar(errorText(error)),
  });

  const stale = !deciding && !state.writing && (held.id !== initial.id || held.text !== state.text);

  useEffect(() => {
    if (stale) onStale();
  }, [stale, onStale]);

  return (
    <SuggestionsPanel
      applicationId={applicationId}
      kind={initial.kind}
      named={named}
      headingLevel={headingLevel}
      text={state.text}
      locked={state.locked !== undefined}
      draft={draft}
      focusHeading={focusHeading}
      onDecidingChange={setDeciding}
    />
  );
}
