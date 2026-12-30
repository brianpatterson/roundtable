// The rules the Archetype files keep (roadmap step 11). They're edited by hand, and users' rows name
// their ids, so a slip here would reach someone's library.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  INTERVIEW_TYPES,
  isSkillId,
  isWebUrl,
  MAX_EXERCISE_LINK,
  MAX_EXERCISE_SKILLS,
  MAX_EXERCISE_TITLE,
  MAX_SKILL_NAME,
} from '@roundtable/contract';
import { ARCHETYPE_FILES } from './index.js';

const { archetypes, skills } = ARCHETYPE_FILES;

/** Everything with an id, and the name the snapshot shows for it. */
const items = [
  ...archetypes.map(({ id, name }) => ({ id, label: `Archetype: ${name}` })),
  ...skills.flatMap((skill) => [
    { id: skill.id, label: `Skill: ${skill.name}` },
    ...skill.subskills.map(({ id, name }) => ({ id, label: `Subskill: ${skill.name} / ${name}` })),
    ...skill.exercises.map(({ id, title }) => ({
      id,
      label: `Exercise: ${skill.name} / ${title}`,
    })),
  ]),
];

/** The values that appear more than once, ignoring case, as Skill names are compared. */
const repeated = (values: readonly string[]) => {
  const seen = new Set<string>();

  return values.filter((value) => {
    const key = value.toLowerCase();

    if (seen.has(key)) return true;

    seen.add(key);

    return false;
  });
};

/** The values that are blank, padded with spaces, or longer than `max`. */
const outsideLimit = (values: readonly string[], max: number) =>
  values.filter((value) => value === '' || value !== value.trim() || value.length > max);

/** The values that are blank or padded with spaces. */
const blank = (values: readonly string[]) =>
  values.filter((value) => value === '' || value !== value.trim());

/**
 * Each source `NOTICES.md` credits, by its URL, with the files it says draw on it. The "Only linked
 * to" section has no source line, since nothing is taken from it.
 */
const noticedSources = readFileSync(new URL('NOTICES.md', import.meta.url), 'utf8')
  .split('\n## ')
  .flatMap((section) => {
    const url = /\*\*Source:\*\* <([^>]+)>/.exec(section)?.[1];

    if (url === undefined) return [];

    return [{ url, files: [...section.matchAll(/`([a-z-]+\.ts)`/g)].map(([, file]) => file) }];
  });

/** The file a Skill is kept in: its name in kebab case. */
const fileOf = (skillName: string) => `${skillName.toLowerCase().replaceAll(' ', '-')}.ts`;

describe('the Archetype files', () => {
  it('give every item a UUID of its own', () => {
    expect(items.filter(({ id }) => !isSkillId(id))).toEqual([]);

    expect(repeated(items.map(({ id }) => id))).toEqual([]);
  });

  // Sorted by id, so moving an item changes nothing here, and a line that goes or changes its id is
  // one to stop at: users' rows may name it. Mark a dropped item `retired` instead of deleting it.
  it('keep every id', async () => {
    const lines = items.map(({ id, label }) => `${id}  ${label}\n`).toSorted();

    await expect(lines.join('')).toMatchFileSnapshot('ids.snapshot.txt');
  });

  it('name each Archetype, and each of its Skills, once', () => {
    const known = new Set(skills.map(({ id }) => id));

    expect(repeated(archetypes.map(({ name }) => name))).toEqual([]);

    expect(
      outsideLimit(
        archetypes.map(({ name }) => name),
        MAX_SKILL_NAME,
      ),
    ).toEqual([]);

    for (const { name, skillIds } of archetypes) {
      expect(skillIds, name).not.toEqual([]);

      expect(repeated(skillIds), name).toEqual([]);

      expect(
        skillIds.filter((id) => !known.has(id)),
        name,
      ).toEqual([]);
    }
  });

  it('name each Skill once, within the limit', () => {
    const names = skills.map(({ name }) => name);

    expect(repeated(names)).toEqual([]);

    expect(outsideLimit(names, MAX_SKILL_NAME)).toEqual([]);
  });

  it.each(skills)('$name: subskills and Exercises are named once, within the limits', (skill) => {
    const names = skill.subskills.map(({ name }) => name);
    const titles = skill.exercises.map(({ title }) => title);

    expect(repeated(names)).toEqual([]);

    expect(outsideLimit(names, MAX_SKILL_NAME)).toEqual([]);

    expect(repeated(titles)).toEqual([]);

    expect(outsideLimit(titles, MAX_EXERCISE_TITLE)).toEqual([]);
  });

  it.each(skills)('$name: each Exercise is best for one to three of its subskills', (skill) => {
    const own = new Set(skill.subskills.map(({ id }) => id));

    for (const { title, subskillIds } of skill.exercises) {
      expect(subskillIds.length, title).toBeGreaterThanOrEqual(1);

      expect(subskillIds.length, title).toBeLessThanOrEqual(MAX_EXERCISE_SKILLS);

      expect(repeated(subskillIds), title).toEqual([]);

      expect(
        subskillIds.filter((id) => !own.has(id)),
        title,
      ).toEqual([]);
    }
  });

  it.each(skills)('$name: lists each Interview type that tests it once', (skill) => {
    const known = new Set<string>(INTERVIEW_TYPES);

    expect(skill.interviewTypes.filter((type) => !known.has(type))).toEqual([]);

    expect(repeated(skill.interviewTypes)).toEqual([]);
  });

  // A Round of any type that tests a Skill is one every Archetype can prepare for.
  it.each(archetypes)('$name: has a Skill for each Interview type that tests one', (archetype) => {
    const tested = new Set(skills.flatMap(({ interviewTypes }) => interviewTypes));

    const own = new Set(
      skills
        .filter(({ id }) => archetype.skillIds.includes(id))
        .flatMap(({ interviewTypes }) => interviewTypes),
    );

    expect([...tested].filter((type) => !own.has(type))).toEqual([]);
  });

  // Each file's credits say in short what NOTICES.md says, for the app to show (ADR-0134).
  it.each(skills)('$name: credits every source NOTICES.md says it draws on', (skill) => {
    const noticed = noticedSources
      .filter(({ files }) => files.includes(fileOf(skill.name)))
      .map(({ url }) => url);

    expect(skill.credits.map(({ url }) => url).toSorted()).toEqual(noticed.toSorted());
  });

  it.each(skills)('$name: each credit names its source, license and changes', (skill) => {
    expect(
      blank(skill.credits.flatMap(({ name, license, changes }) => [name, license, changes])),
    ).toEqual([]);
  });

  it.each(skills)('$name: every link is a web address within the limit', (skill) => {
    const links = [
      ...skill.exercises.flatMap(({ link }) => link ?? []),
      ...skill.credits.flatMap(({ url, licenseUrl }) => [url, licenseUrl]),
    ];

    expect(links.filter((link) => !isWebUrl(link) || link.length > MAX_EXERCISE_LINK)).toEqual([]);
  });
});
