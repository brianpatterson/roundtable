import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Trans, useTranslation } from 'react-i18next';
import {
  fitsOnce,
  planAcceptAll,
  type DocumentKind,
  type Fork,
  type Suggestion,
} from '@roundtable/contract';
import { Button, Checkbox, Chip, Surface, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { isUnauthorized } from '../../shared/api-errors';
import { useErrorText } from '../../shared/i18n';
import { ConnectClaudeLink } from '../identity';
import { useDocumentNames, type Draft, type Written } from '../personas';
import {
  applicationDocumentsQueryKey,
  suggestionsQueryKey,
  useJobDescription,
  useSuggestions,
} from './queries';
import styles from './SuggestionsPanel.module.css';

/** What the user decided: one Suggestion accepted or dismissed, or Accept all. */
type Decision =
  | { readonly kind: 'accept'; readonly suggestion: Suggestion }
  | { readonly kind: 'dismiss'; readonly suggestion: Suggestion }
  | { readonly kind: 'acceptAll'; readonly includeNewClaims: boolean };

/** Where focus goes once a decision is over: Accept all's falls back to the first card's. */
type FocusTarget =
  | { readonly on: 'card'; readonly id: string }
  | { readonly on: 'acceptAll'; readonly firstCard: string }
  | { readonly on: 'heading' };

/** The decision, with the cards shown when it was made, which is what focus moves among. */
interface Decided {
  readonly decision: Decision;
  readonly shown: readonly Suggestion[];
}

/** What the decision came to: not sent (the save before it failed), or sent. */
type Outcome = 'unsaved' | 'sent';

/**
 * Where focus goes after `decision` among `shown`, now that `next` are pending: the decided card's
 * next card still there (or the previous, after the last), else Accept all; the page's heading once
 * there are none. A card still there after a failure keeps it.
 */
function focusAfter(
  decision: Decision,
  shown: readonly Suggestion[],
  next: readonly Suggestion[],
): FocusTarget {
  const [first] = next;

  if (!first) return { on: 'heading' };

  const acceptAll = { on: 'acceptAll', firstCard: first.id } as const;

  if (decision.kind === 'acceptAll') return acceptAll;

  const pending = new Set(next.map((s) => s.id));
  const at = shown.findIndex((s) => s.id === decision.suggestion.id);

  const card =
    shown.slice(at).find((s) => pending.has(s.id)) ??
    // Stryker disable next-line MethodExpression: none from `at` on is pending here, so the last pending one of all is the last before it
    shown.slice(0, at).findLast((s) => pending.has(s.id));

  return card ? { on: 'card', id: card.id } : acceptAll;
}

/**
 * The Suggestions (GLOSSARY.md, ADR-0124) of an editable Fork, above its editor: collapsed under
 * "Suggestions (N)", each card shows its change, why, what of the posting it echoes, and Accept
 * and Dismiss (only Dismiss once its passage no longer fits the editor's `text`); Accept all and
 * the Job description sit above and below them. Once they've loaded and there are none, it says
 * what to ask Claude instead, with a link to where to connect it. Nothing shows while they're
 * loading or failed, or once the Draft is `locked`.
 *
 * An Accept or Accept all goes through the editor's Draft (`draft.write`), which makes the editor
 * read-only, saves it first (stopping if that fails), sends the decision from the revision that
 * save left and shows the Fork it answers, so nothing typed meanwhile is lost. A Dismiss changes no
 * text, so it only saves first. All Suggestion text is shown as text, never as Markdown: a model
 * wrote it from a pasted posting.
 */
export function SuggestionsPanel({
  applicationId,
  company,
  kind,
  text,
  locked,
  draft,
  focusHeading,
}: {
  readonly applicationId: string;
  /** The Application's company, which the empty state's example request names. */
  readonly company: string;
  readonly kind: DocumentKind;
  /** What the editor holds now, saved or not: what each card fits, and Accept all counts, against. */
  readonly text: string;
  /** The Draft saves nothing more (the Fork was sent elsewhere): no panel. */
  readonly locked: boolean;
  /** The editor's Draft of the Fork, which every decision saves first. */
  readonly draft: Pick<Draft<Fork>, 'saveNow' | 'write'>;
  /** Sends focus to the page's heading, for when the panel goes. */
  readonly focusHeading: () => void;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const queryClient = useQueryClient();
  const headingId = useId();
  const contentId = useId();
  const suggestions = useSuggestions(applicationId, kind);
  const [open, setOpen] = useState(false);
  const [includeNewClaims, setIncludeNewClaims] = useState(false);
  // A decision is in flight: every decision waits for it.
  const [deciding, setDeciding] = useState(false);
  const acceptAllRef = useRef<HTMLButtonElement>(null);
  const firstActions = useRef(new Map<string, HTMLButtonElement>());

  const focus = (target: FocusTarget) => {
    const acceptAll = acceptAllRef.current;

    if (target.on === 'heading') focusHeading();
    else if (target.on === 'card') firstActions.current.get(target.id)?.focus();
    else if (acceptAll && !acceptAll.disabled) acceptAll.focus();
    // Accept all takes nothing now: the first card's first action instead.
    else firstActions.current.get(target.firstCard)?.focus();
  };

  /** What a write came to, once the Draft has shown it: a refusal for a changed text is said. */
  const outcomeOf = (written: Written<unknown>): Outcome => {
    if (written.outcome === 'unsaved') return 'unsaved';

    if (written.outcome === 'changed') showSnackbar(t('suggestionsPanel.textChanged'), 'status');

    return 'sent';
  };

  /** Sends `decision` once the editor's text is saved, and says what Accept all did. */
  const send = async ({ decision, shown }: Decided): Promise<Outcome> => {
    if (decision.kind === 'dismiss') {
      if (!(await draft.saveNow())) return 'unsaved';

      await api.dismissSuggestion(applicationId, kind, decision.suggestion.id);

      return 'sent';
    }

    if (decision.kind === 'accept') {
      const written = await draft.write(
        (revision) =>
          api.acceptSuggestion(applicationId, kind, decision.suggestion.id, { revision }),
        (fork) => fork,
      );

      return outcomeOf(written);
    }

    const written = await draft.write(
      (revision) =>
        api.acceptAllSuggestions(applicationId, kind, {
          revision,
          ids: shown.map((s) => s.id),
          includeNewClaims: decision.includeNewClaims,
        }),
      (answer) => answer.fork,
    );

    if (written.outcome === 'written') {
      const { accepted, skipped } = written.answer;

      // Ids gone meanwhile are in neither list, so what's left is what was skipped.
      showSnackbar(
        skipped.length === 0
          ? t('suggestionsPanel.accepted', { count: accepted.length })
          : t('suggestionsPanel.acceptedAndLeft', {
              accepted: accepted.length,
              left: skipped.length,
            }),
        'status',
      );
    }

    return outcomeOf(written);
  };

  /** A card that went stale meanwhile goes, as does a count on the Application's page. */
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: suggestionsQueryKey(applicationId, kind),
        // Stryker disable next-line BooleanLiteral: no query key extends the Suggestions', so a prefix match refreshes the same one
        exact: true,
      }),
      queryClient.invalidateQueries({
        queryKey: applicationDocumentsQueryKey(applicationId),
        // Stryker disable next-line BooleanLiteral: no query key extends the Documents', so a prefix match refreshes the same one
        exact: true,
      }),
    ]);

  const decide = useMutation({
    mutationFn: async (decided: Decided): Promise<Outcome> => {
      let outcome: Outcome;

      // Whatever a sent decision came to, the Suggestions are asked again.
      try {
        outcome = await send(decided);
      } catch (error) {
        await refresh();
        throw error;
      }

      if (outcome === 'sent') await refresh();

      return outcome;
    },
    onMutate: () => setDeciding(true),
    onError: (error) => {
      // An ended session returns to sign-in, through the shell's mutation cache.
      if (!isUnauthorized(error)) showSnackbar(errorText(error));
    },
    onSettled: (outcome, _error, { decision, shown: before }) => {
      const next =
        outcome === 'unsaved'
          ? before
          : (queryClient.getQueryData<readonly Suggestion[]>(
              suggestionsQueryKey(applicationId, kind),
            ) ?? []);

      // The buttons are enabled again before focus moves to one of them.
      flushSync(() => setDeciding(false));
      focus(focusAfter(decision, before, next));
    },
  });

  const shown = suggestions.data ?? [];

  if (locked) return null;

  if (shown.length === 0)
    return suggestions.isSuccess ? <NoSuggestions company={company} kind={kind} /> : null;

  const count = planAcceptAll(text, shown, includeNewClaims).accepted.length;

  const run = (decision: Decision) => {
    if (!decide.isPending) decide.mutate({ decision, shown });
  };

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.heading}>
        <Button
          variant="text"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((opened) => !opened)}
        >
          {t('suggestionsPanel.heading', { count: shown.length })}
        </Button>
      </h3>
      <div id={contentId} className={styles.content} hidden={!open}>
        <div className={styles.acceptAll}>
          <Button
            ref={acceptAllRef}
            variant="tonal"
            disabled={deciding || count === 0}
            onClick={() => run({ kind: 'acceptAll', includeNewClaims })}
          >
            {t('suggestionsPanel.acceptAll', { number: count })}
          </Button>
          <Checkbox
            label={t('suggestionsPanel.includeNewClaims')}
            checked={includeNewClaims}
            disabled={deciding}
            onCheckedChange={setIncludeNewClaims}
          />
        </div>
        <ul className={styles.cards}>
          {shown.map((suggestion) => (
            <SuggestionCard
              key={suggestion.id}
              suggestion={suggestion}
              fits={fitsOnce(text, suggestion.passage)}
              deciding={deciding}
              firstActionRef={(element) => {
                if (element) firstActions.current.set(suggestion.id, element);
                else firstActions.current.delete(suggestion.id);
              }}
              onAccept={() => run({ kind: 'accept', suggestion })}
              onDismiss={() => run({ kind: 'dismiss', suggestion })}
            />
          ))}
        </ul>
        <PostingText applicationId={applicationId} />
      </div>
    </section>
  );
}

/** While a Fork has no Suggestions: what to ask Claude for some, and where to connect it. */
function NoSuggestions({
  company,
  kind,
}: {
  readonly company: string;
  readonly kind: DocumentKind;
}) {
  const { t } = useTranslation('applications');
  const name = useDocumentNames().kindInSentence(kind);

  return (
    <div className={styles.empty}>
      <p className={styles.text}>{t('suggestionsPanel.empty', { document: name, company })}</p>
      <p className={styles.text}>
        <Trans
          t={t}
          i18nKey="suggestionsPanel.connect"
          components={{ connect: <ConnectClaudeLink /> }}
        />
      </p>
    </div>
  );
}

/**
 * One Suggestion: "Replace" the passage struck through, "With" the replacement (or that it deletes
 * the passage), why, the posting's words it echoes (and that they weren't checked against the
 * posting, when there was none the user saved: ADR-0129), whether it's a new claim, and its actions.
 */
function SuggestionCard({
  suggestion,
  fits,
  deciding,
  firstActionRef,
  onAccept,
  onDismiss,
}: {
  readonly suggestion: Suggestion;
  /** Whether its passage still occurs exactly once in the editor's text. */
  readonly fits: boolean;
  readonly deciding: boolean;
  readonly firstActionRef: (element: HTMLButtonElement | null) => void;
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
}) {
  const { t } = useTranslation('applications');
  const { passage, replacement, reason, jobQuote, jobQuoteChecked, newClaim } = suggestion;

  return (
    <Surface as="li">
      <div className={styles.card}>
        <p className={styles.change}>
          {t('suggestionsPanel.replace')} <del>{passage}</del>
        </p>
        {replacement === '' ? (
          <p className={styles.change}>{t('suggestionsPanel.deletesPassage')}</p>
        ) : (
          <p className={styles.change}>
            {t('suggestionsPanel.with')} <ins>{replacement}</ins>
          </p>
        )}
        <p className={styles.text}>{reason}</p>
        {jobQuote !== null && <blockquote className={styles.quote}>{jobQuote}</blockquote>}
        {jobQuote !== null && !jobQuoteChecked && (
          <p className={styles.text}>{t('suggestionsPanel.quoteNotChecked')}</p>
        )}
        {newClaim && (
          <div>
            <Chip label={t('suggestionsPanel.newClaim')} />
          </div>
        )}
        {!fits && <p className={styles.text}>{t('suggestionsPanel.noLongerFits')}</p>}
        <div className={styles.actions}>
          {fits && (
            <Button ref={firstActionRef} disabled={deciding} onClick={onAccept}>
              {t('suggestionsPanel.accept')}
            </Button>
          )}
          <Button
            ref={fits ? undefined : firstActionRef}
            variant="outlined"
            disabled={deciding}
            onClick={onDismiss}
          >
            {t('suggestionsPanel.dismiss')}
          </Button>
        </div>
      </div>
    </Surface>
  );
}

/**
 * The Application's Job description, collapsed below the cards, with "Saved by Claude" beside its
 * button while it's the text the user's Claude saved; nothing when it has none.
 */
function PostingText({ applicationId }: { readonly applicationId: string }) {
  const { t } = useTranslation('applications');
  const textId = useId();
  const jobDescription = useJobDescription(applicationId);
  const [open, setOpen] = useState(false);
  const posting = jobDescription.data?.text ?? null;

  if (posting === null) return null;

  return (
    <div className={styles.posting}>
      <div className={styles.postingToggle}>
        <Button
          variant="text"
          aria-expanded={open}
          aria-controls={textId}
          onClick={() => setOpen((opened) => !opened)}
        >
          {t('common.jobDescription')}
        </Button>
        {jobDescription.data?.savedByClaude && <Chip label={t('common.savedByClaude')} />}
      </div>
      <p id={textId} className={styles.text} hidden={!open}>
        {posting}
      </p>
    </div>
  );
}
