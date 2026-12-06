import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Illustration, Link, PageHeader } from '../design-system';
import styles from './NotFoundPage.module.css';

/** What a path with no page shows. */
export function NotFoundPage() {
  const { t } = useTranslation('shell');
  const headingId = useId();

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader
        headingId={headingId}
        title={t('notFoundPage.title')}
        back={<Link to="/">{t('notFoundPage.backToAgenda')}</Link>}
      />
      <div className={styles.art}>
        <Illustration name="not-found" />
      </div>
      <p>{t('notFoundPage.description')}</p>
    </section>
  );
}
