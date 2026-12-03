import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isDocumentKind,
  isPersonaId,
  isVersionId,
  type Document,
  type Version,
} from '@roundtable/contract';
import { Alert, Comparison, Link } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import styles from './DocumentPage.module.css';
import {
  documentKindName,
  draftComparisonTitle,
  versionName,
  versionsComparisonTitle,
} from './documents';
import { isPersonaNotFound } from './errors';
import { useDocument, useVersion } from './queries';
import { useDraftSaving } from './useDraft';
import { VersionNotFound } from './VersionPage';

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
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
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

  if (error) {
    return (
      <section className={styles.page}>
        <Alert tone="error">{errorText(error)}</Alert>
      </section>
    );
  }

  if (!first.data || !second.data) return <p>{t('common.loading')}</p>;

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
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <p>
        <Link
          to="/personas/$personaId/documents/$kind"
          params={{ personaId: before.personaId, kind: before.kind }}
          // Stryker disable next-line ObjectLiteral,BooleanLiteral: the page shows at /versions/…, never under the Document's path, so the link is never current either way
          activeOptions={{ exact: true }}
        >
          {t('common.backTo', { name: documentKindName(before.kind, t) })}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {versionsComparisonTitle(before, after, t)}
      </h2>
      <ul className={styles.compared} aria-label={t('comparisonPage.compared')}>
        {[before, after].map((version) => (
          <li key={version.id}>
            <Link
              to="/versions/$versionId"
              params={{ versionId: version.id }}
              activeOptions={{ exact: true }}
            >
              {versionName(version, t)}
            </Link>
          </li>
        ))}
      </ul>
      <Comparison
        before={{ label: versionName(before, t), text: before.text }}
        after={{ label: versionName(after, t), text: after.text }}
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
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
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

  if (error) {
    return (
      <section className={styles.page}>
        <Alert tone="error">{errorText(error)}</Alert>
      </section>
    );
  }

  if (!version.data || !draft.data || saving) return <p>{t('common.loading')}</p>;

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
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <p>
        <Link
          to="/personas/$personaId/documents/$kind"
          params={{ personaId: version.personaId, kind: version.kind }}
          activeOptions={{ exact: true }}
        >
          {t('common.backTo', { name: documentKindName(version.kind, t) })}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {draftComparisonTitle(version, t)}
      </h2>
      <p>
        <Link
          to="/versions/$versionId"
          params={{ versionId: version.id }}
          // Stryker disable next-line ObjectLiteral,BooleanLiteral: the page shows under /personas/…, never under the Version's path, so the link is never current either way
          activeOptions={{ exact: true }}
        >
          {versionName(version, t)}
        </Link>
      </p>
      <Comparison
        before={{ label: versionName(version, t), text: version.text }}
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
