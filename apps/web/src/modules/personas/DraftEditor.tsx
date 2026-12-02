import { useMutation } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import { MAX_DOCUMENT_TEXT } from '@roundtable/contract';
import { Alert, Button, MarkdownDocument, TextArea } from '../../design-system';
import styles from './DocumentPage.module.css';
import type { Draft, DraftState, SaveStatus } from './draft';

const statusText: Record<SaveStatus, string> = {
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved',
};

/** Download PDF and its hint, then the page's own `actions`: a Document's toolbar. */
function Toolbar({
  actions,
  children,
}: {
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className={styles.toolbar}>
      <Button variant="outlined" onClick={() => window.print()}>
        Download PDF
      </Button>
      <p className={styles.hint}>In the print dialog, choose “Save as PDF”.</p>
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
  actions,
}: {
  readonly draft: Draft;
  readonly state: DraftState;
  /** The editor's label ("Resume"), and what the alert calls the text, lowercased. */
  readonly name: string;
  readonly actions?: ReactNode;
}) {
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
          This {name.toLowerCase()} changed in another tab or device, so it isn't saved here. Reload
          to see the latest: your edit here will be discarded.{' '}
          <Button
            variant="outlined"
            onClick={() => {
              if (!reload.isPending) reload.mutate();
            }}
          >
            Reload
          </Button>
        </Alert>
      )}
      {locked && <Alert tone="error">{locked.message}</Alert>}
      <Toolbar actions={actions}>
        <p role="status" className={styles.status}>
          {status && statusText[status]}
        </p>
      </Toolbar>
      <div className={styles.columns}>
        <TextArea
          ref={editorRef}
          label={name}
          value={text}
          onChange={(event) => draft.edit(event.target.value)}
          maxLength={MAX_DOCUMENT_TEXT}
          rows={20}
        />
        <section aria-label="Preview" className={styles.preview}>
          {text === '' ? (
            <p className={styles.placeholder}>
              Nothing here yet. Write in Markdown <span className={styles.wide}>on the left</span>
              <span className={styles.narrow}>above</span>.
            </p>
          ) : (
            <MarkdownDocument text={text} />
          )}
        </section>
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
  return (
    <>
      <Toolbar actions={actions} />
      <section aria-label="Text" className={styles.preview}>
        <MarkdownDocument text={text} />
      </section>
    </>
  );
}
