// The Archetype service's own rules (ADR-0134), on the fixture's files: the order a Persona's
// Archetypes are answered in, and the list `GET /api/archetypes` answers. No database: these are
// pure. What a Persona stores is in inheritance.test.ts, through personas' services.
import { describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { FIXTURE, IDS } from './archetype-fixture.js';
import { Archetypes, inFileOrder } from './archetypes.js';

/** Ids the fixture doesn't have, with letters, so their case can differ. */
const lowerB = 'b0000000-0000-4000-8000-000000000000';
const upperA = 'A0000000-0000-4000-8000-000000000000';

describe('the order a Persona answers its Archetypes in', () => {
  it('puts a known Archetype before an unknown one whose id sorts first', () => {
    const first = '00000000-0000-4000-8000-000000000000';

    expect(inFileOrder(FIXTURE, [first, IDS.frontend])).toEqual([IDS.frontend, first]);
    expect(inFileOrder(FIXTURE, [first, IDS.retiredArchetype, IDS.backend])).toEqual([
      IDS.backend,
      IDS.retiredArchetype,
      first,
    ]);
  });

  it('keeps the files’ order when it isn’t the ids’ order', () => {
    const files = { ...FIXTURE, archetypes: FIXTURE.archetypes.toReversed() };

    expect(inFileOrder(files, [IDS.backend, IDS.frontend, IDS.retiredArchetype])).toEqual([
      IDS.retiredArchetype,
      IDS.frontend,
      IDS.backend,
    ]);
  });

  it('sorts unknown ids ignoring case, whichever order they come in', () => {
    expect(inFileOrder(FIXTURE, [lowerB, upperA])).toEqual([upperA, lowerB]);
    expect(inFileOrder(FIXTURE, [upperA, lowerB])).toEqual([upperA, lowerB]);
  });

  it('keeps ids that differ only in case in the order they came', () => {
    const lowerA = upperA.toLowerCase();

    expect(inFileOrder(FIXTURE, [upperA, lowerA])).toEqual([upperA, lowerA]);
    expect(inFileOrder(FIXTURE, [lowerA, upperA])).toEqual([lowerA, upperA]);
  });

  it('finds a known Archetype whatever the case of its id', () => {
    expect(inFileOrder(FIXTURE, [IDS.frontend.toUpperCase(), IDS.backend])).toEqual([
      IDS.backend,
      IDS.frontend.toUpperCase(),
    ]);
  });
});

describe('the Archetypes listed', () => {
  const list = () =>
    Effect.runSync(
      Archetypes.use((service) => service.list()).pipe(Effect.provide(Archetypes.layer(FIXTURE))),
    );

  it('are every one in the files’ order, saying which are retired', () => {
    expect(list()).toEqual([
      {
        id: IDS.backend,
        name: 'Backend',
        skillIds: [IDS.design, IDS.algorithms, IDS.retiredSkill],
        retired: false,
      },
      { id: IDS.frontend, name: 'Frontend', skillIds: [IDS.algorithms], retired: false },
      { id: IDS.retiredArchetype, name: 'Old kind', skillIds: [IDS.accessibility], retired: true },
    ]);
  });
});
