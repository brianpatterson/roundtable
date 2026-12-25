import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { Application, ApplicationDocument, DocumentKind } from '@roundtable/contract';
import { Alert, Button, Link } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import {
  DocumentPreviewDialog,
  useDocumentNames,
  usePersonas,
  type LatestTextSource,
  type WordWriter,
} from '../personas';
import styles from './ApplicationPage.module.css';
import { DiscardForkDialog } from './DiscardForkDialog';
import { applicationDocumentsQueryKey, forkQueryKey, useApplicationDocuments } from './queries';

type ForkDocument = Extract<ApplicationDocument, { source: 'fork' }>;

type VersionDocument = Extract<ApplicationDocument, { source: 'version' }>;

type DraftDocument = Extract<ApplicationDocument, { source: 'draft' }>;

/**
 * An Application's Document of one `kind` (GLOSSARY.md, ADR-0092), under that kind's heading: while
 * it's saved, what it will send (its Fork, its Persona's draft, or nothing), with Discard for a
 * Fork, and Tailor for a draft only with `tailor` (the resume's Tailor is the Next step's); once
 * sent, what it went out with. Everything it shows comes from the API's list of the Application's
 * Documents, never from the Application's own fields.
 */
export function ApplicationDocuments({
  application,
  kind,
  tailor,
  preview = false,
  wordWriter,
}: {
  readonly application: Application;
  readonly kind: DocumentKind;
  readonly tailor: boolean;
  /** Whether a saved Application's Fork or draft line has Preview, which opens it as it'll be sent. */
  readonly preview?: boolean;
  /** What loads the preview's Word writer: personas' `loadWordWriter`, or a stand-in in tests. */
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const headingId = useId();
  const names = useDocumentNames();
  const documents = useApplicationDocuments(application.id);
  const saved = application.status === 'saved';

  // The status and the list are fetched separately: while a refetch brings the list up to the
  // status, what it holds describes the other state, so it says nothing yet.
  const behind = documents.isSuccess && documents.isFetching && !describes(saved, documents.data);
  const ofKind = documents.data?.filter((document) => document.kind === kind) ?? [];

  return (
    <section className={styles.sent} aria-labelledby={headingId}>
      <h3 id={headingId}>{names.kind(kind)}</h3>
      {documents.isPending || behind ? (
        <p>{t('common.loading')}</p>
      ) : documents.isError && documents.data === undefined ? (
        <Alert tone="error">
          {t('applicationDocuments.loadFailed', { error: errorText(documents.error) })}
        </Alert>
      ) : saved ? (
        <WillSend
          application={application}
          documents={ofKind}
          tailor={tailor}
          preview={preview}
          wordWriter={wordWriter}
        />
      ) : (
        <Sent applicationId={application.id} documents={ofKind} />
      )}
    </section>
  );
}

/**
 * Tailor: copies the Persona's draft of `kind` into a Fork for the Application and opens its page,
 * which opens from what the API answered rather than asking again.
 */
export function useTailor(applicationId: string, kind: DocumentKind) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: () => api.tailorFork(applicationId, kind),
    onSuccess: async (fork) => {
      queryClient.setQueryData(forkQueryKey(applicationId, fork.kind), fork);
      await navigate({
        to: '/applications/$applicationId/documents/$kind',
        params: { applicationId, kind: fork.kind },
      });
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: applicationDocumentsQueryKey(applicationId),
        // Stryker disable next-line BooleanLiteral: no other query's key starts with the documents list's, so a prefix match refreshes the same one
        exact: true,
      }),
  });
}

/**
 * Whether the list fits the status: a saved Application has no recorded Version, and a sent one
 * has no draft to send.
 */
export function describes(saved: boolean, documents: readonly ApplicationDocument[]) {
  const other = saved ? 'version' : 'draft';

  return documents.every((document) => document.source !== other);
}

/** A saved Application's line, or a pointer to the Persona it needs first. */
function WillSend({
  application,
  documents,
  tailor,
  preview,
  wordWriter,
}: {
  readonly application: Application;
  readonly documents: readonly ApplicationDocument[];
  readonly tailor: boolean;
  readonly preview: boolean;
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('applications');
  const personaId = application.personaId;

  if (personaId === null) return <p>{t('applicationDocuments.pickPersona')}</p>;

  return (
    <ul className={styles.documents}>
      {documents.map((document) => (
        <li key={document.kind} className={styles.document}>
          <WillSendLine
            applicationId={application.id}
            company={application.company}
            personaId={personaId}
            document={document}
            tailor={tailor}
            preview={preview}
            wordWriter={wordWriter}
          />
        </li>
      ))}
    </ul>
  );
}

function WillSendLine({
  applicationId,
  company,
  personaId,
  document,
  tailor,
  preview,
  wordWriter,
}: {
  readonly applicationId: string;
  readonly company: string;
  readonly personaId: string;
  readonly document: ApplicationDocument;
  readonly tailor: boolean;
  readonly preview: boolean;
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('applications');
  const names = useDocumentNames();

  // A sent Application's Version can't be a saved one's: the list is a step behind its status.
  if (document.source === 'version') return null;

  const source = textSource(applicationId, document);

  if (document.source === 'fork') {
    return (
      <>
        <ForkLine applicationId={applicationId} document={document} />
        {preview && source && (
          <PreviewButton
            kind={document.kind}
            source={source}
            company={company}
            wordWriter={wordWriter}
          />
        )}
      </>
    );
  }

  if (document.source === 'draft') {
    return (
      <>
        <DraftLine applicationId={applicationId} document={document} tailor={tailor} />
        {preview && source && (
          <PreviewButton
            kind={document.kind}
            source={source}
            company={company}
            wordWriter={wordWriter}
          />
        )}
      </>
    );
  }

  const name = names.kindInSentence(document.kind);

  return (
    <>
      {t('applicationDocuments.notWritten', { document: name })}{' '}
      <Link to="/personas/$personaId/documents/$kind" params={{ personaId, kind: document.kind }}>
        {t('applicationDocuments.write', { document: name })}
      </Link>
    </>
  );
}

/**
 * Whose text a saved Application will send of `document`'s kind, as personas' `useLatestText`
 * reads it: its Fork, or its Persona's draft; nothing for a Version or nothing written.
 */
export function textSource(
  applicationId: string,
  document: ApplicationDocument,
): LatestTextSource | undefined {
  if (document.source === 'fork') {
    return {
      of: 'fork',
      applicationId,
      kind: document.kind,
      queryKey: forkQueryKey(applicationId, document.kind),
      read: () => api.getFork(applicationId, document.kind),
    };
  }

  if (document.source === 'draft') {
    return { of: 'draft', personaId: document.personaId, kind: document.kind };
  }

  return undefined;
}

/**
 * Preview resume: opens the Document as it will be sent, read again as it opens, in personas'
 * dialog, whose Download names the file with `company`. Focus returns here when it closes.
 */
function PreviewButton({
  kind,
  source,
  company,
  wordWriter,
}: {
  readonly kind: DocumentKind;
  readonly source: LatestTextSource;
  readonly company: string;
  readonly wordWriter?: () => Promise<WordWriter>;
}) {
  const { t } = useTranslation('applications');
  const [open, setOpen] = useState(false);
  const name = useDocumentNames().kindInSentence(kind);

  return (
    <>
      <Button variant="text" onClick={() => setOpen(true)}>
        {t('applicationDocuments.preview', { document: name })}
      </Button>
      <DocumentPreviewDialog
        open={open}
        onOpenChange={setOpen}
        source={source}
        company={company}
        wordWriter={wordWriter}
      />
    </>
  );
}

/**
 * The Fork a saved Application will send: a link to its page, how many Suggestions wait there (if
 * any), and Discard.
 */
function ForkLine({
  applicationId,
  document,
}: {
  readonly applicationId: string;
  readonly document: ForkDocument;
}) {
  const { t } = useTranslation('applications');
  const [discarding, setDiscarding] = useState(false);
  const name = useDocumentNames().kindInSentence(document.kind);
  const pending = document.fork.pendingSuggestions;

  return (
    <>
      <ForkLink applicationId={applicationId} document={document} />
      {pending > 0 && <span>{t('applicationDocuments.suggestionCount', { count: pending })}</span>}
      <Button
        variant="text"
        aria-label={t('applicationDocuments.discardTailored', { document: name })}
        onClick={() => setDiscarding(true)}
      >
        {t('common.discard')}
      </Button>
      <DiscardForkDialog
        applicationId={applicationId}
        kind={document.kind}
        open={discarding}
        onOpenChange={setDiscarding}
        onDiscarded={() => setDiscarding(false)}
      />
    </>
  );
}

/**
 * The Persona's draft a saved Application will send, frozen as the Version it says, and, with
 * `tailor`, Tailor, which copies it into a Fork for this Application and opens it. A failure stays
 * on this line.
 */
function DraftLine({
  applicationId,
  document,
  tailor: tailorShown,
}: {
  readonly applicationId: string;
  readonly document: DraftDocument;
  readonly tailor: boolean;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const personas = usePersonas();
  const names = useDocumentNames();
  const kindName = names.kind(document.kind);
  const kindNameInSentence = names.kindInSentence(document.kind);
  const tailor = useTailor(applicationId, document.kind);

  // Waits for the Personas, so the link's name doesn't change once they arrive.
  if (personas.isPending) return t('common.loading');

  const persona = personas.data?.find((p) => p.id === document.personaId);

  const line = persona
    ? document.unchanged
      ? 'applicationDocuments.draftUnchanged'
      : 'applicationDocuments.draft'
    : document.unchanged
      ? 'applicationDocuments.draftOfUnknownUnchanged'
      : 'applicationDocuments.draftOfUnknown';

  return (
    <>
      <Trans
        t={t}
        i18nKey={line}
        values={{ kind: kindName, persona: persona?.name, number: document.versionNumber }}
        components={{
          draft: (
            <Link
              to="/personas/$personaId/documents/$kind"
              params={{ personaId: document.personaId, kind: document.kind }}
            />
          ),
        }}
      />
      {tailorShown && (
        <Button
          variant="text"
          aria-label={t('applicationDocuments.tailorDocument', { document: kindNameInSentence })}
          disabled={tailor.isPending}
          onClick={() => {
            if (!tailor.isPending) tailor.mutate();
          }}
        >
          {t('applicationDocuments.tailor')}
        </Button>
      )}
      {tailor.error && <Alert tone="error">{errorText(tailor.error)}</Alert>}
    </>
  );
}

/** A sent Application's lines: what it recorded of each kind; nothing recorded isn't listed. */
function Sent({
  applicationId,
  documents,
}: {
  readonly applicationId: string;
  readonly documents: readonly ApplicationDocument[];
}) {
  const { t } = useTranslation('applications');

  const lines = documents.flatMap((document): { kind: DocumentKind; line: ReactNode }[] => {
    if (document.source === 'version') {
      return [{ kind: document.kind, line: <SentVersion document={document} /> }];
    }

    if (document.source === 'fork') {
      return [
        {
          kind: document.kind,
          line: <ForkLink applicationId={applicationId} document={document} />,
        },
      ];
    }

    return [];
  });

  if (lines.length === 0) return <p>{t('applicationDocuments.noneRecorded')}</p>;

  return (
    <ul className={styles.documents}>
      {lines.map(({ kind, line }) => (
        <li key={kind}>{line}</li>
      ))}
    </ul>
  );
}

/** A link to an Application's Fork's page, named as the Fork is ("Resume, tailored from v3"). */
function ForkLink({
  applicationId,
  document,
}: {
  readonly applicationId: string;
  readonly document: ForkDocument;
}) {
  const names = useDocumentNames();

  return (
    <Link
      to="/applications/$applicationId/documents/$kind"
      params={{ applicationId, kind: document.kind }}
    >
      {names.fork({ kind: document.kind, versionNumber: document.fork.versionNumber })}
    </Link>
  );
}

/**
 * A sent Version, named as its own page names it: "Resume v3 · Backend focus". If the Personas
 * fail to load, it's still worth linking to: by its own name.
 */
function SentVersion({ document }: { readonly document: VersionDocument }) {
  const { t } = useTranslation('applications');
  const personas = usePersonas();
  const names = useDocumentNames();
  const { version } = document;

  // Waits for the Personas too, so the link's name doesn't change once they arrive.
  if (personas.isPending) return t('common.loading');

  const persona = personas.data?.find((p) => p.id === version.personaId);

  return (
    <Link to="/versions/$versionId" params={{ versionId: version.id }}>
      {persona ? names.versionTitle(version, persona) : names.version(version)}
    </Link>
  );
}
