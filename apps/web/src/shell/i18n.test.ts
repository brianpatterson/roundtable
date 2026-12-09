import { Exit, Schema } from 'effect';
import i18next from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FANTASY_LANGUAGE, resources } from './i18n';

// Every module's catalog, found on disk rather than listed by hand, so a new module's can't be
// left out of the assembly (ADR-0102).
const moduleCatalogs = import.meta.glob<{ en: unknown }>('../modules/*/en.ts', { eager: true });

const moduleFantasyCatalogs = import.meta.glob<{ enFantasy: unknown }>(
  '../modules/*/en.fantasy.ts',
  { eager: true },
);

const moduleIndexes = import.meta.glob<{ en?: unknown; enFantasy?: unknown }>(
  '../modules/*/index.ts',
  { eager: true },
);

const moduleName = (path: string) => /^\.\.\/modules\/([^/]+)\//.exec(path)?.[1];

// What a catalog may hold: text that isn't blank, or more keys.
interface Catalog {
  readonly [key: string]: string | Catalog;
}

const Text = Schema.String.check(
  Schema.makeFilter((value: string) => (value.trim() === '' ? 'must not be blank' : undefined)),
);

const Catalog: Schema.Codec<Catalog> = Schema.Record(
  Schema.String,
  Schema.Union([Text, Schema.suspend(() => Catalog)]),
);

describe('the catalogs', () => {
  it('assemble every module’s catalog under the module’s name, as its index exports it', () => {
    const modules = Object.keys(moduleIndexes).map(moduleName);

    expect(modules.length).toBeGreaterThan(0);

    for (const name of modules) {
      const catalog = moduleCatalogs[`../modules/${name}/en.ts`]?.en;

      expect(catalog, `${name} has an en.ts`).toBeDefined();
      expect(moduleIndexes[`../modules/${name}/index.ts`]?.en, `${name}'s index exports it`).toBe(
        catalog,
      );
      expect(Object.entries(resources.en).find(([ns]) => ns === name)?.[1], name).toBe(catalog);
    }
  });

  it('assemble only the modules’ catalogs, the shell’s and shared errors', () => {
    const modules = Object.keys(moduleIndexes).map(moduleName);

    expect(Object.keys(resources.en).sort()).toEqual([...modules, 'errors', 'shell'].sort());
  });

  it('assemble every module’s Fantasy variant under the module’s name, as its index exports it', () => {
    const modules = Object.keys(moduleFantasyCatalogs).map(moduleName);

    expect(modules.length).toBeGreaterThan(0);

    for (const name of modules) {
      const catalog = moduleFantasyCatalogs[`../modules/${name}/en.fantasy.ts`]?.enFantasy;

      expect(moduleIndexes[`../modules/${name}/index.ts`]?.enFantasy, `${name}'s index`).toBe(
        catalog,
      );
      expect(
        Object.entries(resources[FANTASY_LANGUAGE]).find(([ns]) => ns === name)?.[1],
        name,
      ).toBe(catalog);
    }

    expect(Object.keys(resources[FANTASY_LANGUAGE]).sort()).toEqual([...modules, 'shell'].sort());
  });

  it('reject blank text at any depth', () => {
    expect(Exit.isSuccess(Schema.decodeUnknownExit(Catalog)({ a: { b: 'Save' } }))).toBe(true);
    expect(Exit.isSuccess(Schema.decodeUnknownExit(Catalog)({ a: { b: ' ' } }))).toBe(false);
  });

  it('hold only text that isn’t blank', () => {
    for (const [language, namespaces] of Object.entries(resources)) {
      for (const [namespace, catalog] of Object.entries(namespaces)) {
        expect(
          Exit.isSuccess(Schema.decodeUnknownExit(Catalog)(catalog)),
          `${language} ${namespace}`,
        ).toBe(true);
      }
    }
  });
});

const isText = Schema.is(Text);

const parseCatalog = Schema.decodeUnknownSync(Catalog);

/** A catalog's text by its full key, `agendaPage.title`. */
function flatten(catalog: Catalog, prefix = ''): Map<string, string> {
  const entries = new Map<string, string>();

  for (const [key, value] of Object.entries(catalog)) {
    if (isText(value)) entries.set(prefix + key, value);
    else for (const entry of flatten(value, `${prefix}${key}.`)) entries.set(...entry);
  }

  return entries;
}

const PLURAL = /_(zero|one|two|few|many|other)$/;

/** What a translation must keep: its placeholders and its `<Trans>` components. */
const slots = (text: string) =>
  [...text.matchAll(/\{\{(\w+)\}\}|<\/?(\w+)>/g)].map(([slot]) => slot).sort();

/** The plural forms each key of a catalog has, by the key without its suffix. */
function pluralForms(keys: Iterable<string>): Map<string, string[]> {
  const forms = new Map<string, string[]>();

  for (const key of keys) {
    const form = PLURAL.exec(key)?.[1];
    const base = key.replace(PLURAL, '');

    if (form) forms.set(base, [...(forms.get(base) ?? []), form]);
  }

  return forms;
}

// Agenda, Application, Round and Prep, as words in any case or plural: the four terms Fantasy
// renames (GLOSSARY.md). Placeholders and `<Trans>` components' names aren't words a user reads.
const RENAMED = /\b(agenda|applications?|rounds?|prep)\b/i;

const words = (text: string) => text.replace(/\{\{\w+\}\}|<\/?\w+>/g, ' ');

// English values that name one of the four in another sense, which Fantasy leaves as they are, by
// `namespace.key`.
// "prepare" and "Roundtable" aren't the words, so none does yet.
const NOT_RENAMED: readonly string[] = [];

describe('Fantasy’s labels', () => {
  it('read Fantasy’s text where it has its own, and English everywhere else', async () => {
    await i18next.changeLanguage(FANTASY_LANGUAGE);

    // Fantasy's words, then English's: i18next would fall back to `en` from the language's first
    // part even without `fallbackLng`, so this pins the chain itself, not only its outcome.
    expect(i18next.languages).toEqual([FANTASY_LANGUAGE, 'en']);
    expect(i18next.options.fallbackLng).toEqual({ [FANTASY_LANGUAGE]: ['en'], default: ['en'] });

    const applications = i18next.getFixedT(null, 'applications');
    const personas = i18next.getFixedT(null, 'personas');

    expect(applications('agendaPage.title')).toBe('Adventure Log');
    expect(applications('common.cancel')).toBe('Cancel');
    expect(personas('personasPage.skill', { count: 2 })).toBe('2 skills');

    await i18next.changeLanguage('en');

    expect(i18next.getFixedT(null, 'applications')('agendaPage.title')).toBe('Agenda');
  });

  it('override only English keys, with the same placeholders and plural forms', () => {
    for (const [namespace, catalog] of Object.entries(resources[FANTASY_LANGUAGE])) {
      const english = flatten(
        parseCatalog(Object.entries(resources.en).find(([ns]) => ns === namespace)?.[1]),
      );

      const fantasy = flatten(parseCatalog(catalog));

      for (const [key, text] of fantasy) {
        const englishText = english.get(key);

        expect(englishText, `${namespace} ${key} is in English`).toBeDefined();
        expect(slots(text), `${namespace} ${key}`).toEqual(slots(englishText ?? ''));
      }

      const englishForms = pluralForms(english.keys());

      for (const [key, forms] of pluralForms(fantasy.keys())) {
        expect(forms.sort(), `${namespace} ${key}`).toEqual(englishForms.get(key)?.sort());
      }
    }
  });

  it('rename Agenda, Application, Round and Prep everywhere but errors', () => {
    for (const [namespace, catalog] of Object.entries(resources.en)) {
      if (namespace === 'errors') continue;

      const fantasy = flatten(
        parseCatalog(
          Object.entries(resources[FANTASY_LANGUAGE]).find(([ns]) => ns === namespace)?.[1] ?? {},
        ),
      );

      for (const [key, text] of flatten(parseCatalog(catalog))) {
        if (!RENAMED.test(words(text)) || NOT_RENAMED.includes(`${namespace}.${key}`)) continue;

        const fantasyText = fantasy.get(key);

        expect(fantasyText, `${namespace} ${key}: "${text}" has a Fantasy override`).toBeDefined();
        expect(words(fantasyText ?? ''), `${namespace} ${key} in Fantasy`).not.toMatch(RENAMED);
      }
    }
  });
});

// The first render is in the cached Theme's words (ADR-0100): `shell/i18n.ts` starts i18next on
// the cached Theme's language before anything renders. `test-setup.ts` has loaded it already, so
// each case caches a Theme, loads it again into fresh modules, and reads that fresh i18next.
describe('the first language', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  const startWith = async (cached: string | null) => {
    if (cached !== null) window.localStorage.setItem('roundtable.look', cached);

    vi.resetModules();
    await import('./i18n');

    return (await import('i18next')).default;
  };

  it.each([
    ['fantasy', FANTASY_LANGUAGE],
    ['corporate', 'en'],
    // No cached Theme, or one this build doesn't have: the default, Fantasy.
    [null, FANTASY_LANGUAGE],
    ['gothic', FANTASY_LANGUAGE],
  ])('is the cached Theme’s: %j starts i18next on %s', async (cached, language) => {
    const fresh = await startWith(cached);

    expect(fresh.language).toBe(language);
  });

  it('is the default Theme’s, Fantasy’s, when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    try {
      const fresh = await startWith(null);

      expect(fresh.language).toBe(FANTASY_LANGUAGE);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
