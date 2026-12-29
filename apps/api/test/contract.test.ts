// The Effect HttpApi contract (packages/contract) is the only schema for the API: the
// server decodes requests with it and the web client encodes them with it (ADR-0022). These tests
// pin down what it accepts, that real responses decode, and that it lists the routes served.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorReporter, Exit, Schema } from 'effect';
import { HttpApi } from 'effect/http-api';
import * as contract from '@roundtable/contract';
import { setupTestApp, signUp } from './helpers.js';

const long = (n: number) => 'x'.repeat(n);

type Case = [input: unknown, decoded: object | false];

// Each case: the input, and what it decodes to (or `false` when it's rejected). These began as
// the Zod parity cases from step 3, so they're what the API accepted before the Effect contract.
describe('what the contract accepts', () => {
  const minimal = { company: 'A', jobTitle: 'B' };

  const createCases = {
    minimal: [
      { company: 'Acme', jobTitle: 'SWE' },
      { company: 'Acme', jobTitle: 'SWE' },
    ],
    'trims text': [
      { company: '  Acme  ', jobTitle: ' SWE ' },
      { company: 'Acme', jobTitle: 'SWE' },
    ],
    'https url': [
      { ...minimal, jobUrl: 'https://example.com/jobs/1' },
      { ...minimal, jobUrl: 'https://example.com/jobs/1' },
    ],
    'http url': [
      { ...minimal, jobUrl: 'http://example.com' },
      { ...minimal, jobUrl: 'http://example.com' },
    ],
    'null url': [
      { ...minimal, jobUrl: null },
      { ...minimal, jobUrl: null },
    ],
    status: [
      { ...minimal, status: 'offer' },
      { ...minimal, status: 'offer' },
    ],
    '200 chars': [
      { company: long(200), jobTitle: long(200) },
      { company: long(200), jobTitle: long(200) },
    ],
    '200 chars once trimmed': [
      { company: ` ${long(200)} `, jobTitle: 'B' },
      { company: long(200), jobTitle: 'B' },
    ],
    'unknown key is dropped': [{ ...minimal, extra: true }, minimal],
    'empty company': [{ company: '', jobTitle: 'B' }, false],
    'blank company': [{ company: '   ', jobTitle: 'B' }, false],
    '201 chars': [{ company: long(201), jobTitle: 'B' }, false],
    'missing jobTitle': [{ company: 'A' }, false],
    'number company': [{ company: 5, jobTitle: 'B' }, false],
    'javascript url': [{ ...minimal, jobUrl: 'javascript:alert(1)' }, false],
    'data url': [{ ...minimal, jobUrl: 'data:text/html,x' }, false],
    'ftp url': [{ ...minimal, jobUrl: 'ftp://x.y' }, false],
    'not a url': [{ ...minimal, jobUrl: 'not a url' }, false],
    '2001-char url': [{ ...minimal, jobUrl: `https://e.com/${long(1987)}` }, false],
    'unknown status': [{ ...minimal, status: 'ghosted' }, false],
    // Folded into interviewing (ADR-0045).
    'screening status': [{ ...minimal, status: 'screening' }, false],
    'saved status': [
      { ...minimal, status: 'saved' },
      { ...minimal, status: 'saved' },
    ],
    // The server sets it.
    'applied date is dropped': [{ ...minimal, appliedAt: '2020-01-01T00:00:00.000Z' }, minimal],
    'a Persona': [
      { ...minimal, personaId: '00000000-0000-4000-8000-000000000000' },
      { ...minimal, personaId: '00000000-0000-4000-8000-000000000000' },
    ],
    'no Persona': [
      { ...minimal, personaId: null },
      { ...minimal, personaId: null },
    ],
    'malformed Persona id': [{ ...minimal, personaId: 'abc' }, false],
  } satisfies Record<string, Case>;

  const updateCases = {
    status: [{ status: 'offer' }, { status: 'offer' }],
    'trims company': [{ company: '  Acme ' }, { company: 'Acme' }],
    'clears url': [{ jobUrl: null }, { jobUrl: null }],
    empty: [{}, false],
    'only unknown keys': [{ extra: 1 }, false],
    'empty company': [{ company: '' }, false],
    'data url': [{ jobUrl: 'data:text/html,x' }, false],
    'screening status': [{ status: 'screening' }, false],
    'saved status': [{ status: 'saved' }, { status: 'saved' }],
    'a Persona': [
      { personaId: '00000000-0000-4000-8000-000000000000' },
      { personaId: '00000000-0000-4000-8000-000000000000' },
    ],
    'clears the Persona': [{ personaId: null }, { personaId: null }],
    'malformed Persona id': [{ personaId: 'abc' }, false],
    'an applied date with a send': [
      { status: 'applied', appliedAt: '2000-01-01T00:00:00.000Z' },
      { status: 'applied', appliedAt: new Date('2000-01-01T00:00:00.000Z') },
    ],
    'an applied date before 2000': [
      { status: 'applied', appliedAt: '1999-12-31T23:59:59.999Z' },
      false,
    ],
    'an applied date that isn’t one': [{ status: 'applied', appliedAt: 'yesterday' }, false],
    'an applied date without a status': [{ appliedAt: '2026-01-01T12:00:00.000Z' }, false],
    'an applied date with saved': [
      { status: 'saved', appliedAt: '2026-01-01T12:00:00.000Z' },
      false,
    ],
  } satisfies Record<string, Case>;

  const idCases = {
    'v4 uuid': ['00000000-0000-4000-8000-000000000000', true],
    'random uuid': [crypto.randomUUID(), true],
    'uppercase uuid': [crypto.randomUUID().toUpperCase(), true],
    'not a uuid': ['abc', false],
    'too short': ['00000000-0000-4000-8000-00000000000', false],
  } satisfies Record<string, [id: string, valid: boolean]>;

  it.each(Object.entries(createCases))('create: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreateApplication)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const roundCases = {
    coding: [{ interviewType: 'coding' }, { interviewType: 'coding' }],
    'take-home': [{ interviewType: 'take_home' }, { interviewType: 'take_home' }],
    'unknown key is dropped': [
      { interviewType: 'other', applicationId: 'x' },
      { interviewType: 'other' },
    ],
    'unknown type': [{ interviewType: 'onsite' }, false],
    algorithms: [{ interviewType: 'algorithms' }, { interviewType: 'algorithms' }],
    'low-level design': [
      { interviewType: 'low_level_design' },
      { interviewType: 'low_level_design' },
    ],
    'Skills, kept in order': [
      {
        interviewType: 'coding',
        skillIds: ['00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'],
      },
      {
        interviewType: 'coding',
        skillIds: ['00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'],
      },
    ],
    'null Skills': [{ interviewType: 'coding', skillIds: null }, false],
    'missing type': [{}, false],
    'a start, as a Date': [
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z' },
      { interviewType: 'coding', startsAt: new Date('2026-11-25T15:30:00Z') },
    ],
    'a start and a duration': [
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z', durationMinutes: 480 },
      { interviewType: 'coding', startsAt: new Date('2026-11-25T15:30:00Z'), durationMinutes: 480 },
    ],
    'a due date': [
      { interviewType: 'take_home', dueOn: '2024-02-29' },
      { interviewType: 'take_home', dueOn: '2024-02-29' },
    ],
    'all null': [
      { interviewType: 'coding', startsAt: null, durationMinutes: null, dueOn: null },
      { interviewType: 'coding', startsAt: null, durationMinutes: null, dueOn: null },
    ],
    'a start and a due date': [
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z', dueOn: '2026-11-25' },
      false,
    ],
    'a duration alone': [{ interviewType: 'coding', durationMinutes: 30 }, false],
    'a duration of 4': [
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z', durationMinutes: 4 },
      false,
    ],
    'a duration of 481': [
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z', durationMinutes: 481 },
      false,
    ],
    'a malformed start': [{ interviewType: 'coding', startsAt: 'soon' }, false],
    'a due date not in the calendar': [{ interviewType: 'coding', dueOn: '2025-02-29' }, false],
    'a due date as a day/month string': [{ interviewType: 'coding', dueOn: '25/11/2026' }, false],
  } satisfies Record<string, Case>;

  const scheduleCases = {
    'not scheduled': [{}, {}],
    'a due date': [{ dueOn: '2026-11-28' }, { dueOn: '2026-11-28' }],
    'a start and a due date': [{ startsAt: '2026-11-25T15:30:00Z', dueOn: '2026-11-28' }, false],
    'a duration alone': [{ durationMinutes: 30 }, false],
    'a duration as text': [{ startsAt: '2026-11-25T15:30:00Z', durationMinutes: '30' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(scheduleCases))('schedule: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.RoundSchedule)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const ratingCases = {
    'nothing (clears it)': [{}, {}],
    'nulls (clears it)': [
      { selfRating: null, ratingNote: null },
      { selfRating: null, ratingNote: null },
    ],
    'a rating of 1': [{ selfRating: 1 }, { selfRating: 1 }],
    'a rating of 5 with a note': [
      { selfRating: 5, ratingNote: 'Ran out of time' },
      { selfRating: 5, ratingNote: 'Ran out of time' },
    ],
    'a note alone': [{ ratingNote: 'Nerves' }, { ratingNote: 'Nerves' }],
    'a note of 2000 characters': [
      { ratingNote: 'x'.repeat(2000) },
      { ratingNote: 'x'.repeat(2000) },
    ],
    'a rating of 0': [{ selfRating: 0 }, false],
    'a rating of 6': [{ selfRating: 6 }, false],
    'a fractional rating': [{ selfRating: 3.5 }, false],
    'a rating as text': [{ selfRating: '3' }, false],
    'a note of 2001 characters': [{ ratingNote: 'x'.repeat(2001) }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(ratingCases))('rating: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.RoundRating)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const outcomeCases = {
    pending: [{ outcome: 'pending' }, { outcome: 'pending' }],
    passed: [{ outcome: 'passed' }, { outcome: 'passed' }],
    failed: [{ outcome: 'failed' }, { outcome: 'failed' }],
    unknown: [{ outcome: 'unknown' }, { outcome: 'unknown' }],
    'one outside the four': [{ outcome: 'advanced' }, false],
    'another case': [{ outcome: 'PASSED' }, false],
    null: [{ outcome: null }, false],
    missing: [{}, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(outcomeCases))('outcome: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.RoundOutcome)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const SKILL = '00000000-0000-4000-8000-000000000001';

  const prepCases = {
    'notes: some': [contract.RoundPrepNotes, { notes: 'Graphs' }, { notes: 'Graphs' }],
    'notes: null': [contract.RoundPrepNotes, { notes: null }, { notes: null }],
    'notes: 10000 characters': [
      contract.RoundPrepNotes,
      { notes: 'x'.repeat(10000) },
      { notes: 'x'.repeat(10000) },
    ],
    'notes: 10001 characters': [contract.RoundPrepNotes, { notes: 'x'.repeat(10001) }, false],
    'notes: missing': [contract.RoundPrepNotes, {}, false],
    'task: a title, trimmed': [contract.CreatePrepTask, { title: ' BFS ' }, { title: 'BFS' }],
    'task: with a Skill': [
      contract.CreatePrepTask,
      { title: 'BFS', skillId: SKILL },
      { title: 'BFS', skillId: SKILL },
    ],
    'task: a blank title': [contract.CreatePrepTask, { title: '  ' }, false],
    'task: a title of 201 characters': [contract.CreatePrepTask, { title: 'x'.repeat(201) }, false],
    'task: a malformed Skill id': [contract.CreatePrepTask, { title: 'BFS', skillId: 'x' }, false],
    'change: done': [contract.UpdatePrepTask, { done: true }, { done: true }],
    'change: clear the Skill': [contract.UpdatePrepTask, { skillId: null }, { skillId: null }],
    'change: nothing': [contract.UpdatePrepTask, {}, false],
    'change: done as text': [contract.UpdatePrepTask, { done: 'yes' }, false],
  } satisfies Record<string, readonly [Schema.Top, unknown, unknown]>;

  it.each(Object.entries(prepCases))('prep: %s', (_name, [schema, input, decoded]) => {
    const exit = Schema.decodeUnknownExit(schema)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  // The web app sends what the user typed, so the client must refuse the same schedules first.
  it('encodes a schedule, and refuses an inconsistent one before it is sent', () => {
    const encode = Schema.encodeUnknownExit(contract.CreateRound);
    const startsAt = new Date('2026-11-25T15:30:00Z');

    expect(encode({ interviewType: 'coding', startsAt, durationMinutes: 60 })).toEqual(
      Exit.succeed({
        interviewType: 'coding',
        startsAt: '2026-11-25T15:30:00.000Z',
        durationMinutes: 60,
      }),
    );
    expect(Exit.isFailure(encode({ interviewType: 'coding', durationMinutes: 60 }))).toBe(true);
    expect(Exit.isFailure(encode({ interviewType: 'coding', startsAt, dueOn: '2026-11-25' }))).toBe(
      true,
    );
  });

  it.each(Object.entries(roundCases))('round: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreateRound)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const tagCases = {
    plain: [{ tag: 'React' }, { tag: 'React' }],
    trimmed: [{ tag: '  live debugging ' }, { tag: 'live debugging' }],
    '40 characters once trimmed': [{ tag: ` ${'x'.repeat(40)} ` }, { tag: 'x'.repeat(40) }],
    '41 characters': [{ tag: 'x'.repeat(41) }, false],
    blank: [{ tag: '   ' }, false],
    empty: [{ tag: '' }, false],
    missing: [{}, false],
    'not a string': [{ tag: 1 }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(tagCases))('tag: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.RoundTag)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const skillCases = {
    plain: [{ name: 'System design' }, { name: 'System design' }],
    trimmed: [{ name: '  System design \n' }, { name: 'System design' }],
    '80 characters once trimmed': [{ name: ` ${long(80)} ` }, { name: long(80) }],
    '81 characters': [{ name: long(81) }, false],
    blank: [{ name: '   ' }, false],
    empty: [{ name: '' }, false],
    missing: [{}, false],
    'unknown key is dropped': [{ name: 'SQL', archivedAt: null }, { name: 'SQL' }],
    'a parent': [
      { name: 'Caching', parentId: '00000000-0000-4000-8000-000000000001' },
      { name: 'Caching', parentId: '00000000-0000-4000-8000-000000000001' },
    ],
    'a null parent': [
      { name: 'SQL', parentId: null },
      { name: 'SQL', parentId: null },
    ],
    'a malformed parent': [{ name: 'Caching', parentId: 'not-a-uuid' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(skillCases))('skill: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreateSkill)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const skillUpdateCases = {
    rename: [{ name: ' SQL ' }, { name: 'SQL' }],
    archive: [{ archived: true }, { archived: true }],
    restore: [{ archived: false }, { archived: false }],
    both: [
      { name: 'SQL', archived: true },
      { name: 'SQL', archived: true },
    ],
    empty: [{}, false],
    'only unknown keys': [{ archivedAt: null }, false],
    'blank name': [{ name: ' ' }, false],
    'archived as text': [{ archived: 'true' }, false],
    'a parent is dropped': [
      { name: 'SQL', parentId: '00000000-0000-4000-8000-000000000001' },
      { name: 'SQL' },
    ],
    'a match alone': [
      { standsFor: '00000000-0000-4000-8000-000000000001' },
      { standsFor: '00000000-0000-4000-8000-000000000001' },
    ],
    'undoing a match': [{ standsFor: null }, { standsFor: null }],
    'a match with a name': [
      { name: ' SQL ', standsFor: '00000000-0000-4000-8000-000000000001' },
      { name: 'SQL', standsFor: '00000000-0000-4000-8000-000000000001' },
    ],
    'a malformed match': [{ standsFor: 'not-a-uuid' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(skillUpdateCases))('skill update: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.UpdateSkill)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const SKILL_A = '00000000-0000-4000-8000-000000000001';
  const SKILL_B = '00000000-0000-4000-8000-000000000002';
  const SKILL_C = '00000000-0000-4000-8000-000000000003';
  const SKILL_D = '00000000-0000-4000-8000-000000000004';
  const exercise = { title: 'Design a cache', skillIds: [SKILL_A] };

  const exerciseCases = {
    minimal: [exercise, exercise],
    'trims the title': [{ ...exercise, title: '  Design a cache ' }, exercise],
    'title at the limit, once trimmed': [
      { ...exercise, title: ` ${long(contract.MAX_EXERCISE_TITLE)} ` },
      { ...exercise, title: long(contract.MAX_EXERCISE_TITLE) },
    ],
    'title too long': [{ ...exercise, title: long(contract.MAX_EXERCISE_TITLE + 1) }, false],
    'blank title': [{ ...exercise, title: '   ' }, false],
    'missing title': [{ skillIds: [SKILL_A] }, false],
    'an https link': [
      { ...exercise, link: 'https://example.com/a' },
      { ...exercise, link: 'https://example.com/a' },
    ],
    'a null link': [
      { ...exercise, link: null },
      { ...exercise, link: null },
    ],
    'link at the limit': [
      { ...exercise, link: `https://e.com/${long(contract.MAX_EXERCISE_LINK - 14)}` },
      { ...exercise, link: `https://e.com/${long(contract.MAX_EXERCISE_LINK - 14)}` },
    ],
    'link too long': [
      { ...exercise, link: `https://e.com/${long(contract.MAX_EXERCISE_LINK - 13)}` },
      false,
    ],
    'a javascript: link': [{ ...exercise, link: 'javascript:alert(1)' }, false],
    'a link that is no URL': [{ ...exercise, link: 'example.com' }, false],
    'a note kept as sent': [
      { ...exercise, note: '  Use LRU.\n' },
      { ...exercise, note: '  Use LRU.\n' },
    ],
    'a blank note': [
      { ...exercise, note: '   ' },
      { ...exercise, note: '   ' },
    ],
    'note at the limit, as sent': [
      { ...exercise, note: long(contract.MAX_EXERCISE_NOTE) },
      { ...exercise, note: long(contract.MAX_EXERCISE_NOTE) },
    ],
    'note too long, as sent': [
      { ...exercise, note: ` ${long(contract.MAX_EXERCISE_NOTE)}` },
      false,
    ],
    'three Skills': [
      { ...exercise, skillIds: [SKILL_A, SKILL_B, SKILL_C] },
      { ...exercise, skillIds: [SKILL_A, SKILL_B, SKILL_C] },
    ],
    'four Skills': [{ ...exercise, skillIds: [SKILL_A, SKILL_B, SKILL_C, SKILL_D] }, false],
    'no Skills': [{ ...exercise, skillIds: [] }, false],
    'missing Skills': [{ title: 'Design a cache' }, false],
    'a malformed Skill id': [{ ...exercise, skillIds: ['not-a-uuid'] }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(exerciseCases))('exercise: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreateExercise)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const exerciseUpdateCases = {
    'a title': [{ title: ' Design a cache ' }, { title: 'Design a cache' }],
    'clearing the link and note': [
      { link: null, note: null },
      { link: null, note: null },
    ],
    'new Skills': [{ skillIds: [SKILL_B] }, { skillIds: [SKILL_B] }],
    archive: [{ archived: true }, { archived: true }],
    restore: [{ archived: false }, { archived: false }],
    empty: [{}, false],
    'only unknown keys': [{ inherited: true }, false],
    'no Skills': [{ skillIds: [] }, false],
    'an ftp link': [{ link: 'ftp://example.com' }, false],
    'blank title': [{ title: ' ' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(exerciseUpdateCases))('exercise update: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.UpdateExercise)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  // One more different Archetype id than a Persona can be based on, the first FIRST_ID.
  const FIRST_ID = 'aaaaaaaa-0000-4000-8000-000000000000';

  const ids = Array.from(
    { length: contract.MAX_PERSONA_ARCHETYPES + 1 },
    (_, i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`,
  );

  const personaCases = {
    plain: [{ name: 'Backend engineer' }, { name: 'Backend engineer' }],
    trimmed: [{ name: '  Backend engineer \n' }, { name: 'Backend engineer' }],
    '80 characters once trimmed': [{ name: ` ${long(80)} ` }, { name: long(80) }],
    '81 characters': [{ name: long(81) }, false],
    blank: [{ name: '   ' }, false],
    empty: [{ name: '' }, false],
    missing: [{}, false],
    'unknown key is dropped': [{ name: 'Mobile', skillIds: [] }, { name: 'Mobile' }],
    'with Archetypes': [
      { name: 'Mobile', archetypeIds: [FIRST_ID] },
      { name: 'Mobile', archetypeIds: [FIRST_ID] },
    ],
    [`${contract.MAX_PERSONA_ARCHETYPES} different Archetypes`]: [
      { name: 'Mobile', archetypeIds: ids.slice(0, contract.MAX_PERSONA_ARCHETYPES) },
      { name: 'Mobile', archetypeIds: ids.slice(0, contract.MAX_PERSONA_ARCHETYPES) },
    ],
    'one more different Archetype': [{ name: 'Mobile', archetypeIds: ids }, false],
    'a repeated Archetype counts once, in any case': [
      { name: 'Mobile', archetypeIds: [...ids.slice(0, 20), FIRST_ID.toUpperCase()] },
      { name: 'Mobile', archetypeIds: [...ids.slice(0, 20), FIRST_ID.toUpperCase()] },
    ],
    'a malformed Archetype id': [{ name: 'Mobile', archetypeIds: ['abc'] }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(personaCases))('persona: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreatePersona)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const personaUpdateCases = {
    rename: [{ name: ' Mobile ' }, { name: 'Mobile' }],
    archive: [{ archived: true }, { archived: true }],
    restore: [{ archived: false }, { archived: false }],
    empty: [{}, false],
    'only unknown keys': [{ skillIds: [] }, false],
    'blank name': [{ name: ' ' }, false],
    'archived as text': [{ archived: 'true' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(personaUpdateCases))('persona update: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.UpdatePersona)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const archetypesCases = {
    some: [{ archetypeIds: [FIRST_ID] }, { archetypeIds: [FIRST_ID] }],
    none: [{ archetypeIds: [] }, { archetypeIds: [] }],
    confirmed: [
      { archetypeIds: [], confirmed: true },
      { archetypeIds: [], confirmed: true },
    ],
    missing: [{}, false],
    'too many': [{ archetypeIds: ids }, false],
    'confirmed as text': [{ archetypeIds: [], confirmed: 'yes' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(archetypesCases))('persona archetypes: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.SetPersonaArchetypes)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  it('takes an optional confirmed to hide a Skill', () => {
    expect(Schema.decodeUnknownExit(contract.HidePersonaSkill)({})).toEqual(Exit.succeed({}));
    expect(Schema.decodeUnknownExit(contract.HidePersonaSkill)({ confirmed: true })).toEqual(
      Exit.succeed({ confirmed: true }),
    );
    expect(
      Exit.isFailure(Schema.decodeUnknownExit(contract.HidePersonaSkill)({ confirmed: 1 })),
    ).toBe(true);
  });

  it('reads a Persona from a server without its Archetypes, hides or allSkills as having none', () => {
    const persona = Schema.decodeUnknownSync(contract.Persona)({
      id: FIRST_ID,
      name: 'Backend',
      archivedAt: null,
      skillIds: [],
      createdAt: '2026-12-01T00:00:00.000Z',
    });

    expect(persona).toMatchObject({ archetypeIds: [], hiddenSkillIds: [], allSkills: [] });
  });

  it('takes a Skill id to add to a Persona, and refuses a malformed one', () => {
    const skillId = crypto.randomUUID();

    expect(Schema.decodeExit(contract.AddPersonaSkill)({ skillId })).toEqual(
      Exit.succeed({ skillId }),
    );
    expect(Exit.isFailure(Schema.decodeExit(contract.AddPersonaSkill)({ skillId: 'x' }))).toBe(
      true,
    );
  });

  // A Document's draft: kept exactly as sent, empty included, up to MAX_DOCUMENT_TEXT characters.
  const documentCases = {
    'empty text': [
      { text: '', revision: 0 },
      { text: '', revision: 0 },
    ],
    'spaces kept': [
      { text: '  Ada \n', revision: 3 },
      { text: '  Ada \n', revision: 3 },
    ],
    'the longest text': [
      { text: 'a'.repeat(contract.MAX_DOCUMENT_TEXT), revision: 1 },
      { text: 'a'.repeat(contract.MAX_DOCUMENT_TEXT), revision: 1 },
    ],
    'text too long': [{ text: 'a'.repeat(contract.MAX_DOCUMENT_TEXT + 1), revision: 1 }, false],
    'a negative revision': [{ text: '', revision: -1 }, false],
    'a fractional revision': [{ text: '', revision: 1.5 }, false],
    'the largest revision': [
      { text: '', revision: contract.MAX_REVISION },
      { text: '', revision: contract.MAX_REVISION },
    ],
    'a revision past the database integer': [
      { text: '', revision: contract.MAX_REVISION + 1 },
      false,
    ],
    'no revision': [{ text: '' }, false],
    'no text': [{ revision: 0 }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(documentCases))('document: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.PutDocument)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  // A Version's label: trimmed, at most MAX_VERSION_LABEL characters; blank is no label.
  const versionCases = {
    'no label': [{}, {}],
    'null label': [{ label: null }, { label: null }],
    'trims the label': [{ label: '  Sent to Acme ' }, { label: 'Sent to Acme' }],
    'a blank label is empty': [{ label: '   ' }, { label: '' }],
    'the longest label once trimmed': [
      { label: ` ${long(contract.MAX_VERSION_LABEL)} ` },
      { label: long(contract.MAX_VERSION_LABEL) },
    ],
    'label too long': [{ label: long(contract.MAX_VERSION_LABEL + 1) }, false],
    'a number label': [{ label: 5 }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(versionCases))('version: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreateVersion)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  // An Import: a save's text and revision, with a required label, trimmed like a Version's.
  const importCases = {
    'empty text': [
      { text: '', revision: 0, label: '' },
      { text: '', revision: 0, label: '' },
    ],
    'trims the label': [
      { text: 'Ada', revision: 3, label: ' Before import ' },
      { text: 'Ada', revision: 3, label: 'Before import' },
    ],
    'no label': [{ text: 'Ada', revision: 0 }, false],
    'a null label': [{ text: 'Ada', revision: 0, label: null }, false],
    'label too long': [
      { text: 'Ada', revision: 0, label: long(contract.MAX_VERSION_LABEL + 1) },
      false,
    ],
    'text too long': [
      { text: long(contract.MAX_DOCUMENT_TEXT + 1), revision: 0, label: '' },
      false,
    ],
    'no revision': [{ text: 'Ada', label: '' }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(importCases))('import: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.ImportDocument)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  it('encodes a Version’s label trimmed, as the typed client sends it', () => {
    expect(Schema.encodeUnknownExit(contract.CreateVersion)({ label: ' Acme ' })).toEqual(
      Exit.succeed({ label: 'Acme' }),
    );
  });

  // A Job description's text: trimmed, at most MAX_JOB_DESCRIPTION characters once trimmed, and
  // allowed to be empty, which clears it. The payload refuses a NUL.
  const jobDescriptionCases = {
    'trims the text': [{ text: '  Senior engineer…\n' }, { text: 'Senior engineer…' }],
    'empty text': [{ text: '' }, { text: '' }],
    'only whitespace is empty': [{ text: ' \n\t ' }, { text: '' }],
    'the longest text': [
      { text: 'a'.repeat(contract.MAX_JOB_DESCRIPTION) },
      { text: 'a'.repeat(contract.MAX_JOB_DESCRIPTION) },
    ],
    'the longest text once trimmed': [
      { text: ` ${'a'.repeat(contract.MAX_JOB_DESCRIPTION)}\n` },
      { text: 'a'.repeat(contract.MAX_JOB_DESCRIPTION) },
    ],
    'text too long': [{ text: 'a'.repeat(contract.MAX_JOB_DESCRIPTION + 1) }, false],
    'a NUL': [{ text: 'Senior\u0000engineer' }, false],
    'null text': [{ text: null }, false],
    'no text': [{}, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(jobDescriptionCases))('job description: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.PutJobDescription.check(contract.isFreeOfNul))(
      input,
    );

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  it('encodes a Job description trimmed, and refuses one too long before it is sent', () => {
    const encode = Schema.encodeUnknownExit(contract.PutJobDescription);

    expect(encode({ text: ' Senior engineer\n' })).toEqual(
      Exit.succeed({ text: 'Senior engineer' }),
    );
    expect(encode({ text: '   ' })).toEqual(Exit.succeed({ text: '' }));
    expect(Exit.isFailure(encode({ text: 'a'.repeat(contract.MAX_JOB_DESCRIPTION + 1) }))).toBe(
      true,
    );
  });

  it('reads a Job description without savedByClaude, from a server before it, as the user’s', () => {
    const decode = Schema.decodeUnknownSync(contract.JobDescription);

    expect(decode({ text: 'Senior engineer' })).toEqual({
      text: 'Senior engineer',
      savedByClaude: false,
    });
    expect(decode({ text: 'Senior engineer', savedByClaude: true })).toEqual({
      text: 'Senior engineer',
      savedByClaude: true,
    });
  });

  // Accept all: a revision, at most MAX_ACCEPT_ALL_IDS Suggestion ids (UUIDs), and whether to take
  // new claims. Empty and duplicate ids are allowed.
  const uuid = '00000000-0000-4000-8000-000000000001';

  const acceptAllCases = {
    'some ids': [
      { revision: 4, ids: [uuid, uuid], includeNewClaims: false },
      { revision: 4, ids: [uuid, uuid], includeNewClaims: false },
    ],
    'no ids': [
      { revision: 1, ids: [], includeNewClaims: true },
      { revision: 1, ids: [], includeNewClaims: true },
    ],
    'the most ids': [
      {
        revision: 1,
        ids: Array.from({ length: contract.MAX_ACCEPT_ALL_IDS }, () => uuid),
        includeNewClaims: false,
      },
      {
        revision: 1,
        ids: Array.from({ length: contract.MAX_ACCEPT_ALL_IDS }, () => uuid),
        includeNewClaims: false,
      },
    ],
    'too many ids': [
      {
        revision: 1,
        ids: Array.from({ length: contract.MAX_ACCEPT_ALL_IDS + 1 }, () => uuid),
        includeNewClaims: false,
      },
      false,
    ],
    'a malformed id': [{ revision: 1, ids: [uuid, 'abc'], includeNewClaims: false }, false],
    'no includeNewClaims': [{ revision: 1, ids: [] }, false],
    'a negative revision': [{ revision: -1, ids: [], includeNewClaims: false }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(acceptAllCases))('accept all: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.AcceptAllSuggestions)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  it('takes as many ids in Accept all as a Fork of any kind can have pending', () => {
    expect(contract.MAX_ACCEPT_ALL_IDS).toBe(
      Math.max(...Object.values(contract.MAX_PENDING_SUGGESTIONS)),
    );
    expect(contract.MAX_ACCEPT_ALL_IDS).toBe(10);
  });

  it('takes a revision to accept a Suggestion against', () => {
    expect(Schema.decodeExit(contract.AcceptSuggestion)({ revision: 3 })).toEqual(
      Exit.succeed({ revision: 3 }),
    );
    expect(Exit.isFailure(Schema.decodeUnknownExit(contract.AcceptSuggestion)({}))).toBe(true);
  });

  it('knows the two kinds of Document, and no other', () => {
    expect(Schema.is(contract.DocumentKind)('resume')).toBe(true);
    expect(Schema.is(contract.DocumentKind)('cover-letter')).toBe(true);
    expect(Schema.is(contract.DocumentKind)('portfolio')).toBe(false);
  });

  it('lists every Interview type in display order, every one of them saved by a Round', () => {
    expect(contract.INTERVIEW_TYPES).toEqual([
      'recruiter_screen',
      'hiring_manager',
      'coding',
      'algorithms',
      'low_level_design',
      'system_design',
      'behavioral',
      'take_home',
      'presentation',
      'other',
    ]);
    expect('OFFERED_INTERVIEW_TYPES' in contract).toBe(false);
    expect(Schema.is(contract.InterviewType)('algorithms')).toBe(true);

    for (const interviewType of contract.INTERVIEW_TYPES) {
      for (const schema of [contract.CreateRound, contract.UpdateRound]) {
        expect(Schema.is(schema)({ interviewType }), interviewType).toBe(true);
      }
    }
  });

  it('takes up to MAX_ROUND_SKILLS Skill ids on a Round, optional but never null', () => {
    const ids = Array.from({ length: contract.MAX_ROUND_SKILLS + 1 }, () => crypto.randomUUID());

    expect(contract.MAX_ROUND_SKILLS).toBe(10);

    for (const schema of [contract.CreateRound, contract.UpdateRound]) {
      const is = Schema.is(schema);

      expect(is({ interviewType: 'coding', skillIds: ids.slice(0, 10) })).toBe(true);
      expect(is({ interviewType: 'coding', skillIds: [] })).toBe(true);
      expect(is({ interviewType: 'coding' })).toBe(true);
      expect(is({ interviewType: 'coding', skillIds: ids })).toBe(false);
      expect(is({ interviewType: 'coding', skillIds: null })).toBe(false);
      expect(is({ interviewType: 'coding', skillIds: ['abc'] })).toBe(false);
    }
  });

  it('requires an Interview type to change a Round, and checks its schedule as RoundSchedule’s', () => {
    const is = Schema.is(contract.UpdateRound);

    expect(is({ dueOn: '2026-12-01' })).toBe(false);
    expect(is({ interviewType: 'coding', durationMinutes: 30 })).toBe(false);
    expect(
      is({
        interviewType: 'coding',
        startsAt: new Date('2026-11-25T15:30:00Z'),
        dueOn: '2026-11-25',
      }),
    ).toBe(false);
    expect(is({ interviewType: 'coding', dueOn: '2026-12-01' })).toBe(true);
  });

  it('reads a Round from a server before Skills as naming none, and an Agenda Round without them', () => {
    const fields = {
      id: 'r',
      applicationId: 'a',
      interviewType: 'coding',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    expect(Schema.decodeUnknownSync(contract.Round)(fields).skillIds).toEqual([]);
    expect(
      Schema.decodeUnknownSync(contract.Round)({ ...fields, skillIds: ['s1', 's2'] }).skillIds,
    ).toEqual(['s1', 's2']);
    expect('skillIds' in contract.AgendaRound.fields).toBe(false);
  });

  it.each(['algorithms', 'low_level_design'])('reads a Round of %s', (interviewType) => {
    const round = Schema.decodeUnknownSync(contract.Round)({
      id: 'r',
      applicationId: 'a',
      interviewType,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    expect(round.interviewType).toBe(interviewType);
  });

  it('reads a Round from a server before Tags as having none', () => {
    const round = Schema.decodeSync(contract.Round)({
      id: 'r',
      applicationId: 'a',
      interviewType: 'coding',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    expect(round.tags).toEqual([]);
  });

  // The browser's time zone, sent with a new Round and a status change for inferred Outcomes.
  const timeZoneCases = {
    'a city': ['America/New_York', true],
    'a deeper name': ['America/Argentina/Buenos_Aires', true],
    UTC: ['UTC', true],
    'an offset': ['+05:30', false],
    'a name Intl doesn’t know': ['Mars/Olympus_Mons', false],
    empty: ['', false],
    'with a space': ['America/New York', false],
  } satisfies Record<string, [string, boolean]>;

  it.each(Object.entries(timeZoneCases))('time zone: %s', (_name, [timeZone, valid]) => {
    const round = Schema.decodeExit(contract.CreateRound)({
      interviewType: 'coding',
      timeZone,
    });

    const update = Schema.decodeExit(contract.UpdateApplication)({
      status: 'rejected',
      timeZone,
    });

    const agenda = Schema.decodeExit(contract.AgendaQuery)({ timeZone });

    expect([Exit.isSuccess(round), Exit.isSuccess(update), Exit.isSuccess(agenda)]).toEqual([
      valid,
      valid,
      valid,
    ]);
  });

  it('reads the Agenda without a time zone', () => {
    expect(Schema.decodeExit(contract.AgendaQuery)({})).toEqual(Exit.succeed({}));
  });

  it('refuses an update with only a time zone: it changes nothing', () => {
    const exit = Schema.decodeExit(contract.UpdateApplication)({ timeZone: 'UTC' });

    expect(Exit.isFailure(exit)).toBe(true);
  });

  it.each(Object.entries(updateCases))('update: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.UpdateApplication)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const IdParams = Schema.Struct({ id: Schema.String.check(Schema.isUUID()) });

  it.each(Object.entries(idCases))('id: %s', (_name, [id, valid]) => {
    expect(Exit.isSuccess(Schema.decodeExit(IdParams)({ id }))).toBe(valid);
  });

  const report = { description: 'It broke', pagePath: '/' };

  const reportCases = {
    minimal: [report, report],
    'trims the description': [{ ...report, description: '  It broke \n' }, report],
    'reply email': [
      { ...report, replyEmail: 'me@example.com' },
      { ...report, replyEmail: 'me@example.com' },
    ],
    'null reply email': [
      { ...report, replyEmail: null },
      { ...report, replyEmail: null },
    ],
    '2000 chars': [
      { ...report, description: long(2000) },
      { ...report, description: long(2000) },
    ],
    'drops the query and hash': [
      { ...report, pagePath: '/reset-password?token=secret#top' },
      { ...report, pagePath: '/reset-password' },
    ],
    'unknown key is dropped': [{ ...report, userId: 'someone' }, report],
    'empty description': [{ ...report, description: '' }, false],
    'blank description': [{ ...report, description: '  \n ' }, false],
    '2001 chars': [{ ...report, description: long(2001) }, false],
    'malformed email': [{ ...report, replyEmail: 'me@' }, false],
    'email with spaces': [{ ...report, replyEmail: 'me @example.com' }, false],
    'missing page': [{ description: 'It broke' }, false],
    'any path, as on a mistyped link': [
      { ...report, pagePath: '/a%20b/~me/@x:y' },
      { ...report, pagePath: '/a%20b/~me/@x:y' },
    ],
    'a long path keeps 500 characters': [
      { ...report, pagePath: `/${long(600)}` },
      { ...report, pagePath: `/${long(499)}` },
    ],
    'page that is a URL': [{ ...report, pagePath: 'https://example.com/' }, false],
    'page that is not a path': [{ ...report, pagePath: 'settings' }, false],
    'with diagnostics': [
      { ...report, diagnostics: { mode: 'dark', requests: [], errors: [] } },
      { ...report, diagnostics: { mode: 'dark', requests: [], errors: [] } },
    ],
    'diagnostics with an unknown mode': [{ ...report, diagnostics: { mode: 'pink' } }, false],
    'diagnostics with a Theme': [
      { ...report, diagnostics: { mode: 'dark', theme: 'fantasy' } },
      { ...report, diagnostics: { mode: 'dark', theme: 'fantasy' } },
    ],
    // What a build from before the Mode had its own name sent: refused, a 400.
    'diagnostics with a Mode as the Theme': [{ ...report, diagnostics: { theme: 'dark' } }, false],
    'a negative status': [
      {
        ...report,
        diagnostics: { requests: [{ method: 'GET', path: '/', status: -1, secondsBefore: 0 }] },
      },
      false,
    ],
  } satisfies Record<string, Case>;

  it.each(Object.entries(reportCases))('report: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.CreateReport)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const themeChoiceCases = {
    fantasy: [{ theme: 'fantasy' }, { theme: 'fantasy' }],
    corporate: [{ theme: 'corporate' }, { theme: 'corporate' }],
    'null, the default Theme': [{ theme: null }, { theme: null }],
    'an unknown Theme': [{ theme: 'pink' }, false],
    'a Theme in the wrong case': [{ theme: 'Corporate' }, false],
    'no theme': [{}, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(themeChoiceCases))('theme choice: %s', (_name, [input, decoded]) => {
    const exit = Schema.decodeUnknownExit(contract.ThemeChoice)(input);

    if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
    else expect(exit).toEqual(Exit.succeed(decoded));
  });

  const updatePreferencesCases = {
    letter: [{ paperSize: 'letter' }, { paperSize: 'letter' }],
    a4: [{ paperSize: 'a4' }, { paperSize: 'a4' }],
    'an unknown size': [{ paperSize: 'legal' }, false],
    'a size in the wrong case': [{ paperSize: 'A4' }, false],
    'null, which is not a size': [{ paperSize: null }, false],
    'no field set': [{}, false],
    'a field set to undefined': [{ paperSize: undefined }, false],
  } satisfies Record<string, Case>;

  it.each(Object.entries(updatePreferencesCases))(
    'update preferences: %s',
    (_name, [input, decoded]) => {
      const exit = Schema.decodeUnknownExit(contract.UpdatePreferences)(input);

      if (decoded === false) expect(Exit.isFailure(exit)).toBe(true);
      else expect(exit).toEqual(Exit.succeed(decoded));
    },
  );

  // The typed client encodes request bodies before sending them, so text must trim on the way
  // out too: a form value of " Acme" is sent as "Acme" rather than refused in the browser.
  it('encodes text trimmed, and refuses blank text before it is sent', () => {
    const encode = Schema.encodeUnknownExit(contract.CreateApplication);

    expect(encode({ company: ' Acme ', jobTitle: 'SWE\n' })).toEqual(
      Exit.succeed({ company: 'Acme', jobTitle: 'SWE' }),
    );
    expect(Exit.isFailure(encode({ company: '  ', jobTitle: 'SWE' }))).toBe(true);
    expect(Exit.isFailure(encode({ company: long(201), jobTitle: 'SWE' }))).toBe(true);
  });
});

// The web app decodes responses with the contract, so it must read what a server one release
// either side of it sends: a tab left open across a deploy or a rollback (ADR-0014, ADR-0045).
describe('responses from the release before the status rework still decode', () => {
  const before = {
    id: '00000000-0000-4000-8000-000000000001',
    company: 'Acme',
    jobTitle: 'SWE',
    jobUrl: null,
    status: 'interviewing',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };

  it('reads a missing applied date as null', () => {
    expect(Schema.decodeUnknownSync(contract.Application)(before)).toMatchObject({
      status: 'interviewing',
      appliedAt: null,
    });
  });

  it('reads a missing Persona as none', () => {
    expect(Schema.decodeUnknownSync(contract.Application)(before).personaId).toBeNull();
  });

  // Release 3 of ADR-0045: no deployed release returns `screening` any more, so there's one list
  // of statuses and a response carrying it is malformed.
  it('rejects a response with screening', () => {
    const screening = { ...before, status: 'screening' };

    expect(Exit.isFailure(Schema.decodeUnknownExit(contract.Application)(screening))).toBe(true);
  });

  it('reads a Round from before scheduling as not scheduled yet', () => {
    const round = {
      id: '00000000-0000-4000-8000-000000000002',
      applicationId: before.id,
      interviewType: 'coding',
      createdAt: before.createdAt,
      updatedAt: before.updatedAt,
    };

    expect(Schema.decodeUnknownSync(contract.Round)(round)).toMatchObject({
      startsAt: null,
      durationMinutes: null,
      dueOn: null,
      selfRating: null,
      ratingNote: null,
      outcome: 'pending',
      outcomeSetByUser: false,
    });
  });

  it('reads a saved application', () => {
    const saved = { ...before, status: 'saved', appliedAt: null };

    expect(Schema.decodeUnknownSync(contract.Application)(saved).status).toBe('saved');
  });

  it('reads a Fork in an Application’s documents from before Suggestions as having none pending', () => {
    const document = Schema.decodeSync(contract.ApplicationDocument)({
      kind: 'resume',
      source: 'fork',
      fork: {
        id: '00000000-0000-4000-8000-000000000003',
        versionId: '00000000-0000-4000-8000-000000000004',
        versionNumber: 1,
        sentAt: null,
        updatedAt: before.updatedAt,
      },
    });

    expect(document).toMatchObject({ fork: { pendingSuggestions: 0 } });
  });

  it('reads a Suggestion from before replacing as having replaced none', () => {
    const suggestion = Schema.decodeSync(contract.Suggestion)({
      id: '00000000-0000-4000-8000-000000000005',
      passage: 'Led',
      replacement: 'Ran',
      reason: 'Shorter.',
      jobQuote: null,
      newClaim: false,
      createdAt: before.updatedAt,
    });

    expect(suggestion.replaced).toBeNull();
  });

  it('reads a Skill from before subskills as top-level', () => {
    const skill = Schema.decodeSync(contract.Skill)({
      id: '00000000-0000-4000-8000-000000000006',
      name: 'System design',
      archivedAt: null,
      createdAt: before.createdAt,
    });

    expect(skill.parentId).toBeNull();
  });
});

describe('real responses from the current API decode with the contract', () => {
  const t = setupTestApp();
  let cookie: string;

  beforeAll(() => t.migrate());
  beforeEach(async () => {
    await t.reset();
    ({ cookie } = await signUp(t));
  });
  afterAll(() => t.close());

  it('applications, health and auth-config', async () => {
    const created = await t.inject({
      method: 'POST',
      url: '/api/applications',
      headers: { cookie },
      payload: { company: 'Acme', jobTitle: 'SWE', jobUrl: 'https://example.com' },
    });

    const id = Schema.decodeUnknownSync(contract.Application)(created.json()).id;

    const list = await t.inject({
      method: 'GET',
      url: '/api/applications',
      headers: { cookie },
    });

    const one = await t.inject({
      method: 'GET',
      url: `/api/applications/${id}`,
      headers: { cookie },
    });

    await t.inject({
      method: 'POST',
      url: `/api/applications/${id}/rounds`,
      headers: { cookie },
      payload: { interviewType: 'coding', dueOn: '9999-12-31' },
    });

    const agenda = await t.inject({
      method: 'GET',
      url: '/api/agenda?timeZone=Asia/Tokyo',
      headers: { cookie },
    });

    const health = await t.inject({ method: 'GET', url: '/api/health' });
    const authConfig = await t.inject({ method: 'GET', url: '/api/auth-config' });

    const receipt = await t.inject({
      method: 'POST',
      url: '/api/reports',
      payload: { description: 'It broke', pagePath: '/' },
    });

    const decoded = Schema.decodeUnknownSync(contract.Application)(created.json());

    expect(decoded.createdAt).toBeInstanceOf(Date);
    expect(decoded.createdAt.toISOString()).toBe(created.json<{ createdAt: string }>().createdAt);
    expect(() =>
      Schema.decodeUnknownSync(Schema.Array(contract.Application))(list.json()),
    ).not.toThrow();
    expect(() => Schema.decodeUnknownSync(contract.Application)(one.json())).not.toThrow();
    expect(
      Schema.decodeUnknownSync(Schema.Array(contract.AgendaRound))(agenda.json()),
    ).toMatchObject([{ applicationId: id, company: 'Acme', jobTitle: 'SWE', dueOn: '9999-12-31' }]);
    expect(() => Schema.decodeUnknownSync(contract.Health)(health.json())).not.toThrow();
    expect(() => Schema.decodeUnknownSync(contract.AuthConfig)(authConfig.json())).not.toThrow();
    expect(receipt.statusCode).toBe(201);
    expect(() => Schema.decodeUnknownSync(contract.ReportReceipt)(receipt.json())).not.toThrow();
  });

  it('refuses a malformed Suggestion id, in the path or in Accept all’s ids, with a 400', async () => {
    const id = crypto.randomUUID();
    const suggestions = `/api/applications/${id}/documents/resume/fork/suggestions`;

    const responses = [
      await t.inject({
        method: 'POST',
        url: `${suggestions}/not-a-uuid/accept`,
        headers: { cookie },
        payload: { revision: 1 },
      }),
      await t.inject({
        method: 'DELETE',
        url: `${suggestions}/not-a-uuid`,
        headers: { cookie },
      }),
      await t.inject({
        method: 'POST',
        url: `${suggestions}/accept-all`,
        headers: { cookie },
        payload: { revision: 1, ids: ['not-a-uuid'], includeNewClaims: false },
      }),
    ];

    expect(responses.map((res) => res.statusCode)).toEqual([400, 400, 400]);
  });
});

describe('the contract matches the routes the server answers', () => {
  const t = setupTestApp();

  afterAll(() => t.close());

  it('same methods and paths, except Better Auth (mounted separately)', async () => {
    const served = await t.routes();

    const declared = new Set<string>();

    HttpApi.reflect(contract.RoundtableApi, {
      onGroup: () => {},
      onEndpoint: ({ endpoint }) => declared.add(`${endpoint.method} ${endpoint.path}`),
    });

    expect([...declared].sort()).toEqual(served);
    expect(served).toContain('PUT /api/me/theme');
  });
});

describe('a Round’s endpoints', () => {
  // Every endpoint under a Round's path answers a missing or another user's Round, or one of a
  // missing or another user's Application, as RoundNotFound, and never as ApplicationNotFound.
  it('declare RoundNotFound and not ApplicationNotFound', () => {
    const declared: Record<string, { round: boolean; application: boolean }> = {};

    HttpApi.reflect(contract.RoundtableApi, {
      onGroup: () => {},
      onEndpoint: ({ endpoint }) => {
        if (!endpoint.path.includes('/:roundId')) return;

        const answers = (error: contract.RoundNotFound | contract.ApplicationNotFound) =>
          [...endpoint.error].some((schema) => Schema.is(schema)(error));

        declared[endpoint.identifier] = {
          round: answers(new contract.RoundNotFound()),
          application: answers(new contract.ApplicationNotFound()),
        };
      },
    });

    const expected = { round: true, application: false };

    expect(declared).toEqual({
      updateRound: expected,
      scheduleRound: expected,
      rateRound: expected,
      setRoundOutcome: expected,
      deleteRound: expected,
      addTag: expected,
      removeTag: expected,
      setPrepNotes: expected,
      addPrepTask: expected,
      updatePrepTask: expected,
      deletePrepTask: expected,
    });
  });
});

describe('expected errors stay out of Sentry', () => {
  // A new error class fails the first test until it's listed here and checked below. A 5xx error
  // is unexpected by definition and may be reported; a 4xx one must set ErrorReporter.ignore.
  it('lists every error class in the contract', () => {
    const errorClassNames = Object.entries(contract)
      .filter(([, value]) => value instanceof Function && value.prototype instanceof Error)
      .map(([name]) => name);

    expect(errorClassNames.sort()).toEqual([
      'ApplicationHasForks',
      'ApplicationHasNoPersona',
      'ApplicationNotFound',
      'ApplicationSent',
      'ArchetypeNotFound',
      'ConnectedAppNotFound',
      'DocumentEmpty',
      'DraftChanged',
      'ExerciseNotFound',
      'ForkNotFound',
      'ForkSent',
      'ForkTooLong',
      'LosesOwnItems',
      'PersonaArchived',
      'PersonaNameTaken',
      'PersonaNotFound',
      'PrepTaskNotFound',
      'ReportNotFound',
      'ReportRateLimited',
      'RoundNotFound',
      'SkillAlreadyMatched',
      'SkillArchived',
      'SkillNameTaken',
      'SkillNotFound',
      'SuggestionNoLongerFits',
      'SuggestionNotFound',
      'TooManyApplications',
      'TooManyExercises',
      'TooManyPersonaSkills',
      'TooManyPersonas',
      'TooManyPrepTasks',
      'TooManyRounds',
      'TooManySkills',
      'TooManyTags',
      'TooManyVersions',
      'Unauthorized',
      'VersionNotFound',
    ]);
  });

  it('ForkNotFound (404), ForkSent, ApplicationSent, ApplicationHasNoPersona and ApplicationHasForks (409) set ErrorReporter.ignore', () => {
    expect(new contract.ForkNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ForkSent()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ApplicationSent()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ApplicationHasNoPersona()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ApplicationHasForks()[ErrorReporter.ignore]).toBe(true);
  });

  it('TooManyVersions, TooManyApplications and TooManyRounds (400) set ErrorReporter.ignore', () => {
    expect(new contract.TooManyVersions()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyApplications()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyRounds()[ErrorReporter.ignore]).toBe(true);
  });

  it('DocumentEmpty (409) and VersionNotFound (404) set ErrorReporter.ignore', () => {
    expect(new contract.DocumentEmpty()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.VersionNotFound()[ErrorReporter.ignore]).toBe(true);
  });

  it('PersonaNotFound (404), TooManyPersonas and TooManyPersonaSkills (400), PersonaNameTaken, PersonaArchived, SkillArchived and DraftChanged (409) set ErrorReporter.ignore', () => {
    expect(new contract.DraftChanged()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.PersonaNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyPersonas()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyPersonaSkills()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.PersonaNameTaken({ archived: true })[ErrorReporter.ignore]).toBe(true);
    expect(new contract.PersonaArchived()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.SkillArchived()[ErrorReporter.ignore]).toBe(true);
  });

  it('SuggestionNotFound (404), SuggestionNoLongerFits and ForkTooLong (409) set ErrorReporter.ignore', () => {
    expect(new contract.SuggestionNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.SuggestionNoLongerFits()[ErrorReporter.ignore]).toBe(true);
    expect(
      new contract.ForkTooLong({ max: contract.MAX_DOCUMENT_TEXT })[ErrorReporter.ignore],
    ).toBe(true);
  });

  it('SkillAlreadyMatched (409) sets ErrorReporter.ignore', () => {
    expect(new contract.SkillAlreadyMatched()[ErrorReporter.ignore]).toBe(true);
  });

  it('ArchetypeNotFound (404) and LosesOwnItems (409) set ErrorReporter.ignore', () => {
    expect(new contract.ArchetypeNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.LosesOwnItems({ subskills: [], exercises: [] })[ErrorReporter.ignore]).toBe(
      true,
    );
  });

  it('ExerciseNotFound (404) and TooManyExercises (400) set ErrorReporter.ignore', () => {
    expect(new contract.ExerciseNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyExercises()[ErrorReporter.ignore]).toBe(true);
  });

  it('ConnectedAppNotFound (404) sets ErrorReporter.ignore', () => {
    expect(new contract.ConnectedAppNotFound()[ErrorReporter.ignore]).toBe(true);
  });

  it('ApplicationNotFound, RoundNotFound, PrepTaskNotFound, SkillNotFound and ReportNotFound (404), TooManyTags, TooManyPrepTasks and TooManySkills (400), Unauthorized (401), SkillNameTaken (409) and ReportRateLimited (429) set ErrorReporter.ignore', () => {
    expect(new contract.PrepTaskNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyPrepTasks()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.SkillNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.SkillNameTaken({ archived: false })[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManySkills()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.TooManyTags()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ApplicationNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.RoundNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ReportNotFound()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.Unauthorized()[ErrorReporter.ignore]).toBe(true);
    expect(new contract.ReportRateLimited()[ErrorReporter.ignore]).toBe(true);
  });
});

describe('a NUL character in a request body', () => {
  // Postgres can't store it in text or jsonb, so it must be a 400 before any handler runs.
  it('is refused by every endpoint that takes a body', () => {
    const checked: string[] = [];
    const missing: string[] = [];

    HttpApi.reflect(contract.RoundtableApi, {
      onGroup: () => {},
      onEndpoint: ({ endpoint }) => {
        for (const payload of endpoint.payload.values()) {
          for (const schema of 'schemas' in payload ? payload.schemas : []) {
            const refuses = schema.ast.checks?.includes(contract.isFreeOfNul) ?? false;

            (refuses ? checked : missing).push(endpoint.identifier);
          }
        }
      },
    });

    expect(missing).toEqual([]);
    expect(checked).toEqual(expect.arrayContaining(['createReport', 'create', 'put', 'setTheme']));
  });

  it.each([
    ['a value', { company: 'a\u0000b', jobTitle: 'B' }, ['company']],
    ['an array', { tags: ['x', 'a\u0000'] }, ['tags', 1]],
    ['a key', { company: 'A', ['x\u0000']: 1 }, ['x\u0000']],
    ['a nested value', { d: { errors: [{ message: '\u0000' }] } }, ['d', 'errors', 0, 'message']],
    ['a nested key before a later one', { a: { ['\u0000']: 1 }, ['b\u0000']: 1 }, ['a', '\u0000']],
    ['a key before its value', { ['k\u0000']: '\u0000' }, ['k\u0000']],
  ])('in %s is found, with its path', (_where, input, path) => {
    expect(contract.nulPath(input)).toEqual(path);
  });

  it.each([
    ['plain values', { company: 'A', tags: ['x'], n: 1, none: null, yes: true }],
    ['a backslash and u0000', { company: 'a\\u0000b' }],
  ])('is not found in %s', (_what, input) => {
    expect(contract.nulPath(input)).toBeUndefined();
  });

  // A body nested a hundred thousand levels deep is a few hundred KiB: the walk must not recurse
  // or copy its path per level.
  const nested = (depth: number, leaf: string) =>
    JSON.parse(`${'['.repeat(depth)}${JSON.stringify(leaf)}${']'.repeat(depth)}`);

  it('is found in a value nested 100,000 deep, with its path', () => {
    const path = contract.nulPath(nested(100_000, 'a\u0000'));

    expect(path).toHaveLength(100_000);
    expect(path?.every((key) => key === 0)).toBe(true);
  });

  it('is not found in a value nested 100,000 deep without one', () => {
    expect(contract.nulPath(nested(100_000, 'a'))).toBeUndefined();
  });

  it('fails decoding at the field it is in', () => {
    const decoded = Schema.decodeUnknownExit(
      contract.CreateApplication.check(contract.isFreeOfNul),
    )({ company: 'a\u0000b', jobTitle: 'B' });

    expect(Exit.isFailure(decoded)).toBe(true);
    expect(String(decoded)).toContain('must not contain NUL characters');
    expect(String(decoded)).toContain('["company"]');
  });
});
