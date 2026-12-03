import { useTranslation } from 'react-i18next';
import { Illustration, Link } from '../design-system';
import styles from './NotFoundPage.module.css';

/** What a path with no page shows. */
export function NotFoundPage() {
  const { t } = useTranslation('shell');

  return (
    <section className={styles.page}>
      <div className={styles.art}>
        <Illustration name="not-found" />
      </div>
      <h2>{t('notFoundPage.title')}</h2>
      <p>{t('notFoundPage.description')}</p>
      <p>
        <Link to="/">{t('notFoundPage.backToAgenda')}</Link>
      </p>
    </section>
  );
}
