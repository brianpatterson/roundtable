// Pins which strings the API's Stryker ignorer (apps/api/stryker-effect-ignorer.mjs, ADR-0027) hides,
// through Stryker's own instrumenter: too few files tickets nobody can fix, too many hides real
// survivors. Run by scripts/test-stryker-effect-ignorer.sh, which CI's script tests run.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { strykerPlugins } from '../../apps/api/stryker-effect-ignorer.mjs';
import { loadInstrumenter } from './disables.mjs';

const instrumenter = await loadInstrumenter(join(import.meta.dirname, '../../apps/api'));

/** The status of the one string mutant in `content`. */
async function status(content) {
  const { mutants } = await instrumenter.instrument([{ name: 'a.ts', content, mutate: true }], {
    plugins: null,
    excludedMutations: [],
    ignorers: strykerPlugins.map(({ value }) => value),
  });

  const strings = mutants.filter(({ mutatorName }) => mutatorName === 'StringLiteral');
  assert.equal(strings.length, 1, content);

  return strings[0].status;
}

for (const content of [
  "const a = Effect.fn('Mailer.send');",
  "const a = create().pipe(Effect.withSpan('Library.create'));",
  "class Mailer extends Context.Service<Mailer>()('roundtable/Mailer') {}",
]) {
  test(`hides the name in: ${content}`, async () => {
    assert.equal(await status(content), 'Ignored');
  });
}

for (const content of [
  "const a = Effect.fail('not found');",
  "const a = Effect.fn(name, 'second');",
  "const a = log('Library.create');",
  "class Gone extends Schema.TaggedError<Gone>()('Gone', fields) {}",
]) {
  test(`leaves the string in: ${content}`, async () => {
    assert.notEqual(await status(content), 'Ignored');
  });
}
