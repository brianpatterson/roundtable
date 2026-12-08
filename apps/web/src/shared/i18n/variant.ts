/**
 * A language variant of a catalog, such as Fantasy's (ADR-0100): any of the catalog's keys, at any
 * depth, with text of its own. i18next reads every other key, and its plurals, from the catalog.
 */
export type CatalogVariant<Catalog> = {
  readonly [Key in keyof Catalog]?: Catalog[Key] extends string
    ? string
    : CatalogVariant<Catalog[Key]>;
};
