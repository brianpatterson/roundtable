import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isDocumentKind,
  isPersonaId,
  isVersionId,
  type Document,
  type Version,
} from '@roundtable/contract';
import { Alert, Comparison, Link, PageHeader } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import styles from './DocumentPage.module.css';
import { useDocumentNames } from './documents';
import { isPersonaNotFound } from './errors';
import { useDocument, useVersion } from './queries';
import { useDraftSaving } from './useDraft';
import { BackToDocument, BackToPersonas } from './backLinks';
import { VersionNotFound } from './VersionPage';

/**
 * A Comparison while what it compares is on its way, or failed to load: headed by what the page
 * is, since its title isn't known yet, with the way back and Loading… or why it failed.
 */
function ComparisonPending({
  back,
  error,
}: {
  readonly back: ReactNode;
  readonly error: Error | null;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader headingId={headingId} title={t('comparisonPage.kind')} back={back} />
      {error ? <Alert tone="error">{errorText(error)}</Alert> : <p>{t('common.loading')}</p>}
    </section>
  );
}

/**
 * A Comparison (GLOSSARY.md) of two Versions of one Document: the lower-numbered one before,
 * whichever order the URL names them. Two Versions of different Documents, another user's, a
 * missing one or a malformed id all show "Version not found", as a Version's page does.
 */
export function VersionsComparisonPage({
  versionId,
  otherId,
}: {
  readonly versionId: string;
  readonly otherId: string;
}) {
  const valid = isVersionId(versionId) && isVersionId(otherId);
  const first = useVersion(versionId, valid);
  const second = useVersion(otherId, valid);

  if (
    !valid ||
    first.data === null ||
    second.data === null ||
    (first.data &&
      second.data &&
      (first.data.personaId !== second.data.personaId || first.data.kind !== second.data.kind))
  ) {
    return <VersionNotFound />;
  }

  const error = first.error ?? second.error;

  if (error || !first.data || !second.data) {
    const known = first.data ?? second.data;

    return (
      <ComparisonPending
        back={known ? <BackToDocument version={known} /> : <BackToPersonas />}
        error={error}
      />
    );
  }

  const [before, after] =
    first.data.number <= second.data.number ? [first.data, second.data] : [second.data, first.data];

  return <VersionsComparison before={before} after={after} />;
}

function VersionsComparison({
  before,
  after,
}: {
  readonly before: Version;
  readonly after: Version;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={names.versionsComparisonTitle(before, after)}
        back={<BackToDocument version={before} />}
      />
      <ul className={styles.compared} aria-label={t('comparisonPage.compared')}>
        {[before, after].map((version) => (
          <li key={version.id}>
            <Link
              to="/versions/$versionId"
              params={{ versionId: version.id }}
              activeOptions={{ exact: true }}
            >
              {names.version(version)}
            </Link>
          </li>
        ))}
      </ul>
      <Comparison
        before={{ label: names.version(before), text: before.text }}
        after={{ label: names.version(after), text: after.text }}
        labels={{
          removed: t('comparisonPage.removed'),
          added: t('comparisonPage.added'),
          noDifferences: t('comparisonPage.noDifferences'),
        }}
      />
    </section>
  );
}

/**
 * A Comparison (GLOSSARY.md) of a Version with its Document's draft as last saved: the Version
 * before, the draft after. A Version of another Document than this Persona's of `kind`, another
 * user's, a missing one or a malformed id all show "Version not found".
 */
export function DraftComparisonPage({
  personaId,
  kind,
  versionId,
}: {
  readonly personaId: string;
  readonly kind: string;
  readonly versionId: string;
}) {
  const known = isDocumentKind(kind);
  const valid = known && isPersonaId(personaId) && isVersionId(versionId);
  const version = useVersion(versionId, valid);
  const matches = version.data?.personaId === personaId && version.data.kind === kind;

  // The draft is read once the Version shows the Persona is the user's.
  // Stryker disable next-line StringLiteral: an unknown kind shows "not found" before the draft is read, so the stand-in kind is never used
  const draft = useDocument(personaId, known ? kind : 'resume', valid && matches);

  // A save sent as the editor closed lands in the cached draft: until then, it's the older text.
  // Stryker disable next-line StringLiteral: an unknown kind shows "not found" before `saving` is read, so the stand-in kind is never used
  const saving = useDraftSaving(personaId, known ? kind : 'resume');

  if (
    !valid ||
    version.data === null ||
    (version.data && !matches) ||
    (draft.isError && isPersonaNotFound(draft.error))
  ) {
    return <VersionNotFound />;
  }

  const error = version.error ?? draft.error;

  if (error || !version.data || !draft.data || saving) {
    return (
      <ComparisonPending
        back={version.data ? <BackToDocument version={version.data} /> : <BackToPersonas />}
        error={error}
      />
    );
  }

  return <DraftComparison version={version.data} draft={draft.data} />;
}

function DraftComparison({
  version,
  draft,
}: {
  readonly version: Version;
  readonly draft: Document;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={names.draftComparisonTitle(version)}
        back={<BackToDocument version={version} />}
      />
      <p>
        <Link
          to="/versions/$versionId"
          params={{ versionId: version.id }}
          // Stryker disable next-line ObjectLiteral,BooleanLiteral: the page shows under /personas/…, never under the Version's path, so the link is never current either way
          activeOptions={{ exact: true }}
        >
          {names.version(version)}
        </Link>
      </p>
      <Comparison
        before={{ label: names.version(version), text: version.text }}
        after={{ label: t('comparisonPage.draft'), text: draft.text }}
        labels={{
          removed: t('comparisonPage.removed'),
          added: t('comparisonPage.added'),
          noDifferences: t('comparisonPage.noDifferences'),
        }}
      />
    </section>
  );
}
