import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import type { Application, ApplicationDocument, DocumentKind } from '@roundtable/contract';
import { Alert, Button, Link } from '../../design-system';
import { api } from '../../shared/api';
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
  const headingId = useId();
  const documents = useApplicationDocuments(application.id);
  const saved = application.status === 'saved';

  // The status and the list are fetched separately: while a refetch brings the list up to the
  // status, what it holds describes the other state, so it says nothing yet.
  const behind = documents.isSuccess && documents.isFetching && !describes(saved, documents.data);

  return (
    <section className={styles.sent} aria-labelledby={headingId}>
      <h3 id={headingId}>{saved ? 'Will send' : 'Sent documents'}</h3>
      {documents.isPending || behind ? (
        <p>Loading…</p>
      ) : documents.isError ? (
        <Alert tone="error">
          Couldn't load this application's documents. {documents.error.message}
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
  const personaId = application.personaId;

  if (personaId === null) return <p>Pick a Persona to send documents.</p>;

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
      No {name} written.{' '}
      <Link to="/personas/$personaId/documents/$kind" params={{ personaId, kind: document.kind }}>
        Write the {name}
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
  const [discarding, setDiscarding] = useState(false);
  const name = useDocumentKindNameInSentence()(document.kind);

  return (
    <>
      <ForkLink applicationId={applicationId} document={document} />
      <Button
        variant="text"
        aria-label={`Discard tailored ${name}`}
        onClick={() => setDiscarding(true)}
      >
        Discard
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
  if (personas.isPending) return 'Loading…';

  const persona = personas.data?.find((p) => p.id === document.personaId);
  const owner = persona ? `${persona.name}'s` : "the Persona's";

  const sentAs = document.unchanged
    ? `sent as v${document.versionNumber}, unchanged`
    : `sent as v${document.versionNumber}`;

  return (
    <>
      {kindName}:{' '}
      <Link
        to="/personas/$personaId/documents/$kind"
        params={{ personaId: document.personaId, kind: document.kind }}
      >
        {owner} current draft
      </Link>
      , {sentAs}
      <Button
        variant="text"
        aria-label={`Tailor ${kindNameInSentence}`}
        disabled={tailor.isPending}
        onClick={() => {
          if (!tailor.isPending) tailor.mutate();
        }}
      >
        Tailor
      </Button>
      {tailor.error && <Alert tone="error">{tailor.error.message}</Alert>}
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

  if (lines.length === 0) return <p>No documents were recorded when this was sent.</p>;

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
  const documentKindName = useDocumentKindName();

  return (
    <Link
      to="/applications/$applicationId/documents/$kind"
      params={{ applicationId, kind: document.kind }}
    >
      {forkName({
        kindName: documentKindName(document.kind),
        versionNumber: document.fork.versionNumber,
      })}
    </Link>
  );
}

/**
 * A sent Version, named as its own page names it: "Resume v3 · Backend focus". If the Personas
 * fail to load, it's still worth linking to: by its own name.
 */
function SentVersion({ document }: { readonly document: VersionDocument }) {
  const personas = usePersonas();
  const versionName = useVersionName();
  const versionTitle = useVersionTitle();
  const { version } = document;

  // Waits for the Personas too, so the link's name doesn't change once they arrive.
  if (personas.isPending) return 'Loading…';

  const persona = personas.data?.find((p) => p.id === version.personaId);

  return (
    <Link to="/versions/$versionId" params={{ versionId: version.id }}>
      {persona ? versionTitle(version, persona) : versionName(version)}
    </Link>
  );
}
