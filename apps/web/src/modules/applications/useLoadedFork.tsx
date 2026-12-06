import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isApplicationId,
  isDocumentKind,
  type Application,
  type Fork,
  type Version,
} from '@roundtable/contract';
import { Alert, Link, PageHeader } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useForkSaving, useVersion } from '../personas';
import styles from './ForkPage.module.css';
import { useApplication, useFork } from './queries';

/** What a Fork's pages show once the Application, its Fork and the Fork's Version have loaded. */
export interface LoadedFork {
  readonly application: Application;
  readonly fork: Fork;
  /** The Version it was tailored from, read through personas' `useVersion`. */
  readonly version: Version;
}

/**
 * An Application's Fork of `kind` and the Version it came from, for the Fork's page and its
 * Comparison, from the URL's id and kind: what's loaded, or what to show instead (not found, a
 * failure, Loading…). A malformed id, a kind that isn't a Document's, a missing Application,
 * another user's, and one without that Fork are all "not found". With `waitForSaves`, a save of the
 * Fork still being sent is Loading… until it lands in the cache, which holds the older text till then.
 */
export function useLoadedFork(
  applicationId: string,
  kind: string,
  waitForSaves = true,
):
  | { readonly loaded: LoadedFork; readonly instead?: undefined }
  | { readonly loaded?: undefined; readonly instead: ReactNode } {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const wellFormed = isApplicationId(applicationId);
  const known = isDocumentKind(kind);
  const forkKind = known ? kind : 'resume';
  const application = useApplication(applicationId, wellFormed);
  const fork = useFork(applicationId, forkKind, wellFormed && known);
  // An unknown kind's query is disabled, but its stand-in key can still hold the error of fetching a
  // resume Fork on an earlier page, which isn't this kind's.
  const forkError = known ? fork.error : null;
  // Stryker disable next-line StringLiteral: without a Fork the Version query is disabled, so its id is never sent
  const version = useVersion(fork.data?.versionId ?? '', Boolean(fork.data));
  const saving = useForkSaving(applicationId, forkKind);

  if (!wellFormed || application.data === null) {
    return {
      instead: (
        <ForkInstead title={t('useLoadedFork.notFound')}>
          <p>{t('useLoadedFork.notFoundDescription')}</p>
        </ForkInstead>
      ),
    };
  }

  const error = application.error ?? forkError ?? version.error;

  if (error) {
    return {
      instead: (
        <ForkInstead title={t('useLoadedFork.kind')} applicationId={applicationId}>
          <Alert tone="error">{errorText(error)}</Alert>
        </ForkInstead>
      ),
    };
  }

  const loading = (
    <ForkInstead title={t('useLoadedFork.kind')} applicationId={applicationId}>
      <p>{t('common.loading')}</p>
    </ForkInstead>
  );

  if (!application.data) return { instead: loading };

  if (!known || fork.data === null || version.data === null) {
    return {
      instead: (
        <ForkInstead title={t('useLoadedFork.notFound')} applicationId={applicationId}>
          <p>{t('useLoadedFork.notFoundDescription')}</p>
        </ForkInstead>
      ),
    };
  }

  if (!fork.data || !version.data || (waitForSaves && saving)) return { instead: loading };

  return { loaded: { application: application.data, fork: fork.data, version: version.data } };
}

/**
 * What a Fork's pages show instead of the Fork (not found, a failure, Loading…): a header titled
 * `title` with a way back to its Application, if there's one, then `children`.
 */
function ForkInstead({
  title,
  applicationId,
  children,
}: {
  readonly title: string;
  readonly applicationId?: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('applications');
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={title}
        back={
          applicationId === undefined ? (
            <Link to="/applications" activeOptions={{ exact: true }}>
              {t('common.backToApplications')}
            </Link>
          ) : (
            <Link
              to="/applications/$applicationId"
              params={{ applicationId }}
              activeOptions={{ exact: true }}
            >
              {t('useLoadedFork.backToApplication')}
            </Link>
          )
        }
      />
      {children}
    </section>
  );
}
