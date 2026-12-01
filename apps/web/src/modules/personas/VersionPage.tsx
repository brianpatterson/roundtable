import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { isVersionId, type Persona, type Version } from '@roundtable/contract';
import { Alert, Button, Dialog, Link, MarkdownDocument } from '../../design-system';
import { api } from '../../shared/api';
import { useNavigate } from '../../shared/navigate';
import styles from './DocumentPage.module.css';
import { documentKindName, versionName } from './documents';
import { isDraftChanged } from './errors';
import { documentQueryKey, usePersonas, useVersion } from './queries';

/**
 * A Version of a Document (GLOSSARY.md), read-only: its name, its Persona's and when it was saved,
 * its text rendered as it prints, Download PDF, and Copy to draft. The shell passes the URL's id; a
 * malformed one, a missing Version and another user's all show "not found".
 */
export function VersionPage({ versionId }: { readonly versionId: string }) {
  const valid = isVersionId(versionId);
  const version = useVersion(versionId, valid);
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === version.data?.personaId);

  if (!valid || version.data === null || (version.data && personas.data && !persona)) {
    return (
      <section className={styles.page}>
        <h2>Version not found</h2>
        <p>The link may be wrong, or the version may belong to another account.</p>
        <p>
          <Link to="/personas" activeOptions={{ exact: true }}>
            Back to my personas
          </Link>
        </p>
      </section>
    );
  }

  const error = version.error ?? personas.error;

  if (error) {
    return (
      <section className={styles.page}>
        <Alert tone="error">{error.message}</Alert>
      </section>
    );
  }

  if (!version.data || !persona) return <p>Loading…</p>;

  return <VersionDetails version={version.data} persona={persona} />;
}

function VersionDetails({
  version,
  persona,
}: {
  readonly version: Version;
  readonly persona: Persona;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const headingId = useId();
  const documentName = documentKindName[version.kind];
  const [confirming, setConfirming] = useState(false);

  // Replaces the draft with this Version's text, from the revision the draft is at now. A save
  // from another tab in between is `DraftChanged`: read the draft again and try once more.
  const copy = useMutation({
    mutationFn: async () => {
      const replace = async () => {
        const { revision } = await api.getDocument(persona.id, version.kind);

        return api.putDocument(persona.id, version.kind, { text: version.text, revision });
      };

      return replace().catch((error: Error) => {
        if (isDraftChanged(error)) return replace();

        throw error;
      });
    },
    onSuccess: async (draft) => {
      // The Document page opens its editor from this entry: it now holds the copied text.
      queryClient.setQueryData(documentQueryKey(persona.id, version.kind), draft);
      setConfirming(false);
      await navigate({
        to: '/personas/$personaId/documents/$kind',
        params: { personaId: persona.id, kind: version.kind },
      });
    },
  });

  const close = () => {
    // Closing mid-request would hide a failure, so the dialog waits for the answer.
    if (!copy.isPending) setConfirming(false);
  };

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <p>
        <Link
          to="/personas/$personaId/documents/$kind"
          params={{ personaId: persona.id, kind: version.kind }}
        >
          Back to {documentName}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {versionName(version)} · {persona.name}
      </h2>
      <p className={styles.hint}>Saved {version.createdAt.toLocaleDateString()}</p>
      <div className={styles.toolbar}>
        <Button variant="outlined" onClick={() => window.print()}>
          Download PDF
        </Button>
        <p className={styles.hint}>In the print dialog, choose “Save as PDF”.</p>
        <Button
          variant="outlined"
          onClick={() => {
            copy.reset();
            setConfirming(true);
          }}
        >
          Copy to draft
        </Button>
      </div>
      <section aria-label="Text" className={styles.preview}>
        <MarkdownDocument text={version.text} />
      </section>
      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={`Copy v${version.number} to the draft?`}
        description={`This replaces the current draft of the ${documentName.toLowerCase()} with this version's text.`}
        actions={
          <>
            <Button variant="text" disabled={copy.isPending} onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={copy.isPending}
              onClick={() => {
                if (!copy.isPending) copy.mutate();
              }}
            >
              Copy to draft
            </Button>
          </>
        }
      >
        {copy.error && <Alert tone="error">{copy.error.message}</Alert>}
      </Dialog>
    </section>
  );
}
