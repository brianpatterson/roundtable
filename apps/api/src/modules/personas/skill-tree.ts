// The Skill tree (ADR-0138): every Skill a user can name, each once, and whether it's available.
// The one place that decides both, from the Archetype files and the user's rows, so other modules
// and the web app ask for its answer instead of deciding again. Pure: the caller reads the rows.
// A Skill of the user's that stands for an inherited one is one node with it (ADR-0138's Matching).
import { Effect } from 'effect';
import {
  SkillAlreadyMatched,
  SkillArchived,
  SkillNameTaken,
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
  /** The inherited Skill or subskill it stands for, null for none. */
  readonly standsFor: string | null;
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

/** By id, so the first of two rows that claim one thing is always the same one. */
const byId = (a: SkillRow, b: SkillRow) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Of `rows`, the one that stands for each of the ids `accepts` takes, by that id in lower case:
 * the first by id when two do. A row whose `standsFor` it doesn't take stands for nothing here.
 */
const matchesOf = (rows: readonly SkillRow[], accepts: (key: string) => boolean) => {
  const matches = new Map<string, SkillRow>();

  for (const row of rows.toSorted(byId)) {
    const key = row.standsFor?.toLowerCase();

    if (key !== undefined && accepts(key) && !matches.has(key)) matches.set(key, row);
  }

  return matches;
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
 *
 * A top-level Skill of the user's that stands for an inherited one is one node with it, whose
 * subskills are those under either id. While the inherited one is available, the node is that one,
 * available whether the user's is archived or not, with the user's id as its `otherId`. While it
 * isn't, the node is the user's, with the inherited one's Interview types and its id as the
 * `otherId`, and the inherited subskills under it are unavailable. A subskill of the user's that
 * stands for an inherited subskill of the same node is one with it in the same way, but listed
 * where the one it shows as goes. A `standsFor` that isn't such an item is ignored.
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

  const topLevel = rows.filter((row) => row.parentId === null);
  const matches = matchesOf(topLevel, (key) => index.skills.has(key));
  const matched = new Set([...matches.values()]);

  /**
   * The subskills of the node of the inherited Skill `skill` (if any) and the user's own Skill
   * `ownId` (if any), which is `available` or not: the file's, then the user's own under either id.
   */
  const subskillsOfNode = (
    skill: FileSkill | undefined,
    ownId: string | null,
    available: boolean,
  ): SubskillNode[] => {
    const skillId = skill?.id.toLowerCase();

    const mine = [
      ...(skillId === undefined ? [] : (subskillsOf.get(skillId) ?? [])),
      ...(ownId === null ? [] : (subskillsOf.get(ownId.toLowerCase()) ?? [])),
    ];

    const subMatches = matchesOf(mine, (key) => {
      const file = index.subskills.get(key);

      return file !== undefined && file.skill === skill;
    });

    const merged = new Set<SkillRow>();
    const inheritedSubskills: SubskillNode[] = [];

    for (const sub of skill?.subskills ?? []) {
      const match = subMatches.get(sub.id.toLowerCase());

      const subAvailable =
        skillId !== undefined && inherits.some((each) => hasSubskill(each, skillId, sub));

      // A match of an unavailable one shows as the user's own, below.
      if (match === undefined || subAvailable) {
        if (match !== undefined) merged.add(match);

        inheritedSubskills.push({
          id: sub.id,
          name: sub.name,
          inherited: true,
          available: subAvailable,
          archivedAt: null,
          otherId: match?.id ?? null,
        });
      }
    }

    const otherIdOf = (row: SkillRow) => {
      const key = row.standsFor?.toLowerCase();

      return key !== undefined && subMatches.get(key) === row
        ? (index.subskills.get(key)?.subskill.id ?? null)
        : null;
    };

    const ownSubskills = mine
      .filter((sub) => !merged.has(sub))
      .toSorted(byName)
      .map((sub): SubskillNode => ({
        id: sub.id,
        name: sub.name,
        inherited: false,
        available: available && sub.archivedAt === null,
        archivedAt: sub.archivedAt,
        otherId: otherIdOf(sub),
      }));

    return [...inheritedSubskills, ...ownSubskills];
  };

  const inherited = files.skills.map((skill): SkillNode => {
    const id = skill.id.toLowerCase();
    const available = inherits.some((each) => hasSkill(each, id));
    const match = matches.get(id);

    if (match !== undefined && !available) {
      const ownAvailable = match.archivedAt === null;

      return {
        id: match.id,
        name: match.name,
        inherited: false,
        available: ownAvailable,
        archivedAt: match.archivedAt,
        interviewTypes: [...skill.interviewTypes],
        otherId: skill.id,
        subskills: subskillsOfNode(skill, match.id, ownAvailable),
      };
    }

    return {
      id: skill.id,
      name: skill.name,
      inherited: true,
      available,
      archivedAt: null,
      interviewTypes: [...skill.interviewTypes],
      otherId: match?.id ?? null,
      subskills: subskillsOfNode(skill, match?.id ?? null, available),
    };
  });

  const own = topLevel.flatMap((skill): SkillNode[] => {
    if (matched.has(skill)) return [];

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
        subskills: subskillsOfNode(undefined, skill.id, available),
      },
    ];
  });

  return [...inherited, ...own].toSorted(byName);
};

/** The id in the files of `node`, a top-level node of a tree worked out from `files`, if any. */
const inheritedIdOf = (index: FileIndex, node: SubskillNode): string | undefined => {
  if (node.inherited) return node.id;

  return node.otherId !== null && index.skills.has(node.otherId.toLowerCase())
    ? node.otherId
    : undefined;
};

/** The file's item of `sub`, a subskill of a tree worked out from `files`, if any. */
const fileSubskillOf = (index: FileIndex, sub: SubskillNode): FileSubskill | undefined =>
  index.subskills.get(sub.id.toLowerCase())?.subskill ??
  (sub.otherId === null ? undefined : index.subskills.get(sub.otherId.toLowerCase())?.subskill);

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
 *   tree's order, each once by its node's id, with the ids of its available subskills except those
 *   this Persona hides.
 *
 * A node of a matched Skill is inherited by the Persona when it inherits the inherited one, and
 * then a hide of it hides it, even when the user's own was added too. A hidden inherited subskill
 * hides the user's own that stands for it there too. Hides apply only to what it inherits.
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

  /** The inherited subskill `sub` is, or stands for, when this Persona hides it. */
  const hiddenFileSubskill = (sub: SubskillNode) => {
    const file = fileSubskillOf(index, sub);

    return file !== undefined && file.retired !== true && inherits.hidden.has(file.id.toLowerCase())
      ? file
      : undefined;
  };

  const shown = (node: SkillNode, inherited: boolean) =>
    node.subskills
      .filter((sub) => sub.available && !(inherited && hiddenFileSubskill(sub) !== undefined))
      .map((sub) => sub.id);

  for (const node of tree) {
    const inheritedId = inheritedIdOf(index, node);
    const ownId = node.inherited ? node.otherId : node.id;

    if (inheritedId !== undefined && inherits.skills.has(inheritedId.toLowerCase())) {
      if (inherits.hidden.has(inheritedId.toLowerCase())) {
        hiddenSkillIds.push(inheritedId);
      } else {
        allSkills.push({ id: node.id, inherited: true, subskillIds: shown(node, true) });

        for (const sub of node.subskills) {
          const file = hiddenFileSubskill(sub);

          if (file !== undefined) hiddenSkillIds.push(file.id);
        }
      }
    } else if (ownId !== null && added.has(ownId.toLowerCase())) {
      allSkills.push({ id: node.id, inherited: false, subskillIds: shown(node, false) });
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
 * The user's own subskills, of `rows`, that aren't archived and whose node, found by either id, is
 * available in `before` and isn't in `after`, two trees of those rows, in `before`'s order: what a
 * change to a Persona would cost them (`LosesOwnItems`). One that goes on as a node of its own,
 * available, isn't lost. Each is named as the user named it.
 */
export const lostSubskills = (
  rows: readonly SkillRow[],
  before: readonly SkillNode[],
  after: readonly SkillNode[],
): { readonly id: string; readonly name: string }[] => {
  const own = new Map(
    rows.flatMap((row) =>
      row.parentId !== null && row.archivedAt === null
        ? [[row.id.toLowerCase(), row] as const]
        : [],
    ),
  );

  const availableAfter = new Set(
    after.flatMap((node) =>
      node.subskills.flatMap((sub) => {
        if (!sub.available) return [];

        return (sub.otherId === null ? [sub.id] : [sub.id, sub.otherId]).map((id) =>
          id.toLowerCase(),
        );
      }),
    ),
  );

  return before.flatMap((node) =>
    node.subskills.flatMap((sub) => {
      const row = own.get((sub.inherited ? (sub.otherId ?? '') : sub.id).toLowerCase());

      return row !== undefined && sub.available && !availableAfter.has(row.id.toLowerCase())
        ? [{ id: row.id, name: row.name }]
        : [];
    }),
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
 * Whether the user's Skill `skill`, one of `rows`, may newly stand for `target` (ADR-0138's
 * Matching), from `tree`, the user's tree of `rows` and `files`, or the reason it can't, in this
 * order:
 *
 * - `SkillNotFound` unless `target` is in the files and, for a top-level Skill, is a top-level
 *   Skill there, or, for a subskill, a subskill of the inherited Skill of the node it's under. An
 *   id of the user's own, or another user's, is never in the files.
 * - `SkillArchived` unless `target` is available.
 * - `SkillAlreadyMatched` when another of `rows` stands for it already.
 * - `SkillNameTaken`, not archived, when it would put two of the user's own subskills with one name
 *   under one node: the top-level Skill's own and those under `target`.
 */
export const checkMatch = (
  files: ArchetypeFiles,
  tree: readonly SkillNode[],
  rows: readonly SkillRow[],
  skill: SkillRow,
  target: string,
): Effect.Effect<void, SkillNotFound | SkillArchived | SkillAlreadyMatched | SkillNameTaken> =>
  Effect.gen(function* () {
    const index = indexOf(files);
    const key = target.toLowerCase();

    if (skill.parentId === null) {
      if (!index.skills.has(key)) return yield* new SkillNotFound();
    } else {
      const parent = resolveInTree(tree, [skill.parentId]).get(skill.parentId);
      const node = tree.find((each) => each.id === parent?.id);
      const inheritedId = node === undefined ? undefined : inheritedIdOf(index, node);
      const file = index.subskills.get(key);

      if (
        file === undefined ||
        inheritedId === undefined ||
        file.skill.id.toLowerCase() !== inheritedId.toLowerCase()
      ) {
        return yield* new SkillNotFound();
      }
    }

    // While it's available, its node shows as it, whoever stands for it.
    const resolved = resolveInTree(tree, [target]).get(target);

    if (resolved === undefined || resolved.id.toLowerCase() !== key || !resolved.available) {
      return yield* new SkillArchived();
    }

    const self = skill.id.toLowerCase();

    if (rows.some((row) => row.id.toLowerCase() !== self && row.standsFor?.toLowerCase() === key)) {
      return yield* new SkillAlreadyMatched();
    }

    if (skill.parentId === null) {
      const namesUnder = (id: string) =>
        new Set(
          rows.flatMap((row) =>
            row.parentId?.toLowerCase() === id ? [row.name.toLowerCase()] : [],
          ),
        );

      const theirs = namesUnder(key);

      if ([...namesUnder(self)].some((name) => theirs.has(name))) {
        return yield* new SkillNameTaken({ archived: false });
      }
    }
  });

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
