// The web app's typed client (packages/shared/src/client.ts) against the real server: the same
// code the browser runs, with fetch pointed at the app in-process instead of the network.
import { sql } from 'drizzle-orm';
import { Schema } from 'effect';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ApplicationNotFound,
  LosesOwnItems,
  MAX_DOCUMENT_TEXT,
  MAX_PERSONAS,
  MAX_PERSONA_SKILLS,
  MAX_SKILLS,
  MAX_TAGS,
  Unauthorized,
  isApplicationId,
} from '@roundtable/contract';
import { ApiError, makeApiClient } from '@roundtable/contract/client';
import { saveJobDescriptionAsClaude, seedSuggestions, setupTestApp, signUp } from './helpers.js';

const t = setupTestApp();

const clientFor = (cookie?: string) =>
  makeApiClient({ baseUrl: 'http://localhost', fetch: t.fetchAs(cookie) });

let api: ReturnType<typeof clientFor>;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  api = clientFor((await signUp(t)).cookie);
});

afterAll(() => t.close());

describe('the web client', () => {
  it('creates, lists, updates and deletes, with dates decoded', async () => {
    const created = await api.createApplication({ company: ' Acme ', jobTitle: 'SWE' });

    expect(created).toMatchObject({ company: 'Acme', jobTitle: 'SWE', status: 'applied' });
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.appliedAt).toEqual(created.createdAt);

    const updated = await api.updateApplication(created.id, { status: 'offer' });

    expect(updated.status).toBe('offer');
    expect(updated.appliedAt).toEqual(created.appliedAt);
    expect(await api.listApplications()).toEqual([updated]);
    expect(await api.getApplication(created.id)).toEqual(updated);

    const saved = await api.createApplication({
      company: 'Globex',
      jobTitle: 'SWE',
      status: 'saved',
    });

    expect(saved).toMatchObject({ status: 'saved', appliedAt: null });

    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    expect(
      await api.updateApplication(saved.id, { status: 'applied', appliedAt: lastWeek }),
    ).toMatchObject({ status: 'applied', appliedAt: lastWeek });

    await api.deleteApplication(saved.id);
    await api.deleteApplication(created.id);
    expect(await api.listApplications()).toEqual([]);
  });

  it('adds, lists and deletes Rounds, with dates decoded', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'system_design' });

    expect(round).toMatchObject({ applicationId: application.id, interviewType: 'system_design' });
    expect(round.createdAt).toBeInstanceOf(Date);
    expect(await api.listRounds(application.id)).toEqual([round]);

    await api.deleteRound(application.id, round.id);
    expect(await api.listRounds(application.id)).toEqual([]);
    await expect(api.deleteRound(application.id, round.id)).rejects.toThrow(
      'That round no longer exists.',
    );
  });

  it('creates a Round with Skills and changes its type to low-level design, decoding both', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const design = await api.createSkill({ name: 'System design' });
    const caching = await api.createSkill({ name: 'Caching', parentId: design.id });
    const patterns = await api.createSkill({ name: 'Design patterns' });

    const round = await api.createRound(application.id, {
      interviewType: 'coding',
      skillIds: [caching.id, design.id],
    });

    expect(round).toMatchObject({ interviewType: 'coding', skillIds: [design.id] });

    const changed = await api.updateRound(application.id, round.id, {
      interviewType: 'low_level_design',
      skillIds: [patterns.id],
      dueOn: '2099-12-01',
    });

    expect(changed).toMatchObject({
      id: round.id,
      interviewType: 'low_level_design',
      skillIds: [patterns.id],
      dueOn: '2099-12-01',
    });
    expect(await api.listRounds(application.id)).toEqual([changed]);
    expect((await api.agenda()).map((r) => r.interviewType)).toEqual(['low_level_design']);
    await expect(
      api.updateRound(application.id, round.id, {
        interviewType: 'coding',
        skillIds: [crypto.randomUUID()],
      }),
    ).rejects.toMatchObject({ key: 'skillNotFound' });
  });

  it('adds and removes a Round’s Tags, and says when it has too many', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'coding' });

    expect(round.tags).toEqual([]);
    expect((await api.addTag(application.id, round.id, ' React ')).tags).toEqual(['React']);
    expect((await api.addTag(application.id, round.id, 'CI/CD')).tags).toEqual(['React', 'CI/CD']);
    expect((await api.removeTag(application.id, round.id, 'ci/cd')).tags).toEqual(['React']);

    for (let i = 2; i <= MAX_TAGS; i++) await api.addTag(application.id, round.id, `tag ${i}`);

    const tooMany = api.addTag(application.id, round.id, 'one more');

    await expect(tooMany).rejects.toThrow('A round can have at most 10 tags.');
    await expect(tooMany).rejects.toMatchObject({
      key: 'tooManyTags',
      values: { max: MAX_TAGS },
    });
    await expect(api.addTag(application.id, crypto.randomUUID(), 'SQL')).rejects.toThrow(
      'That round no longer exists.',
    );
  });

  it('schedules a Round, sending its start as an instant', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const startsAt = new Date('2026-11-25T15:30:00Z');

    const round = await api.createRound(application.id, {
      interviewType: 'coding',
      startsAt,
      durationMinutes: 60,
    });

    expect(round).toMatchObject({ startsAt, durationMinutes: 60, dueOn: null });

    const due = await api.scheduleRound(application.id, round.id, { dueOn: '2026-11-28' });

    expect(due).toMatchObject({ startsAt: null, durationMinutes: null, dueOn: '2026-11-28' });
    expect(await api.listRounds(application.id)).toEqual([due]);
    await expect(
      api.scheduleRound(application.id, round.id, { durationMinutes: 30 }),
    ).rejects.toThrow('Check what you entered and try again.');
  });

  it('reads the Agenda in a time zone, and refuses an invalid one before it is sent', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });

    // The Agenda carries a Round's prep tasks but not its Prep notes or its Skills.
    const {
      prepNotes: _prepNotes,
      skillIds: _skillIds,
      ...round
    } = await api.createRound(application.id, {
      interviewType: 'coding',
    });

    expect(await api.agenda('America/New_York')).toEqual([
      { ...round, company: 'Acme', jobTitle: 'SWE' },
    ]);
    expect(await api.agenda()).toHaveLength(1);
    await expect(api.agenda('+05:30')).rejects.toThrow('Check what you entered and try again.');
  });

  it('rates a Round, and refuses a rating outside 1–5 before it is sent', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'coding' });

    const rated = await api.rateRound(application.id, round.id, {
      selfRating: 2,
      ratingNote: 'Froze on recursion',
    });

    expect(rated).toMatchObject({ selfRating: 2, ratingNote: 'Froze on recursion' });
    expect(await api.listRounds(application.id)).toEqual([rated]);
    await expect(api.rateRound(application.id, round.id, { selfRating: 6 })).rejects.toThrow(
      ApiError,
    );
  });

  it('sets a Round’s Outcome, recording that the user set it', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'coding' });

    expect(round).toMatchObject({ outcome: 'pending', outcomeSetByUser: false });

    const passed = await api.setRoundOutcome(application.id, round.id, { outcome: 'passed' });

    expect(passed).toMatchObject({ outcome: 'passed', outcomeSetByUser: true });
    expect(await api.listRounds(application.id)).toEqual([passed]);
  });

  it('keeps a Round’s Prep notes and prep tasks, with dates decoded', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'coding' });
    const skill = await api.createSkill({ name: 'Algorithms' });

    expect(round).toMatchObject({ prepNotes: null, prepTasks: [] });

    const noted = await api.setPrepNotes(application.id, round.id, 'Review graphs');

    expect(noted.prepNotes).toBe('Review graphs');

    const added = await api.addPrepTask(application.id, round.id, {
      title: ' Practice BFS ',
      skillId: skill.id,
    });

    const [task] = added.prepTasks;

    expect(task).toMatchObject({ title: 'Practice BFS', skillId: skill.id, completedAt: null });

    const done = await api.updatePrepTask(application.id, round.id, task?.id ?? '', {
      done: true,
    });

    expect(done.prepTasks[0]?.completedAt).toBeInstanceOf(Date);
    expect(await api.listRounds(application.id)).toEqual([done]);
    expect((await api.agenda()).map((item) => item.prepTasks)).toEqual([done.prepTasks]);

    const removed = await api.deletePrepTask(application.id, round.id, task?.id ?? '');

    expect(removed.prepTasks).toEqual([]);
    await expect(api.deletePrepTask(application.id, round.id, task?.id ?? '')).rejects.toThrow(
      'That prep task no longer exists.',
    );
  });

  it('adds, lists, renames, archives and restores Skills, with dates decoded', async () => {
    const skill = await api.createSkill({ name: ' System design ' });

    expect(skill).toMatchObject({ name: 'System design', archivedAt: null });
    expect(skill.createdAt).toBeInstanceOf(Date);

    const archived = await api.updateSkill(skill.id, { name: 'Systems', archived: true });

    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(await api.listSkills()).toEqual([archived]);
    expect(await api.updateSkill(skill.id, { archived: false })).toEqual({
      ...skill,
      name: 'Systems',
    });
  });

  it('says when a Skill’s name is taken, and to restore an archived one instead', async () => {
    const skill = await api.createSkill({ name: 'System design' });

    await expect(api.createSkill({ name: 'system design' })).rejects.toThrow(
      'You already have a skill with that name.',
    );

    await api.updateSkill(skill.id, { archived: true });

    await expect(api.createSkill({ name: 'SYSTEM DESIGN' })).rejects.toThrow(
      'You have an archived skill with that name. Restore it instead.',
    );
    await expect(api.updateSkill(crypto.randomUUID(), { archived: true })).rejects.toThrow(
      'That skill no longer exists.',
    );
  });

  it('gives a taken Skill name the key for an active or an archived one', async () => {
    const skill = await api.createSkill({ name: 'System design' });

    await expect(api.createSkill({ name: 'system design' })).rejects.toMatchObject({
      key: 'skillNameTaken.active',
      values: {},
    });

    await api.updateSkill(skill.id, { archived: true });

    await expect(api.createSkill({ name: 'system design' })).rejects.toMatchObject({
      key: 'skillNameTaken.archived',
      values: {},
    });
  });

  it('adds a subskill, lists it with its parentId, and decodes the Skill tree', async () => {
    const design = await api.createSkill({ name: 'System design' });
    const caching = await api.createSkill({ name: 'Caching', parentId: design.id });

    expect(caching).toMatchObject({ name: 'Caching', parentId: design.id });
    expect(design.parentId).toBeNull();
    expect(await api.listSkills()).toEqual([caching, design]);

    await api.updateSkill(caching.id, { archived: true });

    const tree = await api.getSkillTree();

    expect(tree.filter((node) => !node.inherited)).toEqual([
      {
        id: design.id,
        name: 'System design',
        inherited: false,
        available: true,
        archivedAt: null,
        interviewTypes: [],
        otherId: null,
        subskills: [
          {
            id: caching.id,
            name: 'Caching',
            inherited: false,
            available: false,
            archivedAt: expect.any(Date),
            otherId: null,
          },
        ],
      },
    ]);
  });

  it('matches a Skill to an inherited one, decodes the node and standsFor, and says when it’s taken', async () => {
    const [archetype] = await api.listArchetypes();
    const inheritedId = archetype?.skillIds[0];

    if (archetype === undefined || inheritedId === undefined) throw new Error('no Archetype');

    await api.createPersona({ name: 'Engineer', archetypeIds: [archetype.id] });

    const mine = await api.createSkill({ name: 'Mine' });
    const other = await api.createSkill({ name: 'Other' });
    const matched = await api.updateSkill(mine.id, { standsFor: inheritedId });

    expect(matched).toMatchObject({ id: mine.id, standsFor: inheritedId });
    expect(await api.listSkills()).toEqual([matched, { ...other, standsFor: null }]);

    const node = (await api.getSkillTree()).find((each) => each.id === inheritedId);

    expect(node).toMatchObject({ inherited: true, available: true, otherId: mine.id });
    expect(node?.archivedAt).toBeNull();

    await expect(api.updateSkill(other.id, { standsFor: inheritedId })).rejects.toMatchObject({
      key: 'skillAlreadyMatched',
      message: 'Another of your skills already stands for that one.',
    });
    expect((await api.updateSkill(mine.id, { standsFor: null })).standsFor).toBeNull();
  });

  it('says a Skill isn’t available when a Prep task newly names an archived one', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'coding' });
    const skill = await api.createSkill({ name: 'Old skill' });

    await api.updateSkill(skill.id, { archived: true });

    await expect(
      api.addPrepTask(application.id, round.id, { title: 'Practice', skillId: skill.id }),
    ).rejects.toMatchObject({
      key: 'skillArchived',
      message: "That skill isn't available any more. Pick another.",
    });
  });

  it('says when the user has too many Skills', async () => {
    const { cookie, user } = await signUp(t);
    const client = clientFor(cookie);

    // Through the database: 500 creates one by one would take longer than a test may.
    await t.db.execute(
      sql`insert into skills (user_id, name) select ${user.id}, 'Skill ' || n from generate_series(1, ${MAX_SKILLS}) n`,
    );

    await expect(client.createSkill({ name: 'One more' })).rejects.toThrow(
      `You can have at most ${MAX_SKILLS} skills, archived ones included.`,
    );
  });

  it('adds, lists, renames, archives Personas and adds and removes their Skills', async () => {
    const skill = await api.createSkill({ name: 'SQL' });
    const persona = await api.createPersona({ name: ' Backend engineer ' });

    expect(persona).toMatchObject({ name: 'Backend engineer', archivedAt: null, skillIds: [] });
    expect(persona.createdAt).toBeInstanceOf(Date);
    expect(await api.addPersonaSkill(persona.id, skill.id)).toEqual({
      ...persona,
      skillIds: [skill.id],
      allSkills: [{ id: skill.id, inherited: false, subskillIds: [] }],
    });

    const archived = await api.updatePersona(persona.id, { name: 'Backend', archived: true });

    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(await api.listPersonas()).toEqual([archived]);
    expect(await api.removePersonaSkill(persona.id, skill.id)).toEqual({
      ...archived,
      skillIds: [],
      allSkills: [],
    });
  });

  it('lists Archetypes, bases a Persona on them and hides and shows what it inherits', async () => {
    const archetypes = await api.listArchetypes();
    const [first, second] = archetypes;

    expect(first).toEqual({
      id: expect.any(String),
      name: expect.any(String),
      skillIds: expect.any(Array),
      retired: false,
    });

    const skillId = first?.skillIds[0] ?? '';
    const persona = await api.createPersona({ name: 'Engineer', archetypeIds: [first?.id ?? ''] });

    expect(persona.archetypeIds).toEqual([first?.id]);
    expect(persona.hiddenSkillIds).toEqual([]);
    expect(persona.allSkills).toContainEqual({
      id: skillId,
      inherited: true,
      subskillIds: expect.any(Array),
    });

    const node = (await api.getSkillTree()).find((each) => each.id === skillId);

    expect(node).toMatchObject({ inherited: true, available: true, archivedAt: null });

    expect((await api.hidePersonaSkill(persona.id, skillId)).hiddenSkillIds).toEqual([skillId]);
    expect((await api.showPersonaSkill(persona.id, skillId)).hiddenSkillIds).toEqual([]);
    expect(
      (await api.setPersonaArchetypes(persona.id, { archetypeIds: [second?.id ?? ''] }))
        .archetypeIds,
    ).toEqual([second?.id]);
    await expect(
      api.setPersonaArchetypes(persona.id, { archetypeIds: [crypto.randomUUID()] }),
    ).rejects.toThrow('That archetype no longer exists.');
  });

  it('says what hiding a Skill would leave unavailable, and hides it once confirmed', async () => {
    const [first] = await api.listArchetypes();
    const skillId = first?.skillIds[0] ?? '';
    const persona = await api.createPersona({ name: 'Engineer', archetypeIds: [first?.id ?? ''] });
    const mine = await api.createSkill({ name: 'Mine', parentId: skillId });

    const refused = api.hidePersonaSkill(persona.id, skillId);

    await expect(refused).rejects.toBeInstanceOf(ApiError);
    await expect(refused).rejects.toMatchObject({
      key: 'losesOwnItems',
      message: 'That would leave some of your own subskills or exercises unavailable.',
      cause: new LosesOwnItems({ subskills: [{ id: mine.id, name: 'Mine' }], exercises: [] }),
    });
    expect(
      (await api.hidePersonaSkill(persona.id, skillId, { confirmed: true })).hiddenSkillIds,
    ).toEqual([skillId]);
  });

  it('lists a Skill’s Exercises and credits, adds and changes one, and says what a hide would leave', async () => {
    const archetypes = await api.listArchetypes();

    await api.createPersona({ name: 'Engineer', archetypeIds: archetypes.map((each) => each.id) });

    // A Skill the files credit, with an inherited Exercise that has a link.
    const listed = await Promise.all(
      (await api.getSkillTree())
        .filter((each) => each.inherited && each.available)
        .map(async (each) => ({ node: each, listed: await api.listSkillExercises(each.id) })),
    );

    const withCredit = listed.find(
      (each) =>
        each.listed.credits.length > 0 &&
        each.listed.exercises.some((exercise) => exercise.link !== null),
    );

    const inherited = withCredit?.listed.exercises.find((exercise) => exercise.link !== null);

    if (withCredit === undefined || inherited === undefined) {
      throw new Error('no credited Skill with a linked Exercise in the files');
    }

    expect(inherited).toEqual({
      id: expect.any(String),
      title: expect.any(String),
      link: expect.stringMatching(/^https?:\/\//),
      note: null,
      skillIds: expect.any(Array),
      inherited: true,
      archivedAt: null,
    });
    expect(withCredit.listed.credits[0]).toEqual({
      name: expect.any(String),
      url: expect.any(String),
      license: expect.any(String),
      licenseUrl: expect.any(String),
      changes: expect.any(String),
    });

    const subskillId = inherited.skillIds[0] ?? '';
    const mine = await api.createExercise({ title: ' Mine ', skillIds: [subskillId] });

    expect(mine).toEqual({
      id: expect.any(String),
      title: 'Mine',
      link: null,
      note: null,
      skillIds: [subskillId],
      inherited: false,
      archivedAt: null,
    });

    const archived = await api.updateExercise(mine.id, {
      link: 'https://example.com/mine',
      archived: true,
    });

    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect((await api.listSkillExercises(subskillId)).exercises.at(-1)).toEqual(archived);

    const restored = await api.updateExercise(mine.id, { archived: false, link: null });
    const [persona] = await api.listPersonas();
    const refused = api.hidePersonaSkill(persona?.id ?? '', withCredit.node.id);

    await expect(refused).rejects.toMatchObject({
      key: 'losesOwnItems',
      cause: new LosesOwnItems({ subskills: [], exercises: [{ id: restored.id, title: 'Mine' }] }),
    });
    await expect(api.updateExercise(crypto.randomUUID(), { title: 'X' })).rejects.toMatchObject({
      key: 'exerciseNotFound',
      message: 'That exercise no longer exists.',
    });
  });

  it('says when a Persona’s name is taken, and to restore an archived one instead', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });

    await expect(api.createPersona({ name: 'backend engineer' })).rejects.toThrow(
      'You already have a persona with that name.',
    );

    await api.updatePersona(persona.id, { archived: true });

    await expect(api.createPersona({ name: 'BACKEND ENGINEER' })).rejects.toThrow(
      'You have an archived persona with that name. Restore it instead.',
    );
    await expect(api.updatePersona(crypto.randomUUID(), { archived: true })).rejects.toThrow(
      'That persona no longer exists.',
    );
  });

  it('makes an Application as a Persona, and says when one is archived or isn’t theirs', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });

    const application = await api.createApplication({
      company: 'Acme',
      jobTitle: 'SWE',
      personaId: persona.id,
    });

    expect(application.personaId).toBe(persona.id);
    expect(await api.updateApplication(application.id, { personaId: null })).toMatchObject({
      personaId: null,
    });

    await api.updatePersona(persona.id, { archived: true });

    await expect(api.updateApplication(application.id, { personaId: persona.id })).rejects.toThrow(
      'That persona is archived. Restore it to pick it.',
    );
    await expect(
      api.createApplication({ company: 'Acme', jobTitle: 'SWE', personaId: crypto.randomUUID() }),
    ).rejects.toThrow('That persona no longer exists.');
  });

  it('reads and saves a Persona’s Document, and says when another tab changed it', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });

    expect(await api.getDocument(persona.id, 'resume')).toEqual({
      personaId: persona.id,
      kind: 'resume',
      text: '',
      revision: 0,
      updatedAt: null,
    });

    const saved = await api.putDocument(persona.id, 'resume', { text: 'Ada', revision: 0 });

    expect(saved).toMatchObject({ text: 'Ada', revision: 1 });
    expect(saved.updatedAt).toBeInstanceOf(Date);
    expect(await api.getDocument(persona.id, 'resume')).toEqual(saved);

    await expect(
      api.putDocument(persona.id, 'resume', { text: 'Stale', revision: 0 }),
    ).rejects.toThrow('This document changed in another tab or device. Reload to see the latest.');
  });

  it('freezes, lists and reads a Document’s Versions, and says when there’s nothing to freeze', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });

    await expect(api.createVersion(persona.id, 'resume', {})).rejects.toThrow(
      "There's nothing to save yet: this document is empty.",
    );

    await api.putDocument(persona.id, 'resume', { text: 'Ada', revision: 0 });

    const version = await api.createVersion(persona.id, 'resume', { label: ' Acme ' });

    expect(version).toMatchObject({ number: 1, label: 'Acme', text: 'Ada' });
    expect(version.createdAt).toBeInstanceOf(Date);
    expect(await api.listVersions(persona.id, 'resume')).toEqual([
      {
        id: version.id,
        personaId: persona.id,
        kind: 'resume',
        number: 1,
        label: 'Acme',
        createdAt: version.createdAt,
      },
    ]);
    expect(await api.getVersion(version.id)).toEqual(version);
    await expect(api.getVersion(crypto.randomUUID())).rejects.toThrow('Version not found.');
  });

  it('imports into a draft, answering the Version it froze or none, and says when another tab changed it', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });

    const first = await api.importDocument(persona.id, 'resume', {
      text: 'Ada',
      revision: 0,
      label: 'Before import',
    });

    expect(first.version).toBeNull();
    expect(first.document).toMatchObject({ text: 'Ada', revision: 1 });
    expect(first.document.updatedAt).toBeInstanceOf(Date);

    const second = await api.importDocument(persona.id, 'resume', {
      text: 'Lovelace',
      revision: 1,
      label: ' Before import ',
    });

    expect(second.document).toMatchObject({ text: 'Lovelace', revision: 2 });
    expect(second.version).toMatchObject({
      personaId: persona.id,
      kind: 'resume',
      number: 1,
      label: 'Before import',
    });
    expect(second.version?.createdAt).toBeInstanceOf(Date);
    expect(await api.listVersions(persona.id, 'resume')).toEqual([second.version]);

    await expect(
      api.importDocument(persona.id, 'resume', { text: 'Stale', revision: 1, label: '' }),
    ).rejects.toThrow('This document changed in another tab or device. Reload to see the latest.');
  });

  it('lists what an Application sends, and tailors, reads, saves and discards its Fork, and says when it’s gone or sent', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });

    await api.putDocument(persona.id, 'resume', { text: 'Ada', revision: 0 });

    const application = await api.createApplication({
      company: 'Acme',
      jobTitle: 'SWE',
      status: 'saved',
      personaId: persona.id,
    });

    expect(await api.listApplicationDocuments(application.id)).toEqual([
      {
        kind: 'resume',
        source: 'draft',
        personaId: persona.id,
        versionNumber: 1,
        unchanged: false,
      },
      { kind: 'cover-letter', source: 'none' },
    ]);

    const fork = await api.tailorFork(application.id, 'resume');
    const [version] = await api.listVersions(persona.id, 'resume');

    expect(await api.listApplicationDocuments(application.id)).toEqual([
      {
        kind: 'resume',
        source: 'fork',
        fork: {
          id: fork.id,
          versionId: fork.versionId,
          versionNumber: 1,
          sentAt: null,
          updatedAt: fork.updatedAt,
          pendingSuggestions: 0,
        },
      },
      { kind: 'cover-letter', source: 'none' },
    ]);

    expect(fork).toMatchObject({ kind: 'resume', text: 'Ada', revision: 1, sentAt: null });
    expect(fork.versionId).toBe(version?.id);
    expect(fork.updatedAt).toBeInstanceOf(Date);
    expect(await api.getFork(application.id, 'resume')).toEqual(fork);

    const saved = await api.putFork(application.id, 'resume', {
      text: 'Ada, for Acme',
      revision: 1,
    });

    expect(saved).toMatchObject({ text: 'Ada, for Acme', revision: 2 });
    await expect(
      api.putFork(application.id, 'resume', { text: 'Stale', revision: 1 }),
    ).rejects.toThrow('This document changed in another tab or device. Reload to see the latest.');

    await api.discardFork(application.id, 'resume');
    await expect(api.getFork(application.id, 'resume')).rejects.toThrow(
      'That tailored document no longer exists.',
    );

    await api.tailorFork(application.id, 'resume');
    await api.updateApplication(application.id, { status: 'applied' });
    await expect(
      api.putFork(application.id, 'resume', { text: 'Late', revision: 1 }),
    ).rejects.toThrow('This application was sent, so its tailored documents can no longer change.');
  });

  describe('Suggestions', () => {
    /** A saved Application with a resume Fork of `text`, its user's id and its Persona. */
    async function forked(text = 'Ada shipped the engine.') {
      const signedUp = await signUp(t);
      const client = clientFor(signedUp.cookie);
      const persona = await client.createPersona({ name: 'Backend engineer' });

      await client.putDocument(persona.id, 'resume', { text, revision: 0 });

      const application = await client.createApplication({
        company: 'Acme',
        jobTitle: 'SWE',
        status: 'saved',
        personaId: persona.id,
      });

      const fork = await client.tailorFork(application.id, 'resume');

      const seed = (items: Parameters<typeof seedSuggestions>[4], quotable: string | null = null) =>
        seedSuggestions(signedUp.user.id, persona.id, application.id, 'resume', items, quotable);

      return { client, application, fork, seed };
    }

    const item = (passage: string, replacement: string, newClaim = false) => ({
      passage,
      replacement,
      reason: 'Stronger',
      newClaim,
    });

    it('lists them, with the count on the Application’s documents', async () => {
      const { client, application, seed } = await forked();

      expect(await client.listSuggestions(application.id, 'resume')).toEqual([]);

      const created = await seed([item('Ada', 'Ada King'), item('engine', 'machine')]);
      const listed = await client.listSuggestions(application.id, 'resume');

      expect(listed).toEqual(created);
      expect(listed[0]?.createdAt).toBeInstanceOf(Date);

      const [resume] = await client.listApplicationDocuments(application.id);

      expect(resume).toMatchObject({ source: 'fork', fork: { pendingSuggestions: 2 } });
    });

    it('lists a replaced Suggestion with what the old one said, and an ordinary one with null', async () => {
      const { client, application, seed } = await forked();
      const [old] = await seed([item('engine', 'machine')]);

      const [ordinary, replacement] = await seed([
        item('Ada', 'Ada King'),
        { ...item('the engine', 'the analytical engine'), replaces: old?.id },
      ]);

      const listed = await client.listSuggestions(application.id, 'resume');

      expect(listed).toEqual([ordinary, replacement]);
      expect(listed[0]?.replaced).toBeNull();
      expect(listed[1]?.replaced).toEqual({
        id: old?.id,
        passage: 'engine',
        replacement: 'machine',
      });
    });

    it('lists a quote checked against the posting as checked, and one taken as given as not', async () => {
      const { client, application, seed } = await forked();

      const [checked] = await seed(
        [{ ...item('Ada', 'Ada King'), jobQuote: 'shipped engines' }],
        'We want someone who shipped engines.',
      );

      const [unchecked] = await seed([{ ...item('engine', 'machine'), jobQuote: 'invented' }]);
      const listed = await client.listSuggestions(application.id, 'resume');

      expect(listed).toEqual([checked, unchecked]);
      expect(listed.map(({ jobQuoteChecked }) => jobQuoteChecked)).toEqual([true, false]);
    });

    it('accepts one, and says when it no longer fits, would make the text too long, or is gone', async () => {
      const { client, application, seed } = await forked();
      const [ada, gone] = await seed([item('Ada', 'Ada King'), item('shipped', 'built')]);

      const accepted = await client.acceptSuggestion(application.id, 'resume', ada?.id ?? '', {
        revision: 1,
      });

      expect(accepted).toMatchObject({ text: 'Ada King shipped the engine.', revision: 2 });
      expect(accepted.updatedAt).toBeInstanceOf(Date);

      await client.putFork(application.id, 'resume', { text: 'Ada King', revision: 2 });

      const noLongerFits = client.acceptSuggestion(application.id, 'resume', gone?.id ?? '', {
        revision: 3,
      });

      await expect(noLongerFits).rejects.toThrow('That suggestion no longer fits the text.');
      await expect(noLongerFits).rejects.toMatchObject({ key: 'suggestionNoLongerFits' });

      const missing = client.acceptSuggestion(application.id, 'resume', crypto.randomUUID(), {
        revision: 3,
      });

      await expect(missing).rejects.toThrow('That suggestion is gone.');
      await expect(missing).rejects.toMatchObject({ key: 'suggestionNotFound' });

      const long = await forked(`Ada ${'x'.repeat(MAX_DOCUMENT_TEXT - 4)}`);
      const [grow] = await long.seed([item('Ada', 'Ada Lovelace')]);

      const tooLong = long.client.acceptSuggestion(long.application.id, 'resume', grow?.id ?? '', {
        revision: 1,
      });

      await expect(tooLong).rejects.toThrow(
        `Accepting that would make the text longer than ${MAX_DOCUMENT_TEXT} characters.`,
      );
      await expect(tooLong).rejects.toMatchObject({
        key: 'forkTooLong',
        values: { max: MAX_DOCUMENT_TEXT },
      });
    });

    it('accepts all of those named that fit, and dismisses one', async () => {
      const { client, application, seed } = await forked();

      const [ada, claim, engine] = await seed([
        item('Ada', 'Ada King'),
        item('shipped', 'designed', true),
        item('engine', 'machine'),
      ]);

      const ids = [ada?.id ?? '', claim?.id ?? '', engine?.id ?? ''];

      const result = await client.acceptAllSuggestions(application.id, 'resume', {
        revision: 1,
        ids,
        includeNewClaims: false,
      });

      expect(result).toEqual({
        fork: expect.objectContaining({ text: 'Ada King shipped the machine.', revision: 2 }),
        accepted: [ada?.id, engine?.id],
        skipped: [claim?.id],
      });

      await client.dismissSuggestion(application.id, 'resume', claim?.id ?? '');

      expect(await client.listSuggestions(application.id, 'resume')).toEqual([]);
      await expect(
        client.dismissSuggestion(application.id, 'resume', claim?.id ?? ''),
      ).rejects.toThrow('That suggestion is gone.');
    });
  });

  it('says when the user has too many Personas', async () => {
    for (let i = 0; i < MAX_PERSONAS; i++) await api.createPersona({ name: `Persona ${i}` });

    await expect(api.createPersona({ name: 'One more' })).rejects.toThrow(
      `You can have at most ${MAX_PERSONAS} personas, archived ones included.`,
    );
  });

  it('says when a Skill is archived, or a Persona has too many', async () => {
    const persona = await api.createPersona({ name: 'Backend engineer' });
    const archived = await api.createSkill({ name: 'Archived' });

    await api.updateSkill(archived.id, { archived: true });

    await expect(api.addPersonaSkill(persona.id, archived.id)).rejects.toThrow(
      "That skill isn't available any more. Pick another.",
    );

    for (let i = 0; i < MAX_PERSONA_SKILLS; i++) {
      const skill = await api.createSkill({ name: `Skill ${i}` });

      await api.addPersonaSkill(persona.id, skill.id);
    }

    const extra = await api.createSkill({ name: 'One more' });

    await expect(api.addPersonaSkill(persona.id, extra.id)).rejects.toThrow(
      `A persona can have at most ${MAX_PERSONA_SKILLS} skills.`,
    );
  });

  it('reads the public auth config without a session', async () => {
    expect(await clientFor().authConfig()).toEqual({ providers: [] });
  });

  it('sets the Theme on the account, and clears it with null', async () => {
    expect(await api.setTheme({ theme: 'corporate' })).toEqual({ theme: 'corporate' });
    expect(await api.setTheme({ theme: null })).toEqual({ theme: null });
  });

  it('reads the preferences, Letter by default, and changes the Paper size', async () => {
    expect(await api.getPreferences()).toEqual({ paperSize: 'letter' });
    expect(await api.updatePreferences({ paperSize: 'a4' })).toEqual({ paperSize: 'a4' });
  });

  it('lists connected apps, none at first, and refuses to disconnect one that is not connected', async () => {
    expect(await api.listConnectedApps()).toEqual([]);

    const missing = api.disconnectApp('no-such-client');

    await expect(missing).rejects.toThrow('That app is no longer connected.');
    await expect(missing).rejects.toMatchObject({ key: 'connectedAppNotFound' });
  });

  it('turns typed errors into messages for the user', async () => {
    const missing = api.updateApplication(crypto.randomUUID(), { status: 'offer' });

    await expect(missing).rejects.toThrow(ApiError);
    await expect(missing).rejects.toThrow('That application no longer exists.');
    await expect(missing).rejects.toMatchObject({ key: 'applicationNotFound', values: {} });
    await expect(api.getApplication(crypto.randomUUID())).rejects.toHaveProperty(
      'cause',
      expect.any(ApplicationNotFound),
    );
  });

  it('tells the user a Round is gone when its application is', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const round = await api.createRound(application.id, { interviewType: 'coding' });
    const missing = crypto.randomUUID();

    // Each call starts only when awaited: a second promise made up front rejects while the first
    // is awaited, and Vitest fails the run on that unhandled rejection.
    for (const call of [
      () => api.setPrepNotes(missing, round.id, 'Review graphs'),
      () => api.addPrepTask(missing, round.id, { title: 'BFS' }),
    ]) {
      await expect(call()).rejects.toThrow('That round no longer exists.');
    }
  });

  it('reads an Application’s Job description as null when it has none', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });

    expect(await api.getJobDescription(application.id)).toEqual({
      text: null,
      savedByClaude: false,
    });
  });

  it('saves an Application’s Job description trimmed, reads it back, and clears it', async () => {
    const application = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });

    expect(await api.putJobDescription(application.id, { text: ' Senior engineer\n' })).toEqual({
      text: 'Senior engineer',
      savedByClaude: false,
    });
    expect(await api.getJobDescription(application.id)).toEqual({
      text: 'Senior engineer',
      savedByClaude: false,
    });
    expect(await api.putJobDescription(application.id, { text: '  ' })).toEqual({
      text: null,
      savedByClaude: false,
    });
  });

  it('reads a Job description Claude saved as Claude’s', async () => {
    const signedUp = await signUp(t);
    const client = clientFor(signedUp.cookie);

    const application = await client.createApplication({
      company: 'Acme',
      jobTitle: 'SWE',
      status: 'saved',
    });

    await saveJobDescriptionAsClaude(signedUp.user.id, application.id, 'Senior engineer');

    expect(await client.getJobDescription(application.id)).toEqual({
      text: 'Senior engineer',
      savedByClaude: true,
    });
  });

  it('reads another user’s application as not found', async () => {
    const theirs = await api.createApplication({ company: 'Acme', jobTitle: 'SWE' });
    const mine = clientFor((await signUp(t)).cookie);

    await expect(mine.getApplication(theirs.id)).rejects.toHaveProperty(
      'cause',
      expect.any(ApplicationNotFound),
    );
  });

  it('tells an application id from a malformed one', () => {
    expect(isApplicationId(crypto.randomUUID())).toBe(true);
    expect(isApplicationId('not-an-id')).toBe(false);
  });

  it('rejects with the Unauthorized error as the cause when there is no session', async () => {
    // The web shell routes it to identity by its cause; the client gives it no wording of its own.
    const signedOut = clientFor().listApplications();

    await expect(signedOut).rejects.toThrow(ApiError);
    await expect(signedOut).rejects.toHaveProperty('cause', expect.any(Unauthorized));
    await expect(signedOut).rejects.toMatchObject({
      key: 'generic',
      message: 'Something went wrong. Please try again.',
    });
  });

  it('sends a report signed out, without its query string, and says when the hour’s limit is reached', async () => {
    const signedOut = clientFor();
    const payload = { description: ' It broke ', pagePath: '/reset-password?token=secret' };

    for (let i = 0; i < 5; i++) {
      expect(await signedOut.createReport(payload)).toEqual({ id: expect.any(String) });
    }

    await expect(signedOut.createReport(payload)).rejects.toThrow(
      "We've received a lot of reports in the last hour. Please try again later.",
    );
  });

  it('refuses invalid input before sending it', async () => {
    let requests = 0;

    const counting = makeApiClient({
      baseUrl: 'http://localhost',
      fetch: (input, init) => {
        requests += 1;

        return t.fetchAs()(input, init);
      },
    });

    // In plain words, without the schema's own wording, which stays in `cause` for logs and Sentry.
    const refusedPlainly = async (request: Promise<unknown>) => {
      try {
        await request;
      } catch (error) {
        if (!(error instanceof ApiError)) return expect.fail(`expected an ApiError, got ${error}`);

        expect(error.message).toBe('Check what you entered and try again.');
        expect(error.key).toBe('invalidInput');
        expect(Schema.isSchemaError(error.cause)).toBe(true);

        return;
      }

      expect.fail('the client sent a body the contract rejects');
    };

    await refusedPlainly(counting.createApplication({ company: '  ', jobTitle: 'SWE' }));
    await refusedPlainly(
      counting.createApplication({ company: 'A', jobTitle: 'B', jobUrl: 'javascript:alert(1)' }),
    );
    await refusedPlainly(counting.addTag(crypto.randomUUID(), crypto.randomUUID(), ' '));
    await refusedPlainly(counting.addTag(crypto.randomUUID(), crypto.randomUUID(), 'x'.repeat(41)));
    expect(requests).toBe(0);
  });
});
