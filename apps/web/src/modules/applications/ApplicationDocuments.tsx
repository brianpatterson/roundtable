import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { Application, ApplicationDocument, DocumentKind } from '@roundtable/contract';
import { Alert, Button, Link } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import {
  useDocumentKindName,
  useDocumentKindNameInSentence,
  usePersonas,
  useVersionName,
  useVersionTitle,
} from '../personas';
import styles from './ApplicationPage.module.css';
import { DiscardForkDialog } from './DiscardForkDialog';
import { forkName } from './documents';
import { applicationDocumentsQueryKey, forkQueryKey, useApplicationDocuments } from './queries';

type ForkDocument = Extract<ApplicationDocument, { source: 'fork' }>;

type VersionDocument = Extract<ApplicationDocument, { source: 'version' }>;

type DraftDocument = Extract<ApplicationDocument, { source: 'draft' }>;

/**
 * An Application's Documents (GLOSSARY.md, ADR-0092): while it's saved, what it will send of each
 * kind (its Fork, its Persona's draft, or nothing), with Tailor and Discard; once sent, what it went
 * out with. Everything it shows comes from the API's list of the Application's Documents, never
 * from the Application's own fields.
 */
export function ApplicationDocuments({ application }: { readonly application: Application }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const headingId = useId();
  const documents = useApplicationDocuments(application.id);
  const saved = application.status === 'saved';

  // The status and the list are fetched separately: while a refetch brings the list up to the
  // status, what it holds describes the other state, so it says nothing yet.
  const behind = documents.isSuccess && documents.isFetching && !describes(saved, documents.data);

  return (
    <section className={styles.sent} aria-labelledby={headingId}>
      <h3 id={headingId}>
        {saved ? t('applicationDocuments.willSend') : t('applicationDocuments.sentDocuments')}
      </h3>
      {documents.isPending || behind ? (
        <p>{t('common.loading')}</p>
      ) : documents.isError ? (
        <Alert tone="error">
          {t('applicationDocuments.loadFailed', { error: errorText(documents.error) })}
        </Alert>
      ) : saved ? (
        <WillSend application={application} documents={documents.data} />
      ) : (
        <Sent applicationId={application.id} documents={documents.data} />
      )}
    </section>
  );
}

/**
 * Whether the list fits the status: a saved Application has no recorded Version, and a sent one
 * has no draft to send.
 */
function describes(saved: boolean, documents: readonly ApplicationDocument[]) {
  const other = saved ? 'version' : 'draft';

  return documents.every((document) => document.source !== other);
}

/** A saved Application's lines: one per kind, or a pointer to the Persona it needs first. */
function WillSend({
  application,
  documents,
}: {
  readonly application: Application;
  readonly documents: readonly ApplicationDocument[];
}) {
  const { t } = useTranslation('applications');
  const personaId = application.personaId;

  if (personaId === null) return <p>{t('applicationDocuments.pickPersona')}</p>;

  return (
    <ul className={styles.documents}>
      {documents.map((document) => (
        <li key={document.kind} className={styles.document}>
          <WillSendLine applicationId={application.id} personaId={personaId} document={document} />
        </li>
      ))}
    </ul>
  );
}

function WillSendLine({
  applicationId,
  personaId,
  document,
}: {
  readonly applicationId: string;
  readonly personaId: string;
  readonly document: ApplicationDocument;
}) {
  const { t } = useTranslation('applications');
  const inSentence = useDocumentKindNameInSentence();

  // A sent Application's Version can't be a saved one's: the list is a step behind its status.
  if (document.source === 'version') return null;

  if (document.source === 'fork') {
    return <ForkLine applicationId={applicationId} document={document} />;
  }

  if (document.source === 'draft') {
    return <DraftLine applicationId={applicationId} document={document} />;
  }

  const name = inSentence(document.kind);

  return (
    <>
      {t('applicationDocuments.notWritten', { document: name })}{' '}
      <Link to="/personas/$personaId/documents/$kind" params={{ personaId, kind: document.kind }}>
        {t('applicationDocuments.write', { document: name })}
      </Link>
    </>
  );
}

/** The Fork a saved Application will send: a link to its page, and Discard. */
function ForkLine({
  applicationId,
  document,
}: {
  readonly applicationId: string;
  readonly document: ForkDocument;
}) {
  const { t } = useTranslation('applications');
  const [discarding, setDiscarding] = useState(false);
  const name = useDocumentKindNameInSentence()(document.kind);

  return (
    <>
      <ForkLink applicationId={applicationId} document={document} />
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
 * The Persona's draft a saved Application will send, frozen as the Version it says, and Tailor,
 * which copies it into a Fork for this Application and opens it. A failure stays on this line.
 */
function DraftLine({
  applicationId,
  document,
}: {
  readonly applicationId: string;
  readonly document: DraftDocument;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const personas = usePersonas();
  const kindName = useDocumentKindName()(document.kind);
  const kindNameInSentence = useDocumentKindNameInSentence()(document.kind);

  const tailor = useMutation({
    mutationFn: () => api.tailorFork(applicationId, document.kind),
    onSuccess: async (fork) => {
      // The Fork's page opens from it rather than asking again.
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
  const { t } = useTranslation('applications');
  const documentKindName = useDocumentKindName();

  return (
    <Link
      to="/applications/$applicationId/documents/$kind"
      params={{ applicationId, kind: document.kind }}
    >
      {forkName(
        {
          kindName: documentKindName(document.kind),
          versionNumber: document.fork.versionNumber,
        },
        t,
      )}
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
  const versionName = useVersionName();
  const versionTitle = useVersionTitle();
  const { version } = document;

  // Waits for the Personas too, so the link's name doesn't change once they arrive.
  if (personas.isPending) return t('common.loading');

  const persona = personas.data?.find((p) => p.id === version.personaId);

  return (
    <Link to="/versions/$versionId" params={{ versionId: version.id }}>
      {persona ? versionTitle(version, persona) : versionName(version)}
    </Link>
  );
}
