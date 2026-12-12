import { Trans, useTranslation } from 'react-i18next';
import styles from './PrivacyPage.module.css';

/**
 * The privacy page, at /privacy: what Roundtable keeps, who else handles it, and what connecting
 * an AI app means (ADR-0096). Public, so anyone deciding whether to sign up or to connect an app
 * can read it: the App shows it in the signed-out Frame, whoever is signed in.
 */
export function PrivacyPage() {
  const { t } = useTranslation('shell');

  return (
    // The page's `main` and its `h1` (the wordmark) are the Frame's, around it.
    <div className={styles.page}>
      <h2>{t('privacyPage.title')}</h2>
      <p>{t('privacyPage.intro')}</p>

      <section>
        <h3>{t('privacyPage.keeps.title')}</h3>
        <p>{t('privacyPage.keeps.body')}</p>
      </section>

      <section>
        <h3>{t('privacyPage.others.title')}</h3>
        <ul>
          <li>{t('privacyPage.others.hosting')}</li>
          <li>{t('privacyPage.others.email')}</li>
          <li>{t('privacyPage.others.errors')}</li>
          <li>{t('privacyPage.others.signIn')}</li>
          <li>{t('privacyPage.others.reports')}</li>
        </ul>
      </section>

      <section>
        <h3>{t('privacyPage.connect.title')}</h3>
        <p>{t('privacyPage.connect.reads')}</p>
        <p>{t('privacyPage.connect.injection')}</p>
        <p>{t('privacyPage.connect.records')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="privacyPage.connect.disconnect"
            // Trans fills the link's text from the catalog. Outside the router: a plain link.
            components={{ account: <a href="/account" /> }}
          />
        </p>
      </section>

      <section>
        <h3>{t('privacyPage.contact.title')}</h3>
        <p>{t('privacyPage.contact.body')}</p>
      </section>
    </div>
  );
}
