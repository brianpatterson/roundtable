import { useMutation } from '@tanstack/react-query';
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Minus,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_DOCUMENT_TEXT,
  type Document,
  type DocumentKind,
  type Fork,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  FormattingBar,
  TextArea,
  useSnackbar,
  type FormattingBarItem,
} from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { DocumentView } from './DocumentView';
import type { Draft, DraftState } from './draft';
import { FORMAT_ACTIONS, isApplePlatform, shortcut, type FormatAction } from './formatting';
import { loadHtmlToMarkdown } from './html-to-markdown';
import { insertText } from './insert-text';
import { htmlHasStructure } from './paste';

/** The formatting bar's buttons in order, each with its icon and the key of its shortcut. */
const FORMATTING: ReadonlyArray<{
  readonly id: FormatAction;
  readonly icon: LucideIcon;
  readonly key?: string;
}> = [
  { id: 'name', icon: Heading1 },
  { id: 'section', icon: Heading2 },
  { id: 'subsection', icon: Heading3 },
  { id: 'bold', icon: Bold, key: 'B' },
  { id: 'italic', icon: Italic, key: 'I' },
  { id: 'bulletedList', icon: List },
  { id: 'numberedList', icon: ListOrdered },
  { id: 'divider', icon: Minus },
];

/**
 * The editor of a Document's draft or a Fork (GLOSSARY.md), as both their pages show it: a
 * `DocumentView` of the current text (Export, the page's `actions`, the save status, the preview),
 * with the text in Markdown in its slot. Above the text, the
 * formatting bar (and ⌘B / Ctrl+B, ⌘I / Ctrl+I) writes the Markdown for the user, and a paste from
 * Word or Google Docs arrives as Markdown; both change the text through `insertText`, so undo takes
 * them back. Every save is `draft`'s (`draft.ts`): this shows its state and tells it what changed, saves on leaving the page or hiding the tab, and asks
 * before the tab closes with an edit unsaved. A draft changed elsewhere offers Reload; a locked one
 * says why. While the Draft is `writing` (the server is changing the text: a Suggestion accepted,
 * an Import), nothing can be typed and Reload is off; the page disables its own `actions`.
 */
export function DraftEditor({
  draft,
  state,
  kind,
  company,
  name,
  nameInSentence,
  actions,
  htmlToMarkdown = loadHtmlToMarkdown,
}: {
  readonly draft: Draft<Document> | Draft<Fork>;
  readonly state: DraftState;
  /** The Document's kind, which Export names the file by. */
  readonly kind: DocumentKind;
  /** The Application's company, on a Fork's page, which Export names the file by. */
  readonly company?: string;
  /** The editor's label ("Resume"). */
  readonly name: string;
  /** What the alert calls the text mid-sentence ("This resume changed…"). */
  readonly nameInSentence: string;
  readonly actions?: ReactNode;
  /** What converts a paste's HTML: `loadHtmlToMarkdown()`, or a stand-in in tests. */
  readonly htmlToMarkdown?: () => Promise<(html: string) => string>;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  // A Shift+paste (⇧⌘V, Ctrl+Shift+V) is on its way: the browser's plain paste, never converted.
  const plainPaste = useRef(false);
  const { text, status, changedElsewhere, locked } = state;
  const readOnly = state.writing === true;
  const formattingOff = readOnly || locked !== undefined;
  const apple = useMemo(() => isApplePlatform(), []);

  // Turndown loads with the editor, so a paste rarely waits for it. A paste that does tries again.
  const preload = useEffectEvent(() => {
    htmlToMarkdown().catch(() => {});
  });

  useEffect(() => {
    preload();
  }, []);

  /** Replaces the editor's selection with `insert`, or says why not. */
  const insert = (editor: HTMLTextAreaElement, inserted: string) => {
    if (insertText(editor, inserted, MAX_DOCUMENT_TEXT)) return true;

    showSnackbar(t('draftEditor.tooLong', { max: MAX_DOCUMENT_TEXT }));

    return false;
  };

  const format = (action: FormatAction) => {
    const editor = editorRef.current;

    if (!editor || formattingOff) return;

    // `execCommand` acts on the focused element, and focus ends in the editor.
    editor.focus();

    const edit = FORMAT_ACTIONS[action](editor.value, editor.selectionStart, editor.selectionEnd);

    editor.setSelectionRange(edit.start, edit.end);

    if (insert(editor, edit.insert)) editor.setSelectionRange(edit.selectStart, edit.selectEnd);
  };

  const items = FORMATTING.map(({ id, icon: Icon, key }): FormattingBarItem<FormatAction> => {
    const keys = key === undefined ? undefined : shortcut(key, apple);

    return {
      id,
      label: t(`formattingBar.action.${id}`),
      tooltip: t(`formattingBar.tooltip.${id}`, { shortcut: keys?.shown }),
      shortcut: keys?.aria,
      icon: <Icon size={20} />,
    };
  });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    plainPaste.current = event.code === 'KeyV' && event.shiftKey;

    const modifier = apple ? event.metaKey : event.ctrlKey;
    const otherModifier = apple ? event.ctrlKey : event.metaKey;

    if (!modifier || otherModifier || event.altKey || event.shiftKey) return;

    const pressed = event.key.toLowerCase();
    const action = pressed === 'b' ? 'bold' : pressed === 'i' ? 'italic' : undefined;

    if (!action) return;

    // The browser's own (Firefox's Bookmarks sidebar, Page Info) never runs.
    event.preventDefault();
    format(action);
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const plain = plainPaste.current;

    plainPaste.current = false;

    const editor = event.currentTarget;

    if (plain || editor.readOnly) return;

    const html = event.clipboardData.getData('text/html');

    if (html === '' || !htmlHasStructure(html)) return;

    // Read now: the clipboard's data and the selection don't last past the event.
    const fallback = event.clipboardData.getData('text/plain');
    const { selectionStart, selectionEnd } = editor;

    event.preventDefault();
    // A chunk that won't load, or HTML that won't convert, pastes the plain text: nothing is lost.
    void htmlToMarkdown()
      .then((convert) => convert(html))
      .catch(() => fallback)
      .then((markdown) => {
        if (editorRef.current !== editor || editor.readOnly) return;

        editor.focus();
        editor.setSelectionRange(selectionStart, selectionEnd);
        insert(editor, markdown);
      });
  };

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
      <DocumentView
        text={text}
        kind={kind}
        company={company}
        actions={actions}
        status={status ? t(`saveStatus.${status}`) : ''}
      >
        <FormattingBar
          label={t('formattingBar.label')}
          items={items}
          onAction={format}
          disabled={formattingOff}
        />
        {/* `maxLength` limits typing and the browser's own paste; `insertText` checks the rest. */}
        <TextArea
          ref={editorRef}
          label={name}
          value={text}
          readOnly={readOnly}
          onChange={(event) => draft.edit(event.target.value)}
          onKeyDown={onKeyDown}
          onKeyUp={() => {
            plainPaste.current = false;
          }}
          onPaste={onPaste}
          maxLength={MAX_DOCUMENT_TEXT}
          rows={20}
        />
      </DocumentView>
    </>
  );
}

/**
 * A Document's text that can't be edited (a sent Fork), as it prints: a `DocumentView` with the
 * page's `actions`, and no editor.
 */
export function ReadOnlyDocument({
  text,
  kind,
  company,
  actions,
}: {
  readonly text: string;
  /** The Document's kind, which Export names the file by. */
  readonly kind: DocumentKind;
  /** The Application's company, on a Fork's page, which Export names the file by. */
  readonly company?: string;
  readonly actions?: ReactNode;
}) {
  return <DocumentView text={text} kind={kind} company={company} actions={actions} />;
}
