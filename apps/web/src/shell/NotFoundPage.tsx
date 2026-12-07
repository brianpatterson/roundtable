import { useTranslation } from 'react-i18next';
import { BackLink, Illustration, Page } from '../design-system';
import styles from './NotFoundPage.module.css';

/** What a path with no page shows. */
export function NotFoundPage() {
  const { t } = useTranslation('shell');

  return (
    <Page
      title={t('notFoundPage.title')}
      back={<BackLink to="/">{t('notFoundPage.backToAgenda')}</BackLink>}
    >
      <div className={styles.body}>
        <div className={styles.art}>
          <Illustration name="not-found" />
        </div>
        <p>{t('notFoundPage.description')}</p>
      </div>
    </Page>
  );
}
