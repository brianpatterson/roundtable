import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import {
  MAX_DOCUMENT_TEXT,
  MAX_VERSION_LABEL,
  isDocumentKind,
  isPersonaId,
  type Document,
  type DocumentKind,
  type Persona,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  Link,
  MarkdownDocument,
  TextArea,
  TextField,
  useSnackbar,
} from '../../design-system';
import { api } from '../../shared/api';
import styles from './DocumentPage.module.css';
import { documentKindName } from './documents';
import { isDraftChanged, isPersonaNotFound, isUnauthorized } from './errors';
import {
  documentQueryKey,
  useDocument,
  usePersonas,
  useVersions,
  versionsQueryKey,
} from './queries';

/** How long after the last keystroke the draft is saved. */
export const SAVE_DELAY_MS = 1000;

/**
 * A Persona's Document (GLOSSARY.md): its draft in Markdown beside a preview, saved a second after
 * the user stops typing, and printed to a PDF by the browser. The shell passes the URL's id and
 * kind; an unknown kind, a malformed id, a missing Persona and another user's all show "not found".
 * An archived Persona's Documents open and save as usual.
 */
export function DocumentPage({
  personaId,
  kind,
}: {
  readonly personaId: string;
  readonly kind: string;
}) {
  const known = isDocumentKind(kind);
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === personaId);
  const draft = useDocument(personaId, known ? kind : 'resume', known && isPersonaId(personaId));

  // A save sent as the last editor closed still lands in the cache: until then, the cached draft
  // is at an older revision, and an editor opened from it would take its own save for another tab's.
  const saving = useIsMutating({
    mutationKey: documentQueryKey(personaId, known ? kind : 'resume'),
  });

  const editorKey = `${personaId}/${kind}`;
  const [opened, setOpened] = useState<string>();

  if (
    !known ||
    !isPersonaId(personaId) ||
    (personas.data && !persona) ||
    (draft.isError && isPersonaNotFound(draft.error))
  ) {
    return (
      <section className={styles.page}>
        <h2>Document not found</h2>
        <p>The link may be wrong, or the persona may belong to another account.</p>
        <p>
          <Link to="/personas" activeOptions={{ exact: true }}>
            Back to my personas
          </Link>
        </p>
      </section>
    );
  }

  const error = personas.error ?? draft.error;

  if (error) {
    return (
      <section className={styles.page}>
        <Alert tone="error">{error.message}</Alert>
      </section>
    );
  }

  // Only before the editor opens: once it has, the saves are its own.
  if (!persona || !draft.data || (opened !== editorKey && saving > 0)) return <p>Loading…</p>;

  if (opened !== editorKey) setOpened(editorKey);

  // A new editor for another Document, so the last one saves what it holds as it goes.
  return <DocumentEditor key={editorKey} persona={persona} kind={kind} initial={draft.data} />;
}

type SaveStatus = 'saving' | 'saved' | 'failed';

const statusText: Record<SaveStatus, string> = {
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved',
};

function DocumentEditor({
  persona,
  kind,
  initial,
}: {
  readonly persona: Persona;
  readonly kind: DocumentKind;
  readonly initial: Document;
}) {
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const name = documentKindName[kind];
  const queryKey = documentQueryKey(persona.id, kind);

  const [text, setText] = useState(initial.text);
  const [status, setStatus] = useState<SaveStatus>();
  const [changedElsewhere, setChangedElsewhere] = useState(false);

  // Read from timers, listeners and answers, so they're refs rather than state:
  // the draft as the server holds it, as far as this page knows,
  const saved = useRef({ text: initial.text, revision: initial.revision });
  // what the editor holds now,
  const latest = useRef(initial.text);
  // the save waiting for the user to pause,
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // whether a save is being sent, and whether another was asked for meanwhile,
  const sending = useRef(false);
  const again = useRef(false);
  // the save being sent, which settles (never rejects) once it's answered,
  const inFlight = useRef<Promise<void>>(Promise.resolve());
  // and whether autosave stopped because the draft changed elsewhere.
  const stopped = useRef(false);

  const put = useMutation({
    // The page waits on this key, so a new editor opens from the revision this save returns.
    mutationKey: queryKey,
    mutationFn: (payload: { text: string; revision: number }) =>
      api.putDocument(persona.id, kind, payload),
    // Here rather than in `mutate`'s options, so a save sent as the page closes still lands.
    onSuccess: (document) => {
      saved.current = { text: document.text, revision: document.revision };
      queryClient.setQueryData(queryKey, document);
    },
    onError: (error) => {
      if (isDraftChanged(error)) {
        stopped.current = true;
        setChangedElsewhere(true);
      } else if (!isUnauthorized(error)) {
        showSnackbar(error.message);
      }
    },
  });

  /** Sends the editor's text, unless the server has it already or autosave has stopped. */
  const save = () => {
    clearTimeout(timer.current);

    if (stopped.current || latest.current === saved.current.text) return;

    // One save at a time, each from the revision the last one returned.
    if (sending.current) {
      again.current = true;

      return;
    }

    const sent = latest.current;

    sending.current = true;
    setStatus('saving');

    inFlight.current = put
      .mutateAsync({ text: sent, revision: saved.current.revision })
      .then(
        () => setStatus(latest.current === sent ? 'saved' : undefined),
        () => setStatus(stopped.current ? undefined : 'failed'),
      )
      .finally(() => {
        sending.current = false;

        if (again.current) {
          again.current = false;
          save();
        }
      });
  };

  /**
   * Saves the editor's text now, rather than after the pause, and waits for every save that
   * follows from it, including the edits typed while it waits. True once the server holds what the
   * editor does; false if a save failed (its snackbar says why) or autosave has stopped (its alert
   * does).
   */
  const saveNow = async () => {
    let revision: number;

    // Each round sends what the editor holds; a round that saved nothing means a save failed.
    do {
      revision = saved.current.revision;
      save();

      while (sending.current) await inFlight.current;
    } while (
      !stopped.current &&
      latest.current !== saved.current.text &&
      saved.current.revision !== revision
    );

    return !stopped.current && latest.current === saved.current.text;
  };

  const edit = (value: string) => {
    setText(value);
    latest.current = value;
    setStatus(undefined);
    clearTimeout(timer.current);

    if (!stopped.current) timer.current = setTimeout(save, SAVE_DELAY_MS);
  };

  const flush = useEffectEvent(save);

  const unsaved = useEffectEvent(() => sending.current || latest.current !== saved.current.text);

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

  // Reload: the latest draft replaces the edit here, and autosave starts again from it.
  const reload = useMutation({
    mutationFn: () => api.getDocument(persona.id, kind),
    onSuccess: (document) => {
      clearTimeout(timer.current);
      saved.current = { text: document.text, revision: document.revision };
      latest.current = document.text;
      again.current = false;
      stopped.current = false;
      queryClient.setQueryData(queryKey, document);
      setText(document.text);
      setStatus(undefined);
      setChangedElsewhere(false);
      // The Reload button goes with the alert: the editor takes focus instead.
      editorRef.current?.focus();
    },
    meta: { errorSnackbar: true },
  });

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <p>
        <Link to="/personas/$personaId" params={{ personaId: persona.id }}>
          Back to {persona.name}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {name} · {persona.name}
      </h2>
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
      <div className={styles.toolbar}>
        <Button variant="outlined" onClick={() => window.print()}>
          Download PDF
        </Button>
        <p className={styles.hint}>In the print dialog, choose “Save as PDF”.</p>
        <p role="status" className={styles.status}>
          {status && statusText[status]}
        </p>
      </div>
      <div className={styles.columns}>
        <TextArea
          ref={editorRef}
          label={name}
          value={text}
          onChange={(event) => edit(event.target.value)}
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
      <DocumentVersions persona={persona} kind={kind} empty={text === ''} saveNow={saveNow} />
    </section>
  );
}

/**
 * The Document's Versions: Save version, with an optional label, and the history, newest first,
 * each linking to its own page. Saving sends the editor's pending change first (`saveNow`), so the
 * Version freezes what the user sees; an empty draft has nothing to freeze.
 */
function DocumentVersions({
  persona,
  kind,
  empty,
  saveNow,
}: {
  readonly persona: Persona;
  readonly kind: DocumentKind;
  readonly empty: boolean;
  readonly saveNow: () => Promise<boolean>;
}) {
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const versions = useVersions(persona.id, kind);
  const queryKey = versionsQueryKey(persona.id, kind);
  const [label, setLabel] = useState('');

  const create = useMutation({
    mutationFn: async (trimmed: string) => {
      // A failed save has said why already, and so has autosave stopping.
      if (!(await saveNow())) return undefined;

      // The history before this one, to tell a new Version from the latest the API answers with
      // when the draft hasn't changed since. Fetched afresh: another tab may have saved one.
      const before = await queryClient.fetchQuery({
        queryKey,
        queryFn: () => api.listVersions(persona.id, kind),
        staleTime: 0,
      });

      const version = await api.createVersion(persona.id, kind, {
        label: trimmed === '' ? null : trimmed,
      });

      return { version, existing: before.some((v) => v.id === version.id) };
    },
    onSuccess: async (created) => {
      if (!created) return;

      const { version, existing } = created;

      await queryClient.invalidateQueries({ queryKey });

      if (existing) {
        showSnackbar(`v${version.number} is already this text`, 'status');
      } else {
        setLabel('');
        showSnackbar(`Saved as v${version.number}`, 'status');
      }
    },
    meta: { errorSnackbar: true },
  });

  return (
    <section className={styles.versions} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.subheading}>
        Versions
      </h3>
      <form
        className={styles.saveVersion}
        onSubmit={(event) => {
          event.preventDefault();

          if (!empty && !create.isPending) create.mutate(label.trim());
        }}
      >
        <TextField
          label="Label (optional)"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          maxLength={MAX_VERSION_LABEL}
        />
        <Button type="submit" variant="outlined" disabled={empty}>
          Save version
        </Button>
      </form>
      {versions.isPending ? (
        <p>Loading…</p>
      ) : versions.isError ? (
        <Alert tone="error">{versions.error.message}</Alert>
      ) : versions.data.length === 0 ? (
        <p>No versions yet.</p>
      ) : (
        <ul className={styles.history} aria-labelledby={headingId}>
          {versions.data.map((version) => (
            <li key={version.id}>
              <Link to="/versions/$versionId" params={{ versionId: version.id }}>
                {[`v${version.number}`, version.label, version.createdAt.toLocaleDateString()]
                  .filter((part) => part !== null)
                  .join(' · ')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
