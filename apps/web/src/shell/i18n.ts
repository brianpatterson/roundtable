import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en as applications } from '../modules/applications';
import { en as identity } from '../modules/identity';
import { en as personas } from '../modules/personas';
import { en as support } from '../modules/support';
import { en as errors } from '../shared/i18n';
import { en as shell } from './en';

// The UI's text (ADR-0100), one namespace per module (ADR-0102), plus the shell's own and
// shared/'s `errors`. This is the only list of namespaces: a new module's catalog is added here.
export const resources = {
  en: { applications, errors, identity, personas, shell, support },
} as const;

// Every `t` names its namespace (`useTranslation('personas')`): there is no default one, and no
// `ns:key` prefix, so a `t` reads only the namespace it was made for. Which namespace a module may
// name (its own, and `errors` through `errorText`) is CLAUDE.md's rule 12, checked in review. Keys
// are checked at compile time.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: false;
    nsSeparator: false;
    resources: (typeof resources)['en'];
  }
}

// Importing this sets i18next up once, synchronously: the catalogs are bundled, so `t` works on the
// first render and no component waits for them. `main.tsx` (through App) and `test-setup.ts` import
// it, so component tests render the same English catalog.
void i18next.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  ns: Object.keys(resources.en),
  defaultNS: false,
  nsSeparator: false,
  resources,
  // React escapes what it renders already.
  interpolation: { escapeValue: false },
  initAsync: false,
});
