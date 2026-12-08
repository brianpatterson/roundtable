import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readTheme, type Theme } from '../design-system';
import { en as applications, enFantasy as applicationsFantasy } from '../modules/applications';
import { en as identity } from '../modules/identity';
import { en as personas, enFantasy as personasFantasy } from '../modules/personas';
import { en as support } from '../modules/support';
import { en as errors } from '../shared/i18n';
import { en as shell } from './en';
import { enFantasy as shellFantasy } from './en.fantasy';

/**
 * Fantasy's labels (ADR-0100): an i18next language variant of English holding only the keys whose
 * text names an Agenda, an Application, a Round or Prep. Every other key, and every plural it
 * doesn't override, falls back to `en`. `<html lang>` stays `en`: the words are still English.
 */
export const FANTASY_LANGUAGE = 'en-x-fantasy';

// The UI's text (ADR-0100), one namespace per module (ADR-0102), plus the shell's own and
// shared/'s `errors`. This is the only list of namespaces: a new module's catalog is added here,
// and its Fantasy variant too when its text names one of Fantasy's words. `errors` has none:
// error messages stay plain.
export const resources = {
  en: { applications, errors, identity, personas, shell, support },
  [FANTASY_LANGUAGE]: {
    applications: applicationsFantasy,
    personas: personasFantasy,
    shell: shellFantasy,
  },
} as const;

export type Language = keyof typeof resources;

/**
 * The language each Theme's words are in. Fantasy's joins when Fantasy joins `THEMES` (UX rework
 * step 5, piece 5a): until then `readTheme()` turns a cached `fantasy` into Corporate.
 */
export const LANGUAGES: Record<Theme, Language> = {
  corporate: 'en',
};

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
// it, so component tests render the same English catalog. The first render is already in the
// cached Theme's words: an effect would be too late, since children's layout effects run before the
// shell's and react-i18next listens for a change only in a passive effect, so English would paint
// first. After that, `App` changes the language with the Theme.
void i18next.use(initReactI18next).init({
  lng: LANGUAGES[readTheme()],
  fallbackLng: { [FANTASY_LANGUAGE]: ['en'], default: ['en'] },
  ns: Object.keys(resources.en),
  defaultNS: false,
  nsSeparator: false,
  resources,
  // React escapes what it renders already.
  interpolation: { escapeValue: false },
  initAsync: false,
});
