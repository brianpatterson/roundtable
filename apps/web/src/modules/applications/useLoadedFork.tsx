import type { ReactNode } from 'react';
import {
  isApplicationId,
  isDocumentKind,
  type Application,
  type Fork,
  type Version,
} from '@roundtable/contract';
import { Alert, Link } from '../../design-system';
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
  const wellFormed = isApplicationId(applicationId);
  const known = isDocumentKind(kind);
  const forkKind = known ? kind : 'resume';
  const application = useApplication(applicationId, wellFormed);
  const fork = useFork(applicationId, forkKind, wellFormed && known);
  const version = useVersion(fork.data?.versionId ?? '', Boolean(fork.data));
  const saving = useForkSaving(applicationId, forkKind);

  if (!wellFormed || application.data === null) return { instead: <ForkNotFound /> };

  const error = application.error ?? fork.error ?? version.error;

  if (error) {
    return {
      instead: (
        <section className={styles.page}>
          <Alert tone="error">{error.message}</Alert>
        </section>
      ),
    };
  }

  if (!application.data) return { instead: <p>Loading…</p> };

  if (!known || fork.data === null || version.data === null) {
    return { instead: <ForkNotFound applicationId={applicationId} /> };
  }

  if (!fork.data || !version.data || (waitForSaves && saving)) {
    return { instead: <p>Loading…</p> };
  }

  return { loaded: { application: application.data, fork: fork.data, version: version.data } };
}

/** What a Fork's pages show when there's no Fork: a way back to its Application, if there's one. */
function ForkNotFound({ applicationId }: { readonly applicationId?: string }) {
  return (
    <section className={styles.page}>
      <h2>Tailored document not found</h2>
      <p>It may have been discarded, or the link may be wrong.</p>
      <p>
        {applicationId === undefined ? (
          <Link to="/applications" activeOptions={{ exact: true }}>
            Back to my applications
          </Link>
        ) : (
          <Link
            to="/applications/$applicationId"
            params={{ applicationId }}
            activeOptions={{ exact: true }}
          >
            Back to the application
          </Link>
        )}
      </p>
    </section>
  );
}
