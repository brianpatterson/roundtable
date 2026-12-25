import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  fitsOnce,
  planAcceptAll,
  type DocumentKind,
  type Fork,
  type Suggestion,
} from '@roundtable/contract';
import { Alert, Button, Checkbox, Chip, Surface, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { isUnauthorized } from '../../shared/api-errors';
import { useErrorText } from '../../shared/i18n';
import { useDocumentNames, type Draft, type Written } from '../personas';
import {
  applicationDocumentsQueryKey,
  decisionMutationKey,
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
 * The card focus goes to once card `id` of `shown` may be gone, now that `next` are pending: the
 * one that replaced it (`replaced.id`), else itself if it's still there, else the next card still
 * there, else the previous; none if none is.
 */
function cardAfter(
  id: string,
  shown: readonly Suggestion[],
  next: readonly Suggestion[],
): FocusTarget | undefined {
  const replacement = next.find((s) => s.replaced?.id === id);

  if (replacement) return { on: 'card', id: replacement.id };

  const pending = new Set(next.map((s) => s.id));
  const at = shown.findIndex((s) => s.id === id);

  const card =
    shown.slice(at).find((s) => pending.has(s.id)) ??
    // Stryker disable next-line MethodExpression: none from `at` on is pending here, so the last pending one of all is the last before it
    shown.slice(0, at).findLast((s) => pending.has(s.id));

  return card ? { on: 'card', id: card.id } : undefined;
}

/**
 * Where focus goes after `decision` among `shown`, now that `next` are pending: the card that
 * replaced the decided one, else its next card still there (or the previous, after the last), else
 * Accept all; the page's heading once there are none. A card still there after a failure keeps it.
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

  return cardAfter(decision.suggestion.id, shown, next) ?? acceptAll;
}

/**
 * The Suggestions (GLOSSARY.md, ADR-0124) of a saved Application's Fork, on its page: under
 * "Suggestions (N)" (with `named`, the kind's name first: "Cover letter suggestions (N)"), each
 * card shows its change, why, what of the posting it echoes, whether it replaced another, and
 * Accept and Dismiss (only Dismiss once its passage no longer fits the Draft's `text`); Accept all
 * and the Job description sit above and below them. While they load, or if they fail, it says so.
 * Once there are none, or the Draft is `locked`, nothing shows.
 *
 * An Accept or Accept all goes through the Fork's Draft (`draft.write`), which saves it first
 * (stopping if that fails), sends the decision from the revision that save left and holds the Fork
 * it answers. A Dismiss changes no text, so it only saves first. All Suggestion text is shown as
 * text, never as Markdown: a model wrote it from a pasted posting.
 *
 * The page may ask for the Suggestions again while they show (Tailor with Claude's wait): a read
 * that fails keeps the cards, and one that removes the card with focus moves focus to the card that
 * replaced it, else the next, else the previous, else the page's heading.
 */
export function SuggestionsPanel({
  applicationId,
  kind,
  named = false,
  headingLevel,
  text,
  locked,
  draft,
  focusHeading,
  onDecidingChange,
}: {
  readonly applicationId: string;
  readonly kind: DocumentKind;
  /** Whether the heading names the kind, for Suggestions shown outside the step about them. */
  readonly named?: boolean;
  /** The heading's level, under the section that holds it. */
  readonly headingLevel: 3 | 4;
  /** What the Draft holds: what each card fits, and Accept all counts, against. */
  readonly text: string;
  /** The Draft saves nothing more (the Fork was sent elsewhere): no panel. */
  readonly locked: boolean;
  /** The Draft of the Fork, which every decision saves first. */
  readonly draft: Pick<Draft<Fork>, 'saveNow' | 'write'>;
  /** Sends focus to the page's heading, for when the panel goes. */
  readonly focusHeading: () => void;
  /** Hears when a decision starts being sent, and when it's over. */
  readonly onDecidingChange?: (deciding: boolean) => void;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const queryClient = useQueryClient();
  const headingId = useId();
  const names = useDocumentNames();
  const suggestions = useSuggestions(applicationId, kind);
  const [includeNewClaims, setIncludeNewClaims] = useState(false);
  // A decision is in flight: every decision waits for it.
  const [deciding, setDecidingState] = useState(false);

  const setDeciding = (now: boolean) => {
    setDecidingState(now);
    onDecidingChange?.(now);
  };

  const acceptAllRef = useRef<HTMLButtonElement>(null);
  const firstActions = useRef(new Map<string, HTMLButtonElement>());
  // The card focus is in, if any: a read may take it away.
  const focusedCard = useRef<string>(undefined);
  const readBefore = useRef(suggestions.data);

  const focus = (target: FocusTarget) => {
    const acceptAll = acceptAllRef.current;

    if (target.on === 'heading') focusHeading();
    else if (target.on === 'card') firstActions.current.get(target.id)?.focus();
    else if (acceptAll && !acceptAll.disabled) acceptAll.focus();
    // Accept all takes nothing now: the first card's first action instead.
    else firstActions.current.get(target.firstCard)?.focus();
  };

  // A read (Claude replacing or withdrawing a Suggestion) removed the card that had focus: focus
  // goes to the card that replaced it, else the next, else the previous, else the page's heading.
  // A decision moves focus itself, once it's over.
  useLayoutEffect(() => {
    const before = readBefore.current;
    const now = suggestions.data;

    readBefore.current = now;

    const id = focusedCard.current;

    if (before === now || !before || !now || id === undefined || deciding) return;

    if (now.some((s) => s.id === id)) return;

    focusedCard.current = undefined;

    const active = document.activeElement;

    // Focus moved on by itself to something still there.
    if (active !== null && active !== document.body) return;

    focus(cardAfter(id, before, now) ?? { on: 'heading' });
  });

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
    // The page asks for nothing on its own while a decision is out (`useWaitReads`).
    mutationKey: decisionMutationKey(applicationId),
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
    onMutate: async () => {
      setDeciding(true);
      // A read already on its way answers from before the decision: it's dropped, and the refresh
      // after the decision says what's current.
      await Promise.all([
        queryClient.cancelQueries({
          queryKey: suggestionsQueryKey(applicationId, kind),
          // Stryker disable next-line BooleanLiteral: no query key extends the Suggestions', so a prefix match cancels the same one
          exact: true,
        }),
        queryClient.cancelQueries({
          queryKey: applicationDocumentsQueryKey(applicationId),
          // Stryker disable next-line BooleanLiteral: no query key extends the Documents', so a prefix match cancels the same one
          exact: true,
        }),
      ]);
    },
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

  if (locked) return null;

  if (suggestions.isPending) return <p className={styles.line}>{t('common.loading')}</p>;

  // A read that fails once there are cards keeps them: the next one tries again.
  if (suggestions.data === undefined) {
    return (
      <Alert tone="error">
        {t('suggestionsPanel.loadFailed', { error: errorText(suggestions.error) })}
      </Alert>
    );
  }

  const shown = suggestions.data;

  if (shown.length === 0) return null;

  const count = planAcceptAll(text, shown, includeNewClaims).accepted.length;

  const run = (decision: Decision) => {
    if (!decide.isPending) decide.mutate({ decision, shown });
  };

  const Heading = headingLevel === 3 ? 'h3' : 'h4';

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <Heading id={headingId} className={styles.heading}>
        {named
          ? t('suggestionsPanel.namedHeading', { document: names.kind(kind), count: shown.length })
          : t('suggestionsPanel.heading', { count: shown.length })}
      </Heading>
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
            onFocusIn={() => {
              focusedCard.current = suggestion.id;
            }}
            onFocusOut={() => {
              if (focusedCard.current === suggestion.id) focusedCard.current = undefined;
            }}
            onAccept={() => run({ kind: 'accept', suggestion })}
            onDismiss={() => run({ kind: 'dismiss', suggestion })}
          />
        ))}
      </ul>
      <PostingText applicationId={applicationId} />
    </section>
  );
}

/**
 * One Suggestion: "Replace" the passage struck through, "With" the replacement (or that it deletes
 * the passage), why, the posting's words it echoes (and that they weren't checked against the
 * posting, when there was none the user saved: ADR-0129), whether it's a new claim, whether it
 * replaced another Suggestion ("Updated", with what that one said behind a button), and its
 * actions.
 */
function SuggestionCard({
  suggestion,
  fits,
  deciding,
  firstActionRef,
  onFocusIn,
  onFocusOut,
  onAccept,
  onDismiss,
}: {
  readonly suggestion: Suggestion;
  /** Whether its passage still occurs exactly once in the editor's text. */
  readonly fits: boolean;
  readonly deciding: boolean;
  readonly firstActionRef: (element: HTMLButtonElement | null) => void;
  /** Focus went into the card. */
  readonly onFocusIn: () => void;
  /** Focus went to something else on the page (not away from the window, nor with the card). */
  readonly onFocusOut: () => void;
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
}) {
  const { t } = useTranslation('applications');
  const replacedId = useId();
  const [showReplaced, setShowReplaced] = useState(false);

  const { passage, replacement, reason, jobQuote, jobQuoteChecked, newClaim, replaced } =
    suggestion;

  return (
    <Surface as="li">
      <div
        className={styles.card}
        onFocus={onFocusIn}
        onBlur={(event) => {
          const to = event.relatedTarget;

          if (to !== null && !event.currentTarget.contains(to)) onFocusOut();
        }}
      >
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
        {(newClaim || replaced !== null) && (
          <div className={styles.chips}>
            {newClaim && <Chip label={t('suggestionsPanel.newClaim')} />}
            {replaced !== null && <Chip label={t('suggestionsPanel.updated')} />}
          </div>
        )}
        {replaced !== null && (
          <div>
            <Button
              variant="text"
              aria-expanded={showReplaced}
              aria-controls={replacedId}
              onClick={() => setShowReplaced((was) => !was)}
            >
              {t('suggestionsPanel.showReplaced')}
            </Button>
            <div id={replacedId} className={styles.replaced} hidden={!showReplaced}>
              <p className={styles.change}>
                {t('suggestionsPanel.replacedPassage')} {replaced.passage}
              </p>
              {replaced.replacement === '' ? (
                <p className={styles.change}>{t('suggestionsPanel.replacedDeletion')}</p>
              ) : (
                <p className={styles.change}>
                  {t('suggestionsPanel.replacedReplacement')} {replaced.replacement}
                </p>
              )}
            </div>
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
