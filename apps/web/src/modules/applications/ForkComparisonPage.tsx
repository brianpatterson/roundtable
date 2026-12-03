import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Comparison, Link } from '../../design-system';
import { useDocumentKindName, useVersionName } from '../personas';
import { forkComparisonTitle, forkName } from './documents';
import styles from './ForkPage.module.css';
import { useLoadedFork } from './useLoadedFork';

/**
 * A Comparison (GLOSSARY.md) of an Application's Fork of `kind` with the Version it came from: the
 * Version before, the Fork as last saved after. Without a Fork to compare, it's "Tailored document
 * not found", as the Fork's page says. The shell passes the URL's id and kind.
 */
export function ForkComparisonPage({
  applicationId,
  kind,
}: {
  readonly applicationId: string;
  readonly kind: string;
}) {
  const { t } = useTranslation('applications');
  const headingId = useId();
  const documentKindName = useDocumentKindName();
  const versionName = useVersionName();
  const { loaded, instead } = useLoadedFork(applicationId, kind);

  if (!loaded) return instead;

  const { fork, version } = loaded;
  const naming = { kindName: documentKindName(fork.kind), versionNumber: version.number };

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <p>
        <Link
          to="/applications/$applicationId/documents/$kind"
          params={{ applicationId: fork.applicationId, kind: fork.kind }}
          activeOptions={{ exact: true }}
        >
          {t('common.backTo', { name: forkName(naming, t) })}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {forkComparisonTitle(naming, t)}
      </h2>
      <p>
        <Link
          to="/versions/$versionId"
          params={{ versionId: version.id }}
          activeOptions={{ exact: true }}
        >
          {versionName(version)}
        </Link>
      </p>
      <Comparison
        before={{ label: versionName(version), text: version.text }}
        after={{ label: t('forkComparisonPage.tailored'), text: fork.text }}
        labels={{
          removed: t('forkComparisonPage.removed'),
          added: t('forkComparisonPage.added'),
          noDifferences: t('forkComparisonPage.noDifferences'),
        }}
      />
    </section>
  );
}
