// The Skill tree (ADR-0138): every Skill a user can name, each once, and whether it's available.
// The one place that decides both, from the Archetype files and the user's rows, so other modules
// and the web app ask for its answer instead of deciding again. Pure: the caller reads the rows.
// A Skill of the user's that stands for an inherited one is one node with it (ADR-0138's Matching).
// `SkillTree` is its interface: which node an id means, by either id and ignoring case, and what
// is or stands for what are decided here and nowhere else.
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

/** What an Exercise's availability depends on, whether it's the user's own or the files'. */
export interface ExerciseState {
  readonly skillIds: readonly string[];
  readonly archivedAt?: Date | null;
  readonly retired?: true;
}

/** One of the user's own Exercises, as far as `LosesOwnItems` goes. */
export interface OwnExercise extends ExerciseState {
  readonly id: string;
  readonly title: string;
}

/** What a change to a Persona would cost the user (`LosesOwnItems`). */
export interface LostOwnItems {
  readonly subskills: { readonly id: string; readonly name: string }[];
  readonly exercises: { readonly id: string; readonly title: string }[];
}

/** The node an id means, and the top-level Skill it is or is under. */
export interface FoundSkill {
  /** The top-level Skill: the node itself, or the one its subskill is under. */
  readonly skill: SkillNode;
  /** The subskill, when the id means one; null for a top-level Skill. */
  readonly subskill: SubskillNode | null;
}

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

/** What a Persona answers about its Skills beyond its own `skillIds`. */
export interface SkillsOfPersona {
  readonly hiddenSkillIds: string[];
  readonly allSkills: PersonaSkill[];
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

/** A node's ids, its own and its `otherId`, in lower case. */
const keysOf = (node: SubskillNode): string[] =>
  (node.otherId === null ? [node.id] : [node.id, node.otherId]).map((id) => id.toLowerCase());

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
const nodesOf = (
  rows: readonly SkillRow[],
  index: FileIndex,
  files: ArchetypeFiles,
  inherits: readonly Inherits[],
): SkillNode[] => {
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

/**
 * The user's Skill tree (ADR-0138), worked out once from their own Skills (`rows`), the Archetype
 * `files` and the inheritance of each of their Personas (`personas`), by `SkillTree.of`. It
 * answers every question about the tree itself: `nodes` is what `GET /api/skills/tree` answers,
 * and `find` the node an id means, by either of its node's ids and ignoring case. Pure and
 * synchronous, so tests build one and ask it.
 */
export class SkillTree {
  /** Every node, in the tree's order: what `GET /api/skills/tree` answers. */
  readonly nodes: readonly SkillNode[];

  private readonly rows: readonly SkillRow[];
  private readonly files: ArchetypeFiles;
  private readonly index: FileIndex;
  private readonly personas: ReadonlyMap<string, PersonaInheritance>;
  private readonly byKey: ReadonlyMap<string, FoundSkill>;
  private readonly available: ReadonlySet<string>;

  private constructor(
    rows: readonly SkillRow[],
    files: ArchetypeFiles,
    personas: readonly PersonaInheritance[],
  ) {
    this.rows = rows;
    this.files = files;
    this.index = indexOf(files);
    this.personas = new Map(personas.map((persona) => [persona.id.toLowerCase(), persona]));

    this.nodes = nodesOf(
      rows,
      this.index,
      files,
      [...this.personas.values()].map((persona) => inheritsOf(this.index, persona)),
    );

    const byKey = new Map<string, FoundSkill>();
    const available = new Set<string>();

    const add = (found: FoundSkill) => {
      const node = found.subskill ?? found.skill;

      for (const key of keysOf(node)) {
        byKey.set(key, found);

        if (node.available) available.add(key);
      }
    };

    for (const skill of this.nodes) {
      add({ skill, subskill: null });

      for (const subskill of skill.subskills) add({ skill, subskill });
    }

    this.byKey = byKey;
    this.available = available;
  }

  /** The tree of the user's own Skills `rows`, the Archetype `files` and their `personas`. */
  static of(
    rows: readonly SkillRow[],
    files: ArchetypeFiles,
    personas: readonly PersonaInheritance[],
  ): SkillTree {
    return new SkillTree(rows, files, personas);
  }

  /**
   * The node `id` means, by either of its node's ids and ignoring case, with the top-level Skill
   * it is or is under; undefined when the tree doesn't hold it.
   */
  find(id: string): FoundSkill | undefined {
    return this.byKey.get(id.toLowerCase());
  }

  /**
   * What the tree holds for each of `ids`: a map from each id given that's in it, by either of its
   * node's ids and ignoring case, to what it resolves to. An id the tree doesn't hold isn't in it.
   */
  resolve(ids: readonly string[]): ReadonlyMap<string, ResolvedSkill> {
    const found = new Map<string, ResolvedSkill>();

    for (const id of ids) {
      const each = this.find(id);

      if (each !== undefined) {
        const node = each.subskill ?? each.skill;

        found.set(id, {
          id: node.id,
          otherId: node.otherId,
          parentId: each.subskill === null ? null : each.skill.id,
          available: node.available,
        });
      }
    }

    return found;
  }

  /** The ids, by either of its node's and in lower case, of every available node. */
  get availableIds(): ReadonlySet<string> {
    return this.available;
  }

  /** Whether `id` means an available node, by either of its ids and ignoring case. */
  isAvailable(id: string): boolean {
    return this.available.has(id.toLowerCase());
  }

  /**
   * Whether an Exercise is available: it's neither archived nor retired, and one Skill or subskill
   * it names is available, by either id of its node. The one rule, for the list and
   * `LosesOwnItems` alike.
   */
  isExerciseAvailable(exercise: ExerciseState): boolean {
    return (
      (exercise.archivedAt ?? null) === null &&
      exercise.retired !== true &&
      exercise.skillIds.some((id) => this.isAvailable(id))
    );
  }

  /** The Skill in the files that `node`, a top-level node of this tree, is or stands for, if any. */
  inheritedSkillOf(node: SkillNode): FileSkill | undefined {
    if (node.inherited) return this.index.skills.get(node.id.toLowerCase());

    return node.otherId === null ? undefined : this.index.skills.get(node.otherId.toLowerCase());
  }

  /** The user's own Skill `id`, ignoring case, if it's one of their rows. */
  ownRow(id: string): SkillRow | undefined {
    const key = id.toLowerCase();

    return this.rows.find((row) => row.id.toLowerCase() === key);
  }

  /** The user's own subskills stored under either id of `skill`, a top-level node of this tree. */
  ownSubskillsOf(skill: SkillNode): readonly SkillRow[] {
    const keys = new Set(keysOf(skill));

    return this.rows.filter((row) => row.parentId !== null && keys.has(row.parentId.toLowerCase()));
  }

  /**
   * The Persona `personaId`'s Archetypes and hides, as the tree was worked out from them: none of
   * either for one it doesn't know.
   */
  inheritanceOf(personaId: string): PersonaInheritance {
    return (
      this.personas.get(personaId.toLowerCase()) ?? {
        id: personaId,
        archetypeIds: [],
        hiddenIds: [],
      }
    );
  }

  /**
   * What the Persona `personaId` answers about its Skills (ADR-0138), from its Archetypes and
   * hides, with `skillIds`, the user's own Skills added to it:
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
  ofPersona(personaId: string, skillIds: readonly string[]): SkillsOfPersona {
    const index = this.index;
    const inherits = inheritsOf(index, this.inheritanceOf(personaId));
    const added = new Set(skillIds.map((id) => id.toLowerCase()));
    const hiddenSkillIds: string[] = [];
    const allSkills: PersonaSkill[] = [];

    /** The inherited subskill `sub` is, or stands for, when this Persona hides it. */
    const hiddenFileSubskill = (sub: SubskillNode) => {
      const file =
        index.subskills.get(sub.id.toLowerCase())?.subskill ??
        (sub.otherId === null
          ? undefined
          : index.subskills.get(sub.otherId.toLowerCase())?.subskill);

      return file !== undefined &&
        file.retired !== true &&
        inherits.hidden.has(file.id.toLowerCase())
        ? file
        : undefined;
    };

    const shown = (node: SkillNode, inherited: boolean) =>
      node.subskills
        .filter((sub) => sub.available && !(inherited && hiddenFileSubskill(sub) !== undefined))
        .map((sub) => sub.id);

    for (const node of this.nodes) {
      const inheritedId = this.inheritedSkillOf(node)?.id;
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
  }

  /**
   * Whether the Persona `personaId` may hide `id`: a Skill it inherits, or a subskill, not retired,
   * of a Skill it inherits and doesn't hide, whether it hides that subskill already or not.
   * Anything else, the user's own Skills and kept hides included, it can't.
   */
  canHide(personaId: string, id: string): boolean {
    const inherits = inheritsOf(this.index, this.inheritanceOf(personaId));
    const key = id.toLowerCase();

    if (inherits.skills.has(key)) return true;

    const file = this.index.subskills.get(key);

    return (
      file !== undefined &&
      file.subskill.retired !== true &&
      hasSkill(inherits, file.skill.id.toLowerCase())
    );
  }

  /**
   * Whether the user's Skill `skillId` may newly stand for `target` (ADR-0138's Matching), or the
   * reason it can't, in this order:
   *
   * - `SkillNotFound` unless `skillId` is one of the user's own, and `target` is in the files and,
   *   for a top-level Skill, is a top-level Skill there, or, for a subskill, a subskill of the
   *   inherited Skill of the node it's under. An id of the user's own, or another user's, is never
   *   in the files.
   * - `SkillArchived` unless `target` is available.
   * - `SkillAlreadyMatched` when another of the user's Skills stands for it already.
   * - `SkillNameTaken`, not archived, when it would put two of the user's own subskills with one name
   *   under one node: the top-level Skill's own and those under `target`.
   */
  checkMatch(
    skillId: string,
    target: string,
  ): Effect.Effect<void, SkillNotFound | SkillArchived | SkillAlreadyMatched | SkillNameTaken> {
    const refused = this.matchRefused(skillId, target);

    return refused === undefined ? Effect.void : Effect.fail(refused);
  }

  /** Why `checkMatch` refuses, or undefined when it doesn't. */
  private matchRefused(
    skillId: string,
    target: string,
  ): SkillNotFound | SkillArchived | SkillAlreadyMatched | SkillNameTaken | undefined {
    const skill = this.ownRow(skillId);
    const key = target.toLowerCase();

    if (skill === undefined) return new SkillNotFound();

    if (skill.parentId === null) {
      if (!this.index.skills.has(key)) return new SkillNotFound();
    } else {
      const parent = this.find(skill.parentId);

      const inherited =
        parent === undefined || parent.subskill !== null
          ? undefined
          : this.inheritedSkillOf(parent.skill);

      const file = this.index.subskills.get(key);

      if (file === undefined || inherited === undefined || file.skill !== inherited) {
        return new SkillNotFound();
      }
    }

    // While it's available, its node shows as it, whoever stands for it.
    const resolved = this.find(target);
    const node = resolved === undefined ? undefined : (resolved.subskill ?? resolved.skill);

    if (node === undefined || node.id.toLowerCase() !== key || !node.available) {
      return new SkillArchived();
    }

    const self = skill.id.toLowerCase();

    if (
      this.rows.some((row) => row.id.toLowerCase() !== self && row.standsFor?.toLowerCase() === key)
    ) {
      return new SkillAlreadyMatched();
    }

    if (skill.parentId === null) {
      const namesUnder = (id: string) =>
        new Set(
          this.rows.flatMap((row) =>
            row.parentId?.toLowerCase() === id ? [row.name.toLowerCase()] : [],
          ),
        );

      const theirs = namesUnder(key);

      if ([...namesUnder(self)].some((name) => theirs.has(name))) {
        return new SkillNameTaken({ archived: false });
      }
    }

    return undefined;
  }

  /**
   * The tree after the Persona `personaId`'s Archetypes and hides become `next`, the user's own
   * Skills and the other Personas as they are.
   */
  withInheritance(personaId: string, next: PersonaInheritance): SkillTree {
    const key = personaId.toLowerCase();

    const others = [...this.personas.values()].filter(
      (persona) => persona.id.toLowerCase() !== key,
    );

    return new SkillTree(this.rows, this.files, [...others, next]);
  }

  /**
   * What going from this tree to `after`, a tree of the same user's Skills, would cost them
   * (`LosesOwnItems`):
   *
   * - `subskills`: their own subskills that aren't archived and whose node, found by either id, is
   *   available here and isn't in `after`, in this tree's order. One that goes on as a node of its
   *   own, available, isn't lost. Each is named as the user named it.
   * - `exercises`: of `ownExercises`, theirs in the order added, those available here
   *   (`isExerciseAvailable`) and not in `after`. One archived, or unavailable already, isn't lost.
   */
  lostOwnItems(after: SkillTree, ownExercises: readonly OwnExercise[]): LostOwnItems {
    const own = new Map(
      this.rows.flatMap((row) =>
        row.parentId !== null && row.archivedAt === null
          ? [[row.id.toLowerCase(), row] as const]
          : [],
      ),
    );

    const subskills = this.nodes.flatMap((node) =>
      node.subskills.flatMap((sub) => {
        const row = own.get((sub.inherited ? (sub.otherId ?? '') : sub.id).toLowerCase());

        return row !== undefined && sub.available && !after.isSubskillAvailable(row.id)
          ? [{ id: row.id, name: row.name }]
          : [];
      }),
    );

    const exercises = ownExercises.flatMap((exercise) =>
      this.isExerciseAvailable(exercise) && !after.isExerciseAvailable(exercise)
        ? [{ id: exercise.id, title: exercise.title }]
        : [],
    );

    return { subskills, exercises };
  }

  /** Whether `id` means an available subskill, by either of its ids and ignoring case. */
  private isSubskillAvailable(id: string): boolean {
    const found = this.find(id);

    return found?.subskill?.available === true;
  }
}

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
