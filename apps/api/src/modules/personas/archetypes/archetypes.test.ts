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
import { ACCESSIBILITY } from './accessibility.js';
import { ALGORITHMS } from './algorithms.js';
import { BACKEND_SYSTEM_DESIGN } from './backend-system-design.js';
import { BEHAVIORAL } from './behavioral.js';
import { COMPONENT_DESIGN } from './component-design.js';
import { DATABASES } from './databases.js';
import { FRONTEND_SYSTEM_DESIGN } from './frontend-system-design.js';
import { ARCHETYPE_FILES } from './index.js';
import { LOW_LEVEL_DESIGN } from './low-level-design.js';
import { SECURITY } from './security.js';
import type { FileSkill } from './types.js';

const { archetypes, skills } = ARCHETYPE_FILES;

/** Each Skill by the name of its file, as NOTICES.md names it. */
const SKILL_FILES = new Map<string, FileSkill>([
  ['accessibility.ts', ACCESSIBILITY],
  ['algorithms.ts', ALGORITHMS],
  ['backend-system-design.ts', BACKEND_SYSTEM_DESIGN],
  ['behavioral.ts', BEHAVIORAL],
  ['component-design.ts', COMPONENT_DESIGN],
  ['databases.ts', DATABASES],
  ['frontend-system-design.ts', FRONTEND_SYSTEM_DESIGN],
  ['low-level-design.ts', LOW_LEVEL_DESIGN],
  ['security.ts', SECURITY],
]);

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

  it.each(skills)('$name: every link is a web address within the limit', (skill) => {
    const links = [
      ...skill.exercises.flatMap(({ link }) => link ?? []),
      ...skill.credits.flatMap(({ url, licenseUrl }) => [url, licenseUrl]),
    ];

    expect(links.filter((link) => !isWebUrl(link) || link.length > MAX_EXERCISE_LINK)).toEqual([]);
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

  it.each(skills)('$name: each credit has its full notice in NOTICES.md', (skill) => {
    const noticed = new Set(noticedFiles().map(({ source }) => source));

    expect(skill.credits.filter(({ url }) => !noticed.has(url))).toEqual([]);
  });

  // NOTICES.md names, for each source, the files that draw on it; the app shows only the files' own
  // credits, so a file NOTICES.md names has to credit that source itself.
  it.each(noticedFiles())(
    '$file credits $source, as NOTICES.md says it draws on it',
    ({ file, source }) => {
      const skill = SKILL_FILES.get(file);

      expect(skill, `${file} is missing from SKILL_FILES`).toBeDefined();

      expect(skill?.credits.map(({ url }) => url)).toContain(source);
    },
  );
});

/** Each source in NOTICES.md with each Archetype file its "What we use and changed" names. */
function noticedFiles() {
  const notices = readFileSync(new URL('NOTICES.md', import.meta.url), 'utf8');

  return notices
    .split(/^## /m)
    .slice(1)
    .flatMap((section) => {
      const source = /\*\*Source:\*\* <([^>]+)>/.exec(section)?.[1];
      const uses = /\*\*What we use and changed:\*\*([\s\S]*?)(?:\n\n|$)/.exec(section)?.[1];

      if (source === undefined || uses === undefined) return [];

      return [...uses.matchAll(/`([a-z-]+\.ts)`/g)].flatMap(([, file]) =>
        file === undefined ? [] : [{ file, source }],
      );
    });
}
