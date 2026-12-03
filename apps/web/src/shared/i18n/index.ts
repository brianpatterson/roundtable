import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from './en';

// The UI's text (ADR-0100). Importing this sets i18next up once, synchronously: the catalogs are
// bundled, so `t` works on the first render and no component waits for them. Components read
// text with `useTranslation()` from `react-i18next`; keys are checked at compile time.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en };
  }
}

void i18next.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { translation: en } },
  // React escapes what it renders already.
  interpolation: { escapeValue: false },
  initAsync: false,
});

export { useTranslation } from 'react-i18next';
