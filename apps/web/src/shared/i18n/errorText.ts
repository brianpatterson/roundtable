import { ApiError } from '@roundtable/contract/client';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

/**
 * The one way to show an error (ADR-0102): an `ApiError`'s catalog key, its numbers filled in, or
 * `generic` for any other error. `message` is English for logs and Sentry, never shown. Pass the
 * `errors` namespace's `t`: in a component, use `useErrorText()` instead; outside render, pass
 * `i18next.getFixedT(null, 'errors')` when the text is shown.
 */
export function errorText(error: Error, t: TFunction<'errors'>): string {
  return error instanceof ApiError ? t(error.key, error.values) : t('generic');
}

/** `errorText` for a component, re-rendering it when the language changes. */
export function useErrorText(): (error: Error) => string {
  const { t } = useTranslation('errors');

  return (error) => errorText(error, t);
}
