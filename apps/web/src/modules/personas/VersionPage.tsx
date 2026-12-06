import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isVersionId, type Persona, type Version, type VersionSummary } from '@roundtable/contract';
import {
  Alert,
  Button,
  Dialog,
  Link,
  MarkdownDocument,
  PageHeader,
  Select,
  Surface,
} from '../../design-system';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import styles from './DocumentPage.module.css';
import { useDocumentNames } from './documents';
import { usePersonas, useVersion, useVersions } from './queries';
import { useDrafts } from './useDraft';

/**
 * A Version of a Document (GLOSSARY.md), read-only: its name, its Persona's and when it was saved,
 * its text rendered as it prints, Download PDF, and Copy to draft. The shell passes the URL's id; a
 * malformed one, a missing Version and another user's all show "not found".
 */
export function VersionPage({ versionId }: { readonly versionId: string }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const valid = isVersionId(versionId);
  const version = useVersion(versionId, valid);
  const personas = usePersonas();
  const persona = personas.data?.find((p) => p.id === version.data?.personaId);
  const headingId = useId();

  if (!valid || version.data === null || (version.data && personas.data && !persona)) {
    return <VersionNotFound />;
  }

  const error = version.error ?? personas.error;

  if (error || !version.data || !persona) {
    // Until both have loaded, the Version isn't known: the page is headed by what it is.
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader
          headingId={headingId}
          title={t('versionPage.kind')}
          back={version.data ? <BackToDocument version={version.data} /> : <BackToPersonas />}
        />
        {error ? <Alert tone="error">{errorText(error)}</Alert> : <p>{t('common.loading')}</p>}
      </section>
    );
  }

  return <VersionDetails version={version.data} persona={persona} />;
}

/** The way back to the Personas page, from a page whose Document isn't known. */
export function BackToPersonas() {
  const { t } = useTranslation('personas');

  return (
    <Link to="/personas" activeOptions={{ exact: true }}>
      {t('common.backToPersonas')}
    </Link>
  );
}

/** The way back to a Version's Document. */
export function BackToDocument({
  version,
}: {
  readonly version: Pick<Version, 'personaId' | 'kind'>;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();

  return (
    <Link
      to="/personas/$personaId/documents/$kind"
      params={{ personaId: version.personaId, kind: version.kind }}
      // Exact, or the router would mark it current on the draft's Comparison, under the Document's path.
      activeOptions={{ exact: true }}
    >
      {t('common.backTo', { name: names.kind(version.kind) })}
    </Link>
  );
}

/** What a page shows for a Version that isn't the user's, a missing one or a malformed id. */
export function VersionNotFound() {
  const { t } = useTranslation('personas');
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={t('versionPage.notFound')}
        back={<BackToPersonas />}
      />
      <p>{t('versionPage.elsewhere')}</p>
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
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const headingId = useId();

  const copier = useDialog((dialog) => (
    <CopyToDraft dialog={dialog} version={version} persona={persona} />
  ));

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={names.versionTitle(version, persona)}
        back={<BackToDocument version={version} />}
      />
      <p className={styles.hint}>
        {t('versionPage.saved', { date: version.createdAt.toLocaleDateString() })}
      </p>
      <div className={styles.toolbar}>
        <Button variant="outlined" onClick={() => window.print()}>
          {t('common.downloadPdf')}
        </Button>
        <p className={styles.hint}>{t('common.printHint')}</p>
        <Button variant="outlined" onClick={copier.open}>
          {t('versionPage.copyToDraft')}
        </Button>
      </div>
      <CompareWith version={version} />
      <Surface as="section" aria-label={t('common.text')}>
        <MarkdownDocument text={version.text} />
      </Surface>
      {copier.dialog}
    </section>
  );
}

/** Asks before replacing the Document's draft with this Version's text, then opens the draft. */
function CopyToDraft({
  dialog,
  version,
  persona,
}: {
  readonly dialog: DialogState<void>;
  readonly version: Version;
  readonly persona: Persona;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const errorText = useErrorText();
  const drafts = useDrafts();
  const navigate = useNavigate();

  // Replaces the draft with this Version's text through the Drafts (`draft.ts`), which retry once
  // on `DraftChanged` and cache the answer: the Document page opens its editor on the copied text.
  const copy = useDialogMutation(dialog, {
    mutationFn: () => drafts.replace(persona.id, version.kind, version.text),
    onSuccess: async () => {
      // Closed before the Document's page opens, which this page leaves for.
      dialog.close();
      await navigate({
        to: '/personas/$personaId/documents/$kind',
        params: { personaId: persona.id, kind: version.kind },
      });
    },
  });

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('versionPage.copyTitle', { number: version.number })}
      description={t('versionPage.copyDescription', {
        name: names.kindInSentence(version.kind),
      })}
      pending={copy.isPending}
      actions={
        <>
          <Button variant="text" disabled={copy.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={copy.isPending} onClick={() => copy.mutate()}>
            {t('versionPage.copyToDraft')}
          </Button>
        </>
      }
    >
      {copy.error && <Alert tone="error">{errorText(copy.error)}</Alert>}
    </Dialog>
  );
}

/** Compare with…'s choice that isn't a Version. A Version's id is a UUID, so it's never this. */
const CURRENT_DRAFT = 'draft';

/**
 * Compare with…: the Document's current draft or another of its Versions, newest first, opened in
 * a Comparison with this one. Shown once the history has loaded, since it picks the default.
 */
function CompareWith({ version }: { readonly version: Version }) {
  const errorText = useErrorText();
  const versions = useVersions(version.personaId, version.kind);

  if (versions.isError) return <Alert tone="error">{errorText(versions.error)}</Alert>;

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
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const navigate = useNavigate();
  const others = versions.filter((other) => other.id !== version.id);
  // The history is newest first, so the first older one is the Version before this.
  const previous = others.find((other) => other.number < version.number);
  const [chosen, setChosen] = useState(previous?.id ?? CURRENT_DRAFT);

  const options = [
    { value: CURRENT_DRAFT, label: t('versionPage.currentDraft') },
    ...others.map((other) => ({ value: other.id, label: names.version(other) })),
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
      <Select
        label={t('versionPage.compareWith')}
        options={options}
        value={chosen}
        onValueChange={setChosen}
      />
      <Button type="submit" variant="outlined">
        {t('versionPage.compare')}
      </Button>
    </form>
  );
}
