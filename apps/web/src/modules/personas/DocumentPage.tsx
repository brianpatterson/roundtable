import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import {
  MAX_DOCUMENT_TEXT,
  MAX_VERSION_LABEL,
  isDocumentKind,
  isPersonaId,
  type Document,
  type DocumentKind,
  type Persona,
  type VersionSummary,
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
import { useNavigate } from '../../shared/navigate';
import styles from './DocumentPage.module.css';
import { documentKindName } from './documents';
import type { SaveStatus } from './draft';
import { isPersonaNotFound, isUnauthorized } from './errors';
import { useDocument, usePersonas, useVersions, versionsQueryKey } from './queries';
import { useDraft, useDraftSaving } from './useDraft';

/**
 * A Persona's Document (GLOSSARY.md): its draft in Markdown beside a preview, autosaved a second
 * after the user stops typing (`draft.ts`), and printed to a PDF by the browser. The shell passes the URL's id and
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
  const saving = useDraftSaving(personaId, known ? kind : 'resume');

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
  if (!persona || !draft.data || (opened !== editorKey && saving)) return <p>Loading…</p>;

  if (opened !== editorKey) setOpened(editorKey);

  // A new editor for another Document, so the last one saves what it holds as it goes.
  return <DocumentEditor key={editorKey} persona={persona} kind={kind} initial={draft.data} />;
}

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
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const name = documentKindName[kind];

  // Every save is the Draft's (`draft.ts`); the editor shows its state and tells it what changed.
  const { draft, state } = useDraft(initial, {
    onSaveFailed: (error) => {
      if (!isUnauthorized(error)) showSnackbar(error.message);
    },
  });

  const { text, status, changedElsewhere } = state;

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

  // Reload: the latest draft replaces the edit here, and autosave starts again from it.
  const reload = useMutation({
    mutationFn: draft.reload,
    onSuccess: () => {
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
      <DocumentVersions persona={persona} kind={kind} empty={text === ''} saveNow={draft.saveNow} />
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
  const navigate = useNavigate();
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

  // The history is newest first.
  const latest = versions.data?.[0];

  // Compare with the latest Version: the pending edit is saved first, so the Comparison shows
  // what the editor holds. A failed save has said why already, and stays here.
  const compare = useMutation({
    mutationFn: async (version: VersionSummary) => {
      if (!(await saveNow())) return;

      await navigate({
        to: '/personas/$personaId/documents/$kind/compare/$versionId',
        params: { personaId: persona.id, kind, versionId: version.id },
      });
    },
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
        <>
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
          {latest && (
            <p>
              <Button
                variant="outlined"
                onClick={() => {
                  if (!compare.isPending) compare.mutate(latest);
                }}
              >
                Compare with v{latest.number}
              </Button>
            </p>
          )}
        </>
      )}
    </section>
  );
}
