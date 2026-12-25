// Fork access (./fork-access.ts): the rules for reaching an Application's Fork, pinned once
// through all eight Fork and Suggestion routes that use it, and `forkToRead`, `forkToChange` and
// `forkToSuggest` through their own interface, as the routes and the Connector call them. What each route then does with the Fork is in
// forks.test.ts and suggestions.test.ts. Through the API, on the real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Effect, Schema } from 'effect';
import {
  ApplicationHasNoPersona,
  ApplicationNotFound,
  ApplicationSent,
  ForkNotFound,
  type DocumentKind,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import {
  env,
  saveJobDescriptionAsClaude,
  seedSuggestions,
  setupTestApp,
  signUp,
  suggestionRecords,
  type InjectResponse,
  type Json,
} from '#test/helpers';
import { forkToChange, forkToRead } from './fork-access.js';
import { forkToSuggest } from './index.js';

const t = setupTestApp();

interface User {
  readonly cookie: string;
  readonly id: string;
}

let me: User;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  me = await newUser();
});

afterAll(() => t.close());

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

const RESUME = 'Ada Lovelace\nShipped the analytical engine.';

async function newUser(email?: string): Promise<User> {
  const { cookie, user } = await signUp(t, email);

  return { cookie, id: user.id };
}

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
  as: User = me,
) {
  return t.inject({ method, url, payload, headers: { cookie: as.cookie } });
}

/** Expects `res` to be `status` with the error `schema` decodes. */
function expectError(
  res: InjectResponse,
  status: number,
  schema: Schema.Decoder<unknown> & Schema.Top,
) {
  expect(res.statusCode).toBe(status);
  expect(() => Schema.decodeUnknownSync(schema)(res.json())).not.toThrow();
}

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

const suggestionsUrl = (applicationId: string) => `${forkUrl(applicationId, 'resume')}/suggestions`;

interface Route {
  readonly name: string;
  /** Whether it changes the Fork, and so needs the Application saved. */
  readonly write: boolean;
  readonly call: (applicationId: string, suggestionId: string, as: User) => Promise<InjectResponse>;
}

/** The eight Fork and Suggestion routes. Tailoring asks for the cover letter, which has no Fork yet. */
const routes: readonly Route[] = [
  {
    name: 'tailorFork',
    write: true,
    call: (id, _, as) => request('POST', forkUrl(id, 'cover-letter'), undefined, as),
  },
  {
    name: 'getFork',
    write: false,
    call: (id, _, as) => request('GET', forkUrl(id, 'resume'), undefined, as),
  },
  {
    name: 'putFork',
    write: true,
    call: (id, _, as) =>
      request('PUT', forkUrl(id, 'resume'), { text: 'Changed', revision: 1 }, as),
  },
  {
    name: 'discardFork',
    write: true,
    call: (id, _, as) => request('DELETE', forkUrl(id, 'resume'), undefined, as),
  },
  {
    name: 'listSuggestions',
    write: false,
    call: (id, _, as) => request('GET', suggestionsUrl(id), undefined, as),
  },
  {
    name: 'acceptSuggestion',
    write: true,
    call: (id, suggestionId, as) =>
      request('POST', `${suggestionsUrl(id)}/${suggestionId}/accept`, { revision: 1 }, as),
  },
  {
    name: 'acceptAllSuggestions',
    write: true,
    call: (id, suggestionId, as) =>
      request(
        'POST',
        `${suggestionsUrl(id)}/accept-all`,
        { revision: 1, ids: [suggestionId], includeNewClaims: true },
        as,
      ),
  },
  {
    name: 'dismissSuggestion',
    write: true,
    call: (id, suggestionId, as) =>
      request('DELETE', `${suggestionsUrl(id)}/${suggestionId}`, undefined, as),
  },
];

async function createPersona(as: User = me) {
  const created = await request('POST', '/api/personas', { name: 'Backend' }, as);

  expect(created.statusCode).toBe(201);

  const personaId = created.json<{ id: string }>().id;

  for (const kind of ['resume', 'cover-letter']) {
    const saved = await request(
      'PUT',
      `/api/personas/${personaId}/documents/${kind}`,
      { text: RESUME, revision: 0 },
      as,
    );

    expect(saved.statusCode).toBe(200);
  }

  return personaId;
}

async function createApplication(fields: { readonly [key: string]: Json } = {}, as: User = me) {
  const res = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'saved', ...fields },
    as,
  );

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

interface Forked {
  readonly personaId: string;
  readonly applicationId: string;
  readonly suggestionId: string;
}

/** A saved Application of `as`'s with a Persona, a tailored resume Fork and one pending Suggestion. */
async function forked(as: User = me): Promise<Forked> {
  const personaId = await createPersona(as);
  const applicationId = await createApplication({ personaId }, as);
  const tailored = await request('POST', forkUrl(applicationId, 'resume'), undefined, as);

  expect(tailored.statusCode).toBe(201);

  const [suggestion] = await seedSuggestions(as.id, personaId, applicationId, 'resume', [
    { passage: 'Shipped', replacement: 'Launched', reason: 'Stronger', newClaim: false },
  ]);

  return { personaId, applicationId, suggestionId: suggestion?.id ?? '' };
}

const send = async (applicationId: string) => {
  const res = await request('PATCH', `/api/applications/${applicationId}`, { status: 'applied' });

  expect(res.statusCode).toBe(200);
};

/** Everything the routes could change about `forked`'s Forks, as its owner sees it. */
async function state({ personaId, applicationId, suggestionId }: Forked) {
  const read = async (url: string) => {
    const res = await request('GET', url);

    return { status: res.statusCode, body: res.json<Json>() };
  };

  return {
    resume: await read(forkUrl(applicationId, 'resume')),
    coverLetter: await read(forkUrl(applicationId, 'cover-letter')),
    pending: await read(suggestionsUrl(applicationId)),
    versions: await Promise.all(
      ['resume', 'cover-letter'].map((kind) =>
        read(`/api/personas/${personaId}/documents/${kind}/versions`),
      ),
    ),
    records: await suggestionRecords(t, [suggestionId]),
  };
}

describe('another user’s Application', () => {
  it('is ApplicationNotFound on every Fork and Suggestion route, as a missing one is, and changes nothing', async () => {
    const mine = await forked();
    const before = await state(mine);
    const other = await newUser('other@example.com');

    for (const id of [mine.applicationId, MISSING_ID]) {
      for (const route of routes) {
        const res = await route.call(id, mine.suggestionId, other);

        expect({ route: route.name, status: res.statusCode }).toEqual({
          route: route.name,
          status: 404,
        });
        expectError(res, 404, ApplicationNotFound);
      }
    }

    expect(await state(mine)).toEqual(before);
  });
});

describe('a sent Application', () => {
  it('is ApplicationSent on every write route, changing nothing', async () => {
    const mine = await forked();

    await send(mine.applicationId);

    const before = await state(mine);

    for (const route of routes.filter(({ write }) => write)) {
      const res = await route.call(mine.applicationId, mine.suggestionId, me);

      expect({ route: route.name, status: res.statusCode }).toEqual({
        route: route.name,
        status: 409,
      });
      expectError(res, 409, ApplicationSent);
    }

    expect(await state(mine)).toEqual(before);
  });

  it('still answers getFork with the Fork, marked sent, and listSuggestions with none', async () => {
    const mine = await forked();

    const fork = (await request('GET', forkUrl(mine.applicationId, 'resume'))).json<
      Record<string, Json>
    >();

    await send(mine.applicationId);

    const read = await request('GET', forkUrl(mine.applicationId, 'resume'));

    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ ...fork, sentAt: expect.any(String) });

    const listed = await request('GET', suggestionsUrl(mine.applicationId));

    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual([]);
  });
});

describe('an Application with no Persona', () => {
  it('is ApplicationHasNoPersona to tailor, and ForkNotFound on every other route', async () => {
    const applicationId = await createApplication();

    for (const route of routes) {
      const res = await route.call(applicationId, crypto.randomUUID(), me);

      if (route.name === 'tailorFork') expectError(res, 409, ApplicationHasNoPersona);
      else expectError(res, 404, ForkNotFound);
    }
  });
});

// The routes can't tell these rules from personas' own answer: asked about a null Persona,
// personas finds no Fork either. So the rules are pinned here too, through each function's own
// interface, as the routes call them.
describe.each([
  { name: 'forkToRead', resolveFork: forkToRead },
  { name: 'forkToChange', resolveFork: forkToChange },
])('$name', ({ resolveFork }) => {
  const resolve = (userId: string, applicationId: string) =>
    Database.use((db) => resolveFork(db, userId, applicationId)).pipe(
      Effect.provide(Database.layer(env.DATABASE_URL)),
    );

  it('answers the user’s id, the Persona’s id and the Application’s id of a saved Application', async () => {
    const personaId = await createPersona();
    const applicationId = await createApplication({ personaId });

    expect(await Effect.runPromise(resolve(me.id, applicationId))).toEqual({
      userId: me.id,
      personaId,
      applicationId,
    });
  });

  it('is ForkNotFound for an Application with no Persona, before personas is asked', async () => {
    const applicationId = await createApplication();

    expect(await Effect.runPromise(Effect.flip(resolve(me.id, applicationId)))).toBeInstanceOf(
      ForkNotFound,
    );
  });
});

describe('forkToSuggest', () => {
  /** Calls `forkToSuggest` as the Connector will, with the app's database. */
  const resolve = (userId: string, applicationId: string) =>
    Database.use((db) => forkToSuggest(db, userId, applicationId)).pipe(
      Effect.provide(Database.layer(env.DATABASE_URL)),
    );

  const answer = (userId: string, applicationId: string) =>
    Effect.runPromise(resolve(userId, applicationId));

  const failure = (userId: string, applicationId: string) =>
    Effect.runPromise(Effect.flip(resolve(userId, applicationId)));

  it('answers the user’s id, the Persona’s id and, as quotable, the Job description the user saved', async () => {
    const personaId = await createPersona();
    const applicationId = await createApplication({ personaId });

    const saved = await request('PUT', `/api/applications/${applicationId}/job-description`, {
      text: 'We ship engines.',
    });

    expect(saved.statusCode).toBe(200);
    expect(await answer(me.id, applicationId)).toEqual({
      userId: me.id,
      personaId,
      applicationId,
      quotable: 'We ship engines.',
    });
  });

  it('answers a null quotable for no Job description', async () => {
    const personaId = await createPersona();
    const applicationId = await createApplication({ personaId });

    expect(await answer(me.id, applicationId)).toMatchObject({ personaId, quotable: null });
  });

  it('answers a null quotable for a Job description Claude saved, and the text once the user saves it', async () => {
    const personaId = await createPersona();
    const applicationId = await createApplication({ personaId });

    await saveJobDescriptionAsClaude(me.id, applicationId, 'We ship engines.');

    expect(await answer(me.id, applicationId)).toMatchObject({ personaId, quotable: null });

    await request('PUT', `/api/applications/${applicationId}/job-description`, {
      text: 'We ship engines.',
    });

    expect(await answer(me.id, applicationId)).toMatchObject({
      personaId,
      quotable: 'We ship engines.',
    });
  });

  it('is ApplicationNotFound for another user’s or a missing one, ApplicationSent for a sent one, ForkNotFound with no Persona', async () => {
    const personaId = await createPersona();
    const sent = await createApplication({ personaId });
    const other = await newUser('other@example.com');

    await send(sent);

    expect(await failure(other.id, sent)).toBeInstanceOf(ApplicationNotFound);
    expect(await failure(me.id, MISSING_ID)).toBeInstanceOf(ApplicationNotFound);
    expect(await failure(me.id, sent)).toBeInstanceOf(ApplicationSent);
    expect(await failure(me.id, await createApplication())).toBeInstanceOf(ForkNotFound);
  });
});
