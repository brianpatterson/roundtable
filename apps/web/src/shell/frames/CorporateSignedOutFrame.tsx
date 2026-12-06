import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Surface } from '../../design-system';
import { ReportProblem } from '../../modules/support';
import styles from './CorporateSignedOutFrame.module.css';

/**
 * Corporate's signed-out Frame (ADR-0112): the wordmark centered on the tinted canvas, then the
 * page (sign-in, password reset, or loading) on a page Surface with "Report a problem" at its
 * bottom. The card sits a fixed distance from the top, so it doesn't jump as the form grows.
 */
export function CorporateSignedOutFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation('shell');

  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.wordmark}>{t('appName')}</h1>
      </header>
      <main className={styles.main}>
        {/* Capped here: a Surface takes no className, its look is the Theme's. */}
        <div className={styles.card}>
          <Surface level="page">
            {children}
            <div className={styles.report}>
              <ReportProblem />
            </div>
          </Surface>
        </div>
      </main>
    </>
  );
}
