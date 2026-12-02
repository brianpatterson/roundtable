import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { isVersionId, type Persona, type Version, type VersionSummary } from '@roundtable/contract';
import { Alert, Button, Dialog, Link, MarkdownDocument, Select } from '../../design-system';
import { useNavigate } from '../../shared/navigate';
import styles from './DocumentPage.module.css';
import { documentKindName, versionName, versionTitle } from './documents';
import { usePersonas, useVersion, useVersions } from './queries';
import { useDrafts } from './useDraft';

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
    return <VersionNotFound />;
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

/** What a page shows for a Version that isn't the user's, a missing one or a malformed id. */
export function VersionNotFound() {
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

function VersionDetails({
  version,
  persona,
}: {
  readonly version: Version;
  readonly persona: Persona;
}) {
  const drafts = useDrafts();
  const navigate = useNavigate();
  const headingId = useId();
  const documentName = documentKindName[version.kind];
  const [confirming, setConfirming] = useState(false);

  // Replaces the draft with this Version's text through the Drafts (`draft.ts`), which retry once
  // on `DraftChanged` and cache the answer: the Document page opens its editor on the copied text.
  const copy = useMutation({
    mutationFn: () => drafts.replace(persona.id, version.kind, version.text),
    onSuccess: async () => {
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
        {versionTitle(version, persona)}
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
      <CompareWith version={version} />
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

/** Compare with…'s choice that isn't a Version. A Version's id is a UUID, so it's never this. */
const CURRENT_DRAFT = 'draft';

/**
 * Compare with…: the Document's current draft or another of its Versions, newest first, opened in
 * a Comparison with this one. Shown once the history has loaded, since it picks the default.
 */
function CompareWith({ version }: { readonly version: Version }) {
  const versions = useVersions(version.personaId, version.kind);

  if (versions.isError) return <Alert tone="error">{versions.error.message}</Alert>;

  if (versions.isPending) return null;

  return <CompareForm version={version} versions={versions.data} />;
}

function CompareForm({
  version,
  versions,
}: {
  readonly version: Version;
  readonly versions: readonly VersionSummary[];
}) {
  const navigate = useNavigate();
  const others = versions.filter((other) => other.id !== version.id);
  // The history is newest first, so the first older one is the Version before this.
  const previous = others.find((other) => other.number < version.number);
  const [chosen, setChosen] = useState(previous?.id ?? CURRENT_DRAFT);

  const options = [
    { value: CURRENT_DRAFT, label: 'Current draft' },
    ...others.map((other) => ({ value: other.id, label: versionName(other) })),
  ];

  return (
    <form
      className={styles.saveVersion}
      onSubmit={(event) => {
        event.preventDefault();

        if (chosen === CURRENT_DRAFT) {
          void navigate({
            to: '/personas/$personaId/documents/$kind/compare/$versionId',
            params: { personaId: version.personaId, kind: version.kind, versionId: version.id },
          });
        } else {
          void navigate({
            to: '/versions/$versionId/compare/$otherId',
            params: { versionId: version.id, otherId: chosen },
          });
        }
      }}
    >
      <Select label="Compare with…" options={options} value={chosen} onValueChange={setChosen} />
      <Button type="submit" variant="outlined">
        Compare
      </Button>
    </form>
  );
}
