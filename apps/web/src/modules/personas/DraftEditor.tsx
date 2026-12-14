import { useMutation } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { MAX_DOCUMENT_TEXT } from '@roundtable/contract';
import { Alert, Button, MarkdownDocument, Surface, TextArea } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import styles from './DocumentPage.module.css';
import type { Draft, DraftState } from './draft';

/** Download PDF and its hint, then the page's own `actions`: a Document's toolbar. */
function Toolbar({
  actions,
  children,
}: {
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation('personas');

  return (
    <div className={styles.toolbar}>
      <Button variant="outlined" onClick={() => window.print()}>
        {t('common.downloadPdf')}
      </Button>
      <p className={styles.hint}>{t('common.printHint')}</p>
      {actions}
      {children}
    </div>
  );
}

/**
 * The editor of a Document's draft or a Fork (GLOSSARY.md), as both their pages show it: the
 * toolbar (Download PDF, the page's `actions`, the save status), then the text in Markdown beside
 * its preview, stacked on a phone with the editor first. Every save is `draft`'s (`draft.ts`): this
 * shows its state and tells it what changed, saves on leaving the page or hiding the tab, and asks
 * before the tab closes with an edit unsaved. A draft changed elsewhere offers Reload; a locked one
 * says why.
 */
export function DraftEditor({
  draft,
  state,
  name,
  nameInSentence,
  actions,
  readOnly = false,
}: {
  readonly draft: Draft;
  readonly state: DraftState;
  /** The editor's label ("Resume"). */
  readonly name: string;
  /** What the alert calls the text mid-sentence ("This resume changed…"). */
  readonly nameInSentence: string;
  readonly actions?: ReactNode;
  /**
   * Nothing can be typed and Reload is off, while the page changes the text itself (a decision on
   * a Suggestion, which reloads it): an edit made meanwhile would be lost. The page disables its
   * own `actions`.
   */
  readonly readOnly?: boolean;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const { text, status, changedElsewhere, locked } = state;

  const flush = useEffectEvent(draft.flush);

  const unsaved = useEffectEvent(draft.hasUnsavedChanges);

  // Leaving: another page of the app saves first (as the editor unmounts), and so does hiding the
  // tab. Closing or reloading it can't wait for a request, so the browser asks instead.
  useEffect(() => {
    const onHide = () => {
      if (window.document.visibilityState === 'hidden') flush();
    };

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (unsaved()) event.preventDefault();
    };

    window.document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      window.document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flush();
    };
  }, []);

  // Reload: the latest text replaces the edit here, and autosave starts again from it.
  const reload = useMutation({
    mutationFn: draft.reload,
    onSuccess: () => {
      // The Reload button goes with the alert: the editor takes focus instead.
      editorRef.current?.focus();
    },
    meta: { errorSnackbar: true },
  });

  return (
    <>
      {changedElsewhere && (
        <Alert tone="error">
          {t('draftEditor.changedElsewhere', { name: nameInSentence })}{' '}
          <Button
            variant="outlined"
            disabled={readOnly}
            onClick={() => {
              if (!reload.isPending) reload.mutate();
            }}
          >
            {t('draftEditor.reload')}
          </Button>
        </Alert>
      )}
      {locked && <Alert tone="error">{errorText(locked)}</Alert>}
      <Toolbar actions={actions}>
        <p role="status" className={styles.status}>
          {status && t(`saveStatus.${status}`)}
        </p>
      </Toolbar>
      <div className={styles.columns}>
        <TextArea
          ref={editorRef}
          label={name}
          value={text}
          readOnly={readOnly}
          onChange={(event) => draft.edit(event.target.value)}
          maxLength={MAX_DOCUMENT_TEXT}
          rows={20}
        />
        <Surface as="section" aria-label={t('draftEditor.preview')}>
          {text === '' ? (
            <p className={styles.placeholder}>
              <Trans
                t={t}
                i18nKey="draftEditor.placeholder"
                components={{
                  wide: <span className={styles.wide} />,
                  narrow: <span className={styles.narrow} />,
                }}
              />
            </p>
          ) : (
            <MarkdownDocument text={text} />
          )}
        </Surface>
      </div>
    </>
  );
}

/**
 * A Document's text that can't be edited (a sent Fork), as it prints: the toolbar (Download PDF and
 * the page's `actions`), then the text rendered.
 */
export function ReadOnlyDocument({
  text,
  actions,
}: {
  readonly text: string;
  readonly actions?: ReactNode;
}) {
  const { t } = useTranslation('personas');

  return (
    <>
      <Toolbar actions={actions} />
      <Surface as="section" aria-label={t('common.text')}>
        <MarkdownDocument text={text} />
      </Surface>
    </>
  );
}
