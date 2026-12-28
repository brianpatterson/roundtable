// The Skill tree (ADR-0138): every Skill a user can name, each once, and whether it's available.
// The one place that decides both, from the user's rows, so other modules and the web app ask for
// its answer instead of deciding again. Pure: the caller reads the rows. Inherited Skills (#868)
// and the Skills the user's stand for (#869) join what it reads.
import { Effect } from 'effect';
import { SkillArchived, SkillNotFound, type SkillNode } from '@roundtable/contract';

/** One of the user's own Skills, as the `skills` table holds it. */
export interface SkillRow {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly archivedAt: Date | null;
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

/** By name ignoring case, then by id, so two names that differ only in case keep one order. */
const byName = (a: { readonly name: string; readonly id: string }, b: typeof a) => {
  const left = a.name.toLowerCase();
  const right = b.name.toLowerCase();

  if (left !== right) return left < right ? -1 : 1;

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/**
 * The tree of `rows`, the user's own Skills: each top-level one a node, by name ignoring case, with
 * its subskills under it, by name too. A Skill is available while it isn't archived; a subskill
 * while neither it nor its Skill is. A row whose parent isn't a top-level Skill of the user's is
 * left out: nothing knows where it goes.
 */
export const skillTree = (rows: readonly SkillRow[]): SkillNode[] => {
  const subskillsOf = new Map<string, SkillRow[]>();

  for (const row of rows) {
    if (row.parentId !== null) {
      const key = row.parentId.toLowerCase();

      subskillsOf.set(key, [...(subskillsOf.get(key) ?? []), row]);
    }
  }

  return rows
    .filter((row) => row.parentId === null)
    .toSorted(byName)
    .map((skill): SkillNode => {
      const available = skill.archivedAt === null;

      return {
        id: skill.id,
        name: skill.name,
        inherited: false,
        available,
        archivedAt: skill.archivedAt,
        interviewTypes: [],
        otherId: null,
        subskills: (subskillsOf.get(skill.id.toLowerCase()) ?? []).toSorted(byName).map((sub) => ({
          id: sub.id,
          name: sub.name,
          inherited: false,
          available: available && sub.archivedAt === null,
          archivedAt: sub.archivedAt,
          otherId: null,
        })),
      };
    });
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
