import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Comparison, Link, PageHeader } from '../../design-system';
import { useDocumentNames } from '../personas';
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
  const names = useDocumentNames();
  const { loaded, instead } = useLoadedFork(applicationId, kind);

  if (!loaded) return instead;

  const { fork, version } = loaded;
  const naming = { kind: fork.kind, versionNumber: version.number };

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={names.forkComparisonTitle(naming)}
        back={
          <Link
            to="/applications/$applicationId/documents/$kind"
            params={{ applicationId: fork.applicationId, kind: fork.kind }}
            activeOptions={{ exact: true }}
          >
            {t('common.backTo', { name: names.fork(naming) })}
          </Link>
        }
      />
      <p>
        <Link
          to="/versions/$versionId"
          params={{ versionId: version.id }}
          // Stryker disable next-line ObjectLiteral,BooleanLiteral: the page shows under /applications/…, never under the Version's path, so the link is never current either way
          activeOptions={{ exact: true }}
        >
          {names.version(version)}
        </Link>
      </p>
      <Comparison
        before={{ label: names.version(version), text: version.text }}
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
