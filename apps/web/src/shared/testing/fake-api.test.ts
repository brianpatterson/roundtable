import { Round, type InterviewType } from '@roundtable/contract';
import { makeApiClient } from '@roundtable/contract/client';
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { round, serverError, setUpFakeApi } from './fake-api';

// The adapter through its interface: the real typed client, with its `fetch`.
const fake = setUpFakeApi();

const client = () => makeApiClient({ baseUrl: 'http://localhost', fetch: fake.fetch });

describe('the fake API', () => {
  it('leaves the Rounds of accepted, rejected and withdrawn Applications off the Agenda', async () => {
    for (const status of ['accepted', 'rejected', 'withdrawn', 'interviewing'] as const) {
      const { id } = fake.seedApplication({ status, company: status });

      fake.seedRound(id);
    }

    const agenda = await client().agenda();

    expect(agenda.map((r) => r.company)).toEqual(['interviewing']);
  });

  it('fails the request, and the test, when its answer doesn’t encode with the contract', async () => {
    const { id } = fake.seedApplication();

    // SAFETY: deliberately not an Interview type, to break the contract.
    fake.seedRound(id, { interviewType: 'pairing' as InterviewType });

    await expect(client().listRounds(id)).rejects.toThrow();

    const [violation, ...others] = fake.takeViolations();

    expect(others).toEqual([]);
    expect(violation?.message).toContain('applications.listRounds');
    expect(violation?.message).toContain('SchemaError');
    expect(violation?.message).toContain('["interviewType"]');
  });

  it('defaults every field of a Round, so it encodes with the contract as it is', async () => {
    expect(() => Schema.encodeSync(Round)(round())).not.toThrow();

    const { id } = fake.seedApplication();
    const seeded = fake.seedRound(id);

    expect(await client().listRounds(id)).toEqual([seeded]);
  });

  describe('the Skill tree', () => {
    it('is its own Skills unseeded, a subskill unavailable while it or its Skill is archived', async () => {
      const design = fake.seedSkill({ name: 'System design', archivedAt: new Date() });
      const caching = fake.seedSkill({ name: 'Caching', parentId: design.id });
      const algorithms = fake.seedSkill({ name: 'algorithms' });

      const tree = await client().getSkillTree();

      expect(tree.map((node) => [node.name, node.available])).toEqual([
        ['algorithms', true],
        ['System design', false],
      ]);
      expect(tree[1]?.subskills).toMatchObject([
        { id: caching.id, available: false, archivedAt: null },
      ]);
      expect(tree[0]).toMatchObject({ id: algorithms.id, subskills: [], inherited: false });
    });

    it('is what a test seeds, and prep tasks are checked against it', async () => {
      const { id } = fake.seedApplication();
      const seeded = fake.seedRound(id);
      const hidden = crypto.randomUUID();

      fake.seedSkillTree([
        {
          id: hidden,
          name: 'Behavioral',
          inherited: true,
          available: false,
          archivedAt: null,
          interviewTypes: ['behavioral'],
          otherId: null,
          subskills: [],
        },
      ]);

      expect((await client().getSkillTree()).map((node) => node.id)).toEqual([hidden]);
      await expect(
        client().addPrepTask(id, seeded.id, { title: 'Practice', skillId: hidden }),
      ).rejects.toMatchObject({ key: 'skillArchived' });
      await expect(
        client().addPrepTask(id, seeded.id, { title: 'Practice', skillId: crypto.randomUUID() }),
      ).rejects.toMatchObject({ key: 'skillNotFound' });
    });

    it('lets a prep task keep a Skill it names already, unavailable since', async () => {
      const { id } = fake.seedApplication();
      const archived = fake.seedSkill({ name: 'Old', archivedAt: new Date() });

      const task = {
        id: crypto.randomUUID(),
        title: 'Practice',
        skillId: archived.id,
        completedAt: null,
      };

      const seeded = fake.seedRound(id, { prepTasks: [task] });

      const saved = await client().updatePrepTask(id, seeded.id, task.id, {
        title: 'Renamed',
        skillId: archived.id,
      });

      expect(saved.prepTasks).toMatchObject([{ title: 'Renamed', skillId: archived.id }]);
    });
  });

  describe('overrides', () => {
    it('answers with an override’s response, a 500 here', async () => {
      fake.on('applications.list', serverError);

      await expect(client().listApplications()).rejects.toThrow();
      expect(fake.calls()).toEqual([{ endpoint: 'applications.list', status: 500 }]);
      expect(fake.takeViolations()).toEqual([]);
    });

    it('drops the override before the next test', async () => {
      fake.seedApplication({ company: 'Globex' });

      expect((await client().listApplications()).map((a) => a.company)).toEqual(['Globex']);
    });

    it('holds an answer from memory until it’s released', async () => {
      const release = fake.hold('applications.create');

      let answered = false;

      const created = client()
        .createApplication({ company: 'Acme', jobTitle: 'Engineer' })
        .then((application) => {
          answered = true;

          return application;
        });

      await expect.poll(() => fake.received('applications.create')).toHaveLength(1);
      expect(answered).toBe(false);

      release();

      expect((await created).company).toBe('Acme');
      expect(fake.received('applications.create')).toEqual([
        { company: 'Acme', jobTitle: 'Engineer' },
      ]);
    });

    it('answers a held request with the answer it was given, once released', async () => {
      const release = fake.hold('applications.list', serverError);
      const listed = client().listApplications();

      await expect.poll(() => fake.calls()).toHaveLength(1);
      release();

      await expect(listed).rejects.toThrow();
      expect(fake.calls()).toEqual([{ endpoint: 'applications.list', status: 500 }]);
      expect(fake.takeViolations()).toEqual([]);
    });

    it('gives the override the request, its body unread', async () => {
      const seen: { method: string; path: string; body: unknown }[] = [];

      fake.on('applications.create', async (request) => {
        seen.push({
          method: request.method,
          path: new URL(request.url).pathname,
          body: await request.json(),
        });

        return undefined;
      });

      const created = await client().createApplication({ company: 'Acme', jobTitle: 'Engineer' });

      expect(created.company).toBe('Acme');
      expect(seen).toEqual([
        {
          method: 'POST',
          path: '/api/applications',
          body: { company: 'Acme', jobTitle: 'Engineer' },
        },
      ]);
    });
  });

  it('answers 401 once the session has run out, and Better Auth’s session then answers null', async () => {
    fake.expireSessionAfter(1);

    await client().listApplications();
    await expect(client().listApplications()).rejects.toThrow();
    expect(fake.calls().map((call) => call.status)).toEqual([200, 401]);

    const session = await fake.fetch('http://localhost/api/auth/get-session');

    expect(await session.json()).toBeNull();
  });

  it('answers the session with the Theme a test seeds', async () => {
    const before = await fake.fetch('http://localhost/api/auth/get-session');

    // Corporate unless a test seeds another, so the component tests keep Corporate's Frame.
    expect((await before.json()).user.theme).toBe('corporate');

    fake.seedUserTheme(null);

    const after = await fake.fetch('http://localhost/api/auth/get-session');

    expect((await after.json()).user.theme).toBeNull();
  });

  it('stores the Theme me.setTheme is sent, and answers it', async () => {
    expect(await client().setTheme({ theme: 'fantasy' })).toEqual({ theme: 'fantasy' });
    expect(fake.received('me.setTheme')).toEqual([{ theme: 'fantasy' }]);

    const session = await fake.fetch('http://localhost/api/auth/get-session');

    expect((await session.json()).user.theme).toBe('fantasy');
  });

  it('answers Letter for the preferences until a Paper size is stored or seeded', async () => {
    expect(await client().getPreferences()).toEqual({ paperSize: 'letter' });
    expect(await client().updatePreferences({ paperSize: 'a4' })).toEqual({ paperSize: 'a4' });
    expect(fake.received('me.updatePreferences')).toEqual([{ paperSize: 'a4' }]);
    expect(await client().getPreferences()).toEqual({ paperSize: 'a4' });

    fake.seedPaperSize('letter');

    expect(await client().getPreferences()).toEqual({ paperSize: 'letter' });
  });

  it('holds or fails the preferences through an override, storing nothing that failed', async () => {
    let release = () => {};

    const held = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined);
    });

    fake.on('me.getPreferences', () => held);

    let answered = false;

    const read = client()
      .getPreferences()
      .then((preferences) => {
        answered = true;

        return preferences;
      });

    await expect.poll(() => fake.received('me.getPreferences')).toHaveLength(1);
    expect(answered).toBe(false);
    release();
    expect(await read).toEqual({ paperSize: 'letter' });

    fake.on('me.updatePreferences', serverError);

    await expect(client().updatePreferences({ paperSize: 'a4' })).rejects.toThrow();
    fake.off('me.getPreferences');
    expect(await client().getPreferences()).toEqual({ paperSize: 'letter' });
  });

  it('imports a draft as the API does: frozen as a Version, then replaced', async () => {
    const { id } = fake.seedPersona();
    const draft = fake.seedDocument(id, 'resume', 'Old');

    const imported = await client().importDocument(id, 'resume', {
      text: 'New',
      revision: draft.revision,
      label: 'Before import',
    });

    expect(imported.document).toMatchObject({ text: 'New', revision: draft.revision + 1 });
    expect(imported.version).toMatchObject({ number: 1, label: 'Before import' });
    expect(imported.version).not.toHaveProperty('text');
    expect((await client().getVersion(imported.version?.id ?? '')).text).toBe('Old');
    expect(await client().getDocument(id, 'resume')).toMatchObject({ text: 'New' });
  });

  it('answers no Version when importing into an empty draft', async () => {
    const { id } = fake.seedPersona();

    const imported = await client().importDocument(id, 'resume', {
      text: 'New',
      revision: 0,
      label: '',
    });

    expect(imported.version).toBeNull();
    expect(imported.document).toMatchObject({ text: 'New', revision: 1 });
    expect(await client().listVersions(id, 'resume')).toEqual([]);
  });

  it('refuses an import from a stale revision, changing nothing', async () => {
    const { id } = fake.seedPersona();

    fake.seedDocument(id, 'resume', 'Old');

    const stored = fake.seedDocument(id, 'resume', 'Newer');

    await expect(
      client().importDocument(id, 'resume', { text: 'New', revision: 1, label: '' }),
    ).rejects.toMatchObject({ key: 'draftChanged' });
    expect(await client().getDocument(id, 'resume')).toEqual(stored);
    expect(await client().listVersions(id, 'resume')).toEqual([]);
  });

  it('stores what it’s told, inferring nothing from a new Round', async () => {
    const { id } = fake.seedApplication({ status: 'applied' });
    const earlier = fake.seedRound(id);

    await client().createRound(id, { interviewType: 'coding' });

    expect(fake.application(id)?.status).toBe('applied');
    expect(fake.rounds(id)[0]).toEqual(earlier);
  });
});
