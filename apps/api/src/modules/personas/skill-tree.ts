// The Skill tree (ADR-0138): every Skill a user can name, each once, and whether it's available.
// The one place that decides both, from the Archetype files and the user's rows, so other modules
// and the web app ask for its answer instead of deciding again. Pure: the caller reads the rows.
// The Skills the user's stand for (#869) join what it reads.
import { Effect } from 'effect';
import {
  SkillArchived,
  SkillNotFound,
  type PersonaSkill,
  type SkillNode,
  type SubskillNode,
} from '@roundtable/contract';
import type { ArchetypeFiles, FileSkill, FileSubskill } from './archetypes/types.js';

/** One of the user's own Skills, as the `skills` table holds it. */
export interface SkillRow {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly archivedAt: Date | null;
}

/**
 * One of the user's Personas, as far as inheriting goes: the Archetypes it's based on and what it
 * hides, as its tables hold them, unknown ids included.
 */
export interface PersonaInheritance {
  readonly id: string;
  readonly archetypeIds: readonly string[];
  readonly hiddenIds: readonly string[];
}

/** The files' items by id, in lower case, as Postgres compares uuids. */
interface FileIndex {
  readonly archetypes: ReadonlyMap<string, readonly string[]>;
  readonly skills: ReadonlyMap<string, FileSkill>;
  readonly subskills: ReadonlyMap<
    string,
    { readonly subskill: FileSubskill; readonly skill: FileSkill }
  >;
}

const indexes = new WeakMap<ArchetypeFiles, FileIndex>();

/** `files` by id, worked out once for each set of files. */
const indexOf = (files: ArchetypeFiles): FileIndex => {
  const known = indexes.get(files);

  if (known) return known;

  const index: FileIndex = {
    archetypes: new Map(
      files.archetypes.map((archetype) => [
        archetype.id.toLowerCase(),
        archetype.skillIds.map((id) => id.toLowerCase()),
      ]),
    ),
    skills: new Map(files.skills.map((skill) => [skill.id.toLowerCase(), skill])),
    subskills: new Map(
      files.skills.flatMap((skill) =>
        skill.subskills.map(
          (subskill) => [subskill.id.toLowerCase(), { subskill, skill }] as const,
        ),
      ),
    ),
  };

  indexes.set(files, index);

  return index;
};

/** What one Persona inherits, by lower-case id. */
interface Inherits {
  /** The Skills it would inherit if it hid nothing: none retired, from the Archetypes it has. */
  readonly skills: ReadonlySet<string>;
  /** What it hides, kept hides included. */
  readonly hidden: ReadonlySet<string>;
}

/**
 * What `persona` inherits: each Skill not itself retired of each Archetype it's based on, retired
 * Archetypes included (ADR-0138). An id the files don't have gives nothing.
 */
const inheritsOf = (index: FileIndex, persona: PersonaInheritance): Inherits => {
  const skills = new Set<string>();

  for (const archetypeId of persona.archetypeIds) {
    for (const skillId of index.archetypes.get(archetypeId.toLowerCase()) ?? []) {
      const skill = index.skills.get(skillId);

      if (skill !== undefined && skill.retired !== true) skills.add(skillId);
    }
  }

  return { skills, hidden: new Set(persona.hiddenIds.map((id) => id.toLowerCase())) };
};

/** Whether `inherits` has the Skill `skillId`: it inherits it and doesn't hide it. */
const hasSkill = (inherits: Inherits, skillId: string) =>
  inherits.skills.has(skillId) && !inherits.hidden.has(skillId);

/**
 * Whether `inherits` has the subskill `subskill` of the Skill `skillId`: it has that Skill, and
 * the subskill isn't retired or hidden.
 */
const hasSubskill = (inherits: Inherits, skillId: string, subskill: FileSubskill) =>
  hasSkill(inherits, skillId) &&
  subskill.retired !== true &&
  !inherits.hidden.has(subskill.id.toLowerCase());

/**
 * What `Skills.resolve` answers for an id in the user's tree: its node's `id` and `otherId`, the
 * node id of the Skill it's under (null at the top), and whether it's available.
 */
export interface ResolvedSkill {
  readonly id: string;
  readonly otherId: string | null;
  readonly parentId: string | null;
  readonly available: boolean;
}

/** By name ignoring case, then by id, so two names that differ only in case keep one order. */
const byName = (a: { readonly name: string; readonly id: string }, b: typeof a) => {
  const left = a.name.toLowerCase();
  const right = b.name.toLowerCase();

  if (left !== right) return left < right ? -1 : 1;

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/**
 * The user's tree: every Skill in `files` and every top-level Skill of `rows`, the user's own, each
 * a node, by name ignoring case. Under an inherited Skill are its subskills in the file's order,
 * then the user's own by name; under one of the user's, their own by name.
 *
 * An inherited Skill is available while one of `personas` has it: it's based on an Archetype that
 * holds it and doesn't hide it. An inherited subskill is available while one Persona has its Skill
 * that way and doesn't hide the subskill either. Neither is while it's retired. One of the user's
 * own Skills is available while it isn't archived, and their own subskill while it isn't archived
 * and its Skill is available. A row whose parent is neither a top-level Skill of the user's nor a
 * Skill in the files is left out: nothing knows where it goes. So is a saved id the files don't
 * have, of an Archetype or a hide.
 */
export const skillTree = (
  rows: readonly SkillRow[],
  files: ArchetypeFiles,
  personas: readonly PersonaInheritance[],
): SkillNode[] => {
  const index = indexOf(files);
  const inherits = personas.map((persona) => inheritsOf(index, persona));
  const subskillsOf = new Map<string, SkillRow[]>();

  for (const row of rows) {
    if (row.parentId !== null) {
      const key = row.parentId.toLowerCase();

      subskillsOf.set(key, [...(subskillsOf.get(key) ?? []), row]);
    }
  }

  /** The user's own subskills under the Skill `id`, by name, available only while it is. */
  const ownSubskills = (id: string, available: boolean) =>
    (subskillsOf.get(id.toLowerCase()) ?? []).toSorted(byName).map((sub): SubskillNode => ({
      id: sub.id,
      name: sub.name,
      inherited: false,
      available: available && sub.archivedAt === null,
      archivedAt: sub.archivedAt,
      otherId: null,
    }));

  const inherited = files.skills.map((skill): SkillNode => {
    const id = skill.id.toLowerCase();
    const available = inherits.some((each) => hasSkill(each, id));

    return {
      id: skill.id,
      name: skill.name,
      inherited: true,
      available,
      archivedAt: null,
      interviewTypes: [...skill.interviewTypes],
      otherId: null,
      subskills: [
        ...skill.subskills.map((sub): SubskillNode => ({
          id: sub.id,
          name: sub.name,
          inherited: true,
          available: inherits.some((each) => hasSubskill(each, id, sub)),
          archivedAt: null,
          otherId: null,
        })),
        ...ownSubskills(skill.id, available),
      ],
    };
  });

  const own = rows.flatMap((skill): SkillNode[] => {
    if (skill.parentId !== null) return [];

    const available = skill.archivedAt === null;

    return [
      {
        id: skill.id,
        name: skill.name,
        inherited: false,
        available,
        archivedAt: skill.archivedAt,
        interviewTypes: [],
        otherId: null,
        subskills: ownSubskills(skill.id, available),
      },
    ];
  });

  return [...inherited, ...own].toSorted(byName);
};

/** What a Persona answers about its Skills beyond its own `skillIds`. */
export interface SkillsOfPersona {
  readonly hiddenSkillIds: string[];
  readonly allSkills: PersonaSkill[];
}

/**
 * What a Persona answers about its Skills (ADR-0138), from the user's `tree` and the `persona`'s
 * Archetypes and hides, with `skillIds`, the user's own Skills added to it:
 *
 * - `hiddenSkillIds`: what it hides that it would otherwise inherit. A hidden Skill it inherits,
 *   and a hidden subskill, not retired, of a Skill it inherits and doesn't hide. A kept hide (of a
 *   Skill no Archetype of its holds) isn't one.
 * - `allSkills`: the Skills it inherits and doesn't hide, then its own `skillIds`, all in the
 *   tree's order, each with the ids of its available subskills except those this Persona hides.
 */
export const skillsOfPersona = (
  tree: readonly SkillNode[],
  files: ArchetypeFiles,
  persona: PersonaInheritance,
  skillIds: readonly string[],
): SkillsOfPersona => {
  const index = indexOf(files);
  const inherits = inheritsOf(index, persona);
  const added = new Set(skillIds.map((id) => id.toLowerCase()));
  const hiddenSkillIds: string[] = [];
  const allSkills: PersonaSkill[] = [];

  const shown = (node: SkillNode) =>
    node.subskills
      .filter((sub) => sub.available && !inherits.hidden.has(sub.id.toLowerCase()))
      .map((sub) => sub.id);

  for (const node of tree) {
    const id = node.id.toLowerCase();

    if (node.inherited && inherits.skills.has(id)) {
      if (inherits.hidden.has(id)) {
        hiddenSkillIds.push(node.id);
      } else {
        allSkills.push({ id: node.id, inherited: true, subskillIds: shown(node) });

        for (const sub of node.subskills) {
          const file = index.subskills.get(sub.id.toLowerCase());

          if (
            file !== undefined &&
            file.subskill.retired !== true &&
            inherits.hidden.has(sub.id.toLowerCase())
          ) {
            hiddenSkillIds.push(sub.id);
          }
        }
      }
    } else if (!node.inherited && added.has(id)) {
      allSkills.push({ id: node.id, inherited: false, subskillIds: shown(node) });
    }
  }

  return { hiddenSkillIds, allSkills };
};

/**
 * Whether `persona` may hide `skillId`: a Skill it inherits, or a subskill, not retired, of a
 * Skill it inherits and doesn't hide, whether it hides that subskill already or not. Anything
 * else, the user's own Skills and kept hides included, it can't.
 */
export const canHide = (
  files: ArchetypeFiles,
  persona: PersonaInheritance,
  skillId: string,
): boolean => {
  const index = indexOf(files);
  const inherits = inheritsOf(index, persona);
  const id = skillId.toLowerCase();

  if (inherits.skills.has(id)) return true;

  const file = index.subskills.get(id);

  return (
    file !== undefined &&
    file.subskill.retired !== true &&
    hasSkill(inherits, file.skill.id.toLowerCase())
  );
};

/**
 * The user's own subskills that are available in `before` and aren't in `after`, two trees of the
 * same user's, in `before`'s order: what a change to a Persona would cost them (`LosesOwnItems`).
 */
export const lostSubskills = (
  before: readonly SkillNode[],
  after: readonly SkillNode[],
): { readonly id: string; readonly name: string }[] => {
  const availableAfter = new Set(
    after.flatMap((node) => node.subskills.filter((sub) => sub.available).map((sub) => sub.id)),
  );

  return before.flatMap((node) =>
    node.subskills
      .filter((sub) => !sub.inherited && sub.available && !availableAfter.has(sub.id))
      .map((sub) => ({ id: sub.id, name: sub.name })),
  );
};

/**
 * What `tree` holds for each of `ids`: a map from each id given that's in it, by either of its
 * node's ids and ignoring case, to what it resolves to. An id the tree doesn't hold isn't in it.
 */
export const resolveInTree = (
  tree: readonly SkillNode[],
  ids: readonly string[],
): ReadonlyMap<string, ResolvedSkill> => {
  const byId = new Map<string, ResolvedSkill>();

  const add = (node: Omit<ResolvedSkill, 'parentId'>, parentId: string | null) => {
    const resolved = { id: node.id, otherId: node.otherId, parentId, available: node.available };

    byId.set(node.id.toLowerCase(), resolved);

    if (node.otherId !== null) byId.set(node.otherId.toLowerCase(), resolved);
  };

  for (const node of tree) {
    add(node, null);

    for (const sub of node.subskills) add(sub, node.id);
  }

  const found = new Map<string, ResolvedSkill>();

  for (const id of ids) {
    const resolved = byId.get(id.toLowerCase());

    if (resolved) found.set(id, resolved);
  }

  return found;
};

/**
 * The ids to store, of the Skills `sent` for something that names Skills, or the reason it can't:
 * `found` is what `Skills.resolve` answered for them, and `already` the ids the row holds now, read
 * inside the transaction that holds it. For each id sent, in order: one missing from `found` is
 * kept when `already` has that same id, else it's `SkillNotFound`; an unavailable one is kept when
 * `already` names the same node by either of its ids, else it's `SkillArchived`; and of two ids for
 * one node, or one id sent twice, the first sent stays. Ids are compared ignoring case, as Postgres
 * compares uuids.
 */
export const checkNamedSkills = (
  found: ReadonlyMap<string, ResolvedSkill>,
  sent: readonly string[],
  already: readonly string[],
): Effect.Effect<readonly string[], SkillNotFound | SkillArchived> =>
  Effect.gen(function* () {
    const held = new Set(already.map((id) => id.toLowerCase()));
    const nodes = new Set<string>();
    const kept: string[] = [];

    for (const id of sent) {
      const resolved = found.get(id);

      if (resolved === undefined && !held.has(id.toLowerCase())) return yield* new SkillNotFound();

      if (
        resolved !== undefined &&
        !resolved.available &&
        !held.has(resolved.id.toLowerCase()) &&
        !(resolved.otherId !== null && held.has(resolved.otherId.toLowerCase()))
      ) {
        return yield* new SkillArchived();
      }

      const node = (resolved?.id ?? id).toLowerCase();

      if (!nodes.has(node)) {
        nodes.add(node);
        kept.push(id);
      }
    }

    return kept;
  });
