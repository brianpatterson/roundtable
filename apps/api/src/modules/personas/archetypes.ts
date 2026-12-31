// The Archetype files as a service (ADR-0134): the one place personas' services get them from, so
// a test builds them with a fixture of its own. personas' `index.ts` gives the app the real files.
import { Context, Effect, Layer } from 'effect';
import { ArchetypeNotFound, type Archetype } from '@roundtable/contract';
import type { ArchetypeFiles } from './archetypes/types.js';

/** By id, ignoring case, as Postgres compares uuids. */
const byId = (a: string, b: string) => {
  const left = a.toLowerCase();
  const right = b.toLowerCase();

  return left < right ? -1 : left > right ? 1 : 0;
};

/**
 * `ids`, a Persona's Archetypes as stored, in the order a Persona answers them: the files' order,
 * then the ids the files don't have, by id.
 */
export const inFileOrder = (files: ArchetypeFiles, ids: readonly string[]): string[] => {
  const position = new Map(
    files.archetypes.map((archetype, index) => [archetype.id.toLowerCase(), index]),
  );

  const at = (id: string) => position.get(id.toLowerCase()) ?? files.archetypes.length;

  return ids.toSorted((a, b) => at(a) - at(b) || byId(a, b));
};

/**
 * The Archetype ids to store for a Persona, given the ones `sent` and the ones it's based on
 * `already`, or `ArchetypeNotFound`: an id the files have is taken unless it's retired, and one
 * that's retired, or that the files don't have, only when the Persona has it already. Ids are
 * compared ignoring case; each is kept once, in lower case, as Postgres stores a uuid.
 */
export const checkArchetypes = (
  files: ArchetypeFiles,
  sent: readonly string[],
  already: readonly string[],
): Effect.Effect<readonly string[], ArchetypeNotFound> =>
  Effect.gen(function* () {
    const held = new Set(already.map((id) => id.toLowerCase()));
    const kept = new Set<string>();

    for (const id of sent.map((each) => each.toLowerCase())) {
      const archetype = files.archetypes.find((each) => each.id.toLowerCase() === id);

      if (!held.has(id) && (archetype === undefined || archetype.retired === true)) {
        return yield* new ArchetypeNotFound();
      }

      kept.add(id);
    }

    return [...kept];
  });

/** The Archetype files, and the Archetypes as `GET /api/archetypes` lists them. */
export class Archetypes extends Context.Service<
  Archetypes,
  {
    readonly files: ArchetypeFiles;
    /** Every Archetype, in the files' order, retired ones included. */
    readonly list: () => Effect.Effect<readonly Archetype[]>;
  }
>()('roundtable/Archetypes') {
  /** The service for `files`: personas' `index.ts` gives it the real ones. */
  static readonly layer = (files: ArchetypeFiles) =>
    Layer.succeed(
      Archetypes,
      Archetypes.of({
        files,
        list: () =>
          Effect.succeed(
            files.archetypes.map((archetype) => ({
              id: archetype.id,
              name: archetype.name,
              skillIds: [...archetype.skillIds],
              retired: archetype.retired === true,
            })),
          ),
      }),
    );
}
