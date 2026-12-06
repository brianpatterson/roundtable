import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_VERSION_LABEL,
  isDocumentKind,
  isPersonaId,
  type Document,
  type DocumentKind,
  type Persona,
  type VersionSummary,
} from '@roundtable/contract';
import { Alert, Button, Link, PageHeader, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import styles from './DocumentPage.module.css';
import { useDocumentNames } from './documents';
import { DraftEditor } from './DraftEditor';
import { isPersonaNotFound } from './errors';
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
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const known = isDocumentKind(kind);
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === personaId);
  // Stryker disable next-line StringLiteral: an unknown kind shows "not found" before the draft is read, so the stand-in kind is never used
  const draft = useDocument(personaId, known ? kind : 'resume', known && isPersonaId(personaId));

  // A save sent as the last editor closed still lands in the cache: until then, the cached draft
  // is at an older revision, and an editor opened from it would take its own save for another tab's.
  // Stryker disable next-line StringLiteral: an unknown kind shows "not found" before `saving` is read, so the stand-in kind is never used
  const saving = useDraftSaving(personaId, known ? kind : 'resume');

  const editorKey = `${personaId}/${kind}`;
  const [opened, setOpened] = useState<string>();
  const headingId = useId();

  const backToPersonas = (
    <Link to="/personas" activeOptions={{ exact: true }}>
      {t('common.backToPersonas')}
    </Link>
  );

  if (
    !known ||
    !isPersonaId(personaId) ||
    (personas.data && !persona) ||
    (draft.isError && isPersonaNotFound(draft.error))
  ) {
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader
          headingId={headingId}
          title={t('documentPage.notFound')}
          back={backToPersonas}
        />
        <p>{t('common.personaElsewhere')}</p>
      </section>
    );
  }

  const error = personas.error ?? draft.error;

  // Only before the editor opens: once it has, the saves are its own.
  if (error || !persona || !draft.data || (opened !== editorKey && saving)) {
    // Until both have loaded, the Document isn't known: the page is headed by what it is, and leads
    // back to the Persona once that's known.
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader
          headingId={headingId}
          title={t('documentPage.kind')}
          back={persona ? <BackToPersona persona={persona} /> : backToPersonas}
        />
        {error ? <Alert tone="error">{errorText(error)}</Alert> : <p>{t('common.loading')}</p>}
      </section>
    );
  }

  if (opened !== editorKey) setOpened(editorKey);

  // A new editor for another Document, so the last one saves what it holds as it goes.
  return <DocumentEditor key={editorKey} persona={persona} kind={kind} initial={draft.data} />;
}

/** The Document page's way back: to its Persona's page. */
function BackToPersona({ persona }: { readonly persona: Persona }) {
  const { t } = useTranslation('personas');

  return (
    <Link to="/personas/$personaId" params={{ personaId: persona.id }}>
      {t('common.backTo', { name: persona.name })}
    </Link>
  );
}

function DocumentEditor({
  persona,
  kind,
  initial,
}: {
  readonly persona: Persona;
  readonly kind: DocumentKind;
  readonly initial: Document;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const names = useDocumentNames();
  const name = names.kind(kind);
  const nameInSentence = names.kindInSentence(kind);

  // Every save is the Draft's (`draft.ts`); the editor shows its state and tells it what changed.
  const { draft, state } = useDraft(initial, {
    onSaveFailed: (error) => showSnackbar(errorText(error)),
  });

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={t('documentPage.heading', { kind: name, persona: persona.name })}
        back={<BackToPersona persona={persona} />}
      />
      <DraftEditor draft={draft} state={state} name={name} nameInSentence={nameInSentence} />
      <DocumentVersions
        persona={persona}
        kind={kind}
        empty={state.text === ''}
        saveNow={draft.saveNow}
      />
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
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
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
        showSnackbar(t('documentPage.alreadySaved', { number: version.number }), 'status');
      } else {
        setLabel('');
        showSnackbar(t('documentPage.savedAs', { number: version.number }), 'status');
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
        {t('documentPage.versions')}
      </h3>
      <form
        className={styles.saveVersion}
        onSubmit={(event) => {
          event.preventDefault();

          if (!empty && !create.isPending) create.mutate(label.trim());
        }}
      >
        <TextField
          label={t('documentPage.label')}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          maxLength={MAX_VERSION_LABEL}
        />
        <Button type="submit" variant="outlined" disabled={empty}>
          {t('documentPage.saveVersion')}
        </Button>
      </form>
      {versions.isPending ? (
        <p>{t('common.loading')}</p>
      ) : versions.isError ? (
        <Alert tone="error">{errorText(versions.error)}</Alert>
      ) : versions.data.length === 0 ? (
        <p>{t('documentPage.noVersions')}</p>
      ) : (
        <>
          <ul className={styles.history} aria-labelledby={headingId}>
            {versions.data.map((version) => (
              <li key={version.id}>
                <Link to="/versions/$versionId" params={{ versionId: version.id }}>
                  {version.label === null
                    ? t('documentPage.historyEntry', {
                        number: version.number,
                        date: version.createdAt.toLocaleDateString(),
                      })
                    : t('documentPage.historyEntryLabelled', {
                        number: version.number,
                        label: version.label,
                        date: version.createdAt.toLocaleDateString(),
                      })}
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
                {t('documentPage.compareWith', { number: latest.number })}
              </Button>
            </p>
          )}
        </>
      )}
    </section>
  );
}
