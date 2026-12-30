// The rules the Archetype files keep (roadmap step 11). They're edited by hand, and users' rows name
// their ids, so a slip here would reach someone's library.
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

/** The Interview types no Skill is for: a Round of one has nothing in the files to practice. */
const untested = new Set(['recruiter_screen', 'take_home', 'presentation', 'other']);

/** The sources `NOTICES.md` gives full notices for, by their repository's address. Keep the two in step. */
const noticed = [
  'https://github.com/design-gurus/amazon-leadership-principles',
  'https://github.com/design-gurus/frontend-system-design-interview',
  'https://github.com/design-gurus/grokking-system-design',
  'https://github.com/donnemartin/system-design-primer',
  'https://github.com/neetcode-gh/leetcode',
  'https://github.com/sumitsingh4411/frontend-interview-questions',
];

/** Every source some file credits, by its URL. */
const creditedSources = [
  ...new Set(skills.flatMap(({ credits }) => credits.map(({ url }) => url))),
];

/** Whether `link` is a page of the source at `url`. */
const isPageOf = (link: string, url: string) =>
  link === url || link.startsWith(`${url}/`) || link.startsWith(`${url}#`);

/**
 * The sources the files only link to, copying nothing from them, so they need no credit (ADR-0134:
 * Awesome Low Level Design's GPL terms don't reach our files that way). A new source is either
 * credited by the Skills that draw on it or added here.
 */
const linkedOnly = [
  'https://leetcode.com',
  'https://github.com/ashishps1/awesome-low-level-design',
  'https://www.w3.org',
  'https://developer.mozilla.org',
  'https://cheatsheetseries.owasp.org',
  'https://www.postgresql.org',
  'https://use-the-index-luke.com',
  'https://pgexercises.com',
];

/** The Interview types about no one subject, which no Skill is tested by (roadmap step 11). */
const testsNoSkill = new Set<string>(['recruiter_screen', 'take_home', 'presentation', 'other']);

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

  // A Round about a subject (behavioral, system design …) is one some Skill prepares for.
  it('test a Skill in every Interview type about a subject', () => {
    const tested = new Set<string>(skills.flatMap(({ interviewTypes }) => interviewTypes));

    expect(INTERVIEW_TYPES.filter((type) => !testsNoSkill.has(type) && !tested.has(type))).toEqual(
      [],
    );

    expect([...tested].filter((type) => testsNoSkill.has(type))).toEqual([]);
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

  // A source one file credits is one its content is drawn from, so every Skill whose Exercises link
  // into it credits it too, for the app to show (ADR-0134).
  it.each(skills)('$name: credits every credited source its Exercises link into', (skill) => {
    const own = new Set(skill.credits.map(({ url }) => url));
    const links = skill.exercises.flatMap(({ link }) => link ?? []);

    const drawnOn = creditedSources.filter((url) => links.some((link) => isPageOf(link, url)));

    expect(drawnOn.filter((url) => !own.has(url))).toEqual([]);
  });

  // A Skill's content is drawn from the sources its Exercises link into, unless we only link there.
  it.each(skills)('$name: credits the source of every Exercise link', (skill) => {
    const sources = [...skill.credits.map(({ url }) => url), ...linkedOnly];
    const links = skill.exercises.flatMap(({ link }) => link ?? []);

    expect(links.filter((link) => !sources.some((url) => isPageOf(link, url)))).toEqual([]);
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

  it.each(skills)('$name: lists each Interview type that tests it once', ({ interviewTypes }) => {
    const known = new Set<string>(INTERVIEW_TYPES);

    expect(interviewTypes.filter((type) => !known.has(type))).toEqual([]);

    expect(repeated(interviewTypes)).toEqual([]);
  });

  it('give every Interview type a Round can practice for a Skill that it tests', () => {
    const tested = new Set<string>(skills.flatMap(({ interviewTypes }) => interviewTypes));

    expect(INTERVIEW_TYPES.filter((type) => !untested.has(type) && !tested.has(type))).toEqual([]);

    expect([...untested].filter((type) => tested.has(type))).toEqual([]);
  });

  it.each(skills)('$name: each credit names its source, license and our changes', (skill) => {
    expect(
      blank(skill.credits.flatMap(({ name, license, changes }) => [name, license, changes])),
    ).toEqual([]);
  });

  // A source no Skill credits any more is a notice to remove, and one with no notice needs one.
  it('credit every source NOTICES.md gives a notice for, and only those', () => {
    const credited = new Set(skills.flatMap(({ credits }) => credits.map(({ url }) => url)));

    expect([...credited].toSorted()).toEqual(noticed);
  });

  it.each(skills)('$name: names only Interview types the app knows', (skill) => {
    const known = new Set<string>(INTERVIEW_TYPES);

    expect(skill.interviewTypes.filter((type) => !known.has(type))).toEqual([]);

    expect(repeated(skill.interviewTypes)).toEqual([]);
  });

  it.each(skills)('$name: each credit names its source, license and changes', (skill) => {
    const texts = skill.credits.flatMap(({ name, license, changes }) => [name, license, changes]);

    expect(texts.filter((text) => text === '' || text !== text.trim())).toEqual([]);
  });

  // The app shows a Skill's own credits beside its Exercises, so a Skill that links into a credited
  // source's pages has to credit that source itself.
  it.each(skills)('$name: credits each source its Exercises link into', (skill) => {
    const own = new Set(skill.credits.map(({ url }) => url));

    const uncredited = skill.exercises.flatMap(({ link }) =>
      creditedSources.flatMap((url) =>
        link !== undefined && isWithin(link, url) && !own.has(url) ? [{ link, url }] : [],
      ),
    );

    expect(uncredited).toEqual([]);
  });
});

/** Whether `link` is the page at `url` or one beneath it. */
function isWithin(link: string, url: string) {
  return link === url || link.startsWith(`${url}/`) || link.startsWith(`${url}#`);
}
