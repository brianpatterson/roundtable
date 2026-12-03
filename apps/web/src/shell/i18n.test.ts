import { Exit, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { resources } from './i18n';

// Every module's catalog, found on disk rather than listed by hand, so a new module's can't be
// left out of the assembly (ADR-0102).
const moduleCatalogs = import.meta.glob<{ en: unknown }>('../modules/*/en.ts', { eager: true });

const moduleIndexes = import.meta.glob<{ en?: unknown }>('../modules/*/index.ts', { eager: true });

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
    const modules = Object.keys(moduleCatalogs).map(moduleName);

    expect(modules.length).toBeGreaterThan(0);

    for (const [path, catalog] of Object.entries(moduleCatalogs)) {
      const name = moduleName(path);

      expect(name && Object.hasOwn(resources.en, name), `${name} is assembled`).toBe(true);
      expect(Object.entries(resources.en).find(([ns]) => ns === name)?.[1]).toBe(catalog.en);
      expect(moduleIndexes[`../modules/${name}/index.ts`]?.en, `${name}'s index exports it`).toBe(
        catalog.en,
      );
    }
  });

  it('assemble only the modules’ catalogs, the shell’s and shared errors', () => {
    const modules = Object.keys(moduleCatalogs).map(moduleName);

    expect(Object.keys(resources.en).sort()).toEqual([...modules, 'errors', 'shell'].sort());
  });

  it('hold only text that isn’t blank', () => {
    for (const [namespace, catalog] of Object.entries(resources.en)) {
      expect(Exit.isSuccess(Schema.decodeUnknownExit(Catalog)(catalog)), namespace).toBe(true);
    }
  });
});
