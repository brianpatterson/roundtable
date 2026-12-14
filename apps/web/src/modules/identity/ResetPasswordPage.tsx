import { useState, type FormEvent } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { PASSWORD_MIN_LENGTH } from '@roundtable/contract';
import { Alert, Button, PasswordField } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { authErrorKey, type AuthErrorKey } from './auth-errors';
import { authClient } from './auth-client';
import styles from './auth.module.css';

export function ResetPasswordPage() {
  const { t } = useTranslation('identity');
  const errorText = useErrorText();
  const token = new URLSearchParams(window.location.search).get('token');
  const [password, setPassword] = useState('');
  // A key or the error itself, translated when rendering so the text follows a language change.
  const [error, setError] = useState<AuthErrorKey | Error | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();

    // Stryker disable next-line ConditionalExpression: the form, and so this handler, only renders when there is a token
    if (!token) return;
    const result = await authClient.resetPassword({ newPassword: password, token });

    if (result.error) {
      return setError(
        authErrorKey(result.error) ??
          new Error(result.error.message ?? `Better Auth error ${result.error.status}`),
      );
    }

    setDone(true);
  }

  return (
    // The page's `main` and its `h1` (the wordmark) are the Frame's, around it (AuthGate's `frame`).
    <div className={styles.page}>
      <h2>{t('resetPasswordPage.title')}</h2>
      {!token ? (
        <Alert tone="error">{t('resetPasswordPage.invalidLink')}</Alert>
      ) : done ? (
        <Alert>
          <Trans
            t={t}
            i18nKey="resetPasswordPage.done"
            // Trans fills the link's text from the catalog.
            components={{ signIn: <a href="/" /> }}
          />
        </Alert>
      ) : (
        <form className={styles.stack} onSubmit={onSubmit}>
          <PasswordField
            label={t('resetPasswordPage.newPassword')}
            showLabel={t('common.showPassword')}
            description={t('common.passwordHint', { min: PASSWORD_MIN_LENGTH })}
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Button type="submit">{t('resetPasswordPage.submit')}</Button>
          {error && (
            <Alert tone="error">{error instanceof Error ? errorText(error) : t(error)}</Alert>
          )}
        </form>
      )}
    </div>
  );
}
