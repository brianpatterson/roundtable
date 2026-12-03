import { useId } from 'react';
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
          Back to {forkName(naming)}
        </Link>
      </p>
      <h2 id={headingId} className={styles.heading}>
        {forkComparisonTitle(naming)}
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
        after={{ label: 'Tailored', text: fork.text }}
        labels={{ removed: 'Removed:', added: 'Added:', noDifferences: 'No differences' }}
      />
    </section>
  );
}
