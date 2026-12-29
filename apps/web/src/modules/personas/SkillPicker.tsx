import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkillNode, SubskillNode } from '@roundtable/contract';
import { Alert, Button, Checkbox } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useSkillTree } from './queries';
import styles from './SkillPicker.module.css';
import { findSkill, useSkillLabel, type FoundSkill } from './skillTree';

export interface SkillPickerProps {
  /** The group's visible heading and accessible name. */
  readonly label: string;
  /** Each group's Skills, in order. A null label lists them with no heading. */
  readonly groups: readonly { label: string | null; skills: readonly SkillNode[] }[];
  /** The ids picked, as saved: either of a node's ids. */
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
  /** At this many, whatever isn't picked is disabled, except what a tick would swap. */
  readonly max: number;
  /** What it says at the limit. */
  readonly fullNote: string;
  readonly disabled?: boolean;
  /** Why the pick can't be sent, described on the group. */
  readonly error?: string;
}

/** The node `found` names: the subskill, or the whole Skill. */
const nodeOf = (found: FoundSkill): SubskillNode => found.subskill ?? found.skill;

/** What one ticked box counts as: a node of the tree by its id, or an id the tree doesn't have. */
const keyOf = (tree: readonly SkillNode[], id: string) => {
  const found = findSkill(tree, id);

  return found ? nodeOf(found).id : id.toLowerCase();
};

/** `value` with one id per node, the first of each: two ids for one node are one ticked box. */
const firstPerNode = (tree: readonly SkillNode[], value: readonly string[]) => {
  const seen = new Set<string>();

  return value.filter((id) => {
    const key = keyOf(tree, id);

    if (seen.has(key)) return false;

    seen.add(key);

    return true;
  });
};

/** How many `value` counts against the limit: its nodes, plus the ids the tree doesn't have. */
export const countPicked = (tree: readonly SkillNode[], value: readonly string[]) =>
  new Set(value.map((id) => keyOf(tree, id))).size;

/**
 * Skills and subskills to tick, up to `max` (ADR-0138's tree, read here): each available Skill in
 * `groups`, with its available subskills behind a "Subskills" toggle. A whole Skill and its
 * subskills replace each other when ticked, so at the limit a tick that would swap one for the
 * other stays enabled. Whatever `value` named when it first showed that isn't available is listed
 * last, marked, and stays listed when unticked; an id the tree doesn't have is kept and counted,
 * never shown.
 */
export function SkillPicker({
  label,
  groups,
  value,
  onChange,
  max,
  fullNote,
  disabled = false,
  error,
}: SkillPickerProps) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const skillLabel = useSkillLabel();
  const tree = useSkillTree();
  const labelId = useId();
  const noteId = useId();
  const errorId = useId();
  // What it named when it first showed: which toggles start open, and what's no longer available.
  const [initial] = useState(value);
  // The toggles the user opened or closed, by their Skill's id; the rest are as they started.
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const full = tree.data !== undefined && countPicked(tree.data, value) >= max;

  const body = () => {
    if (tree.isPending) return <p>{t('skillPicker.loading')}</p>;

    if (tree.isError) return <Alert tone="error">{errorText(tree.error)}</Alert>;

    const nodes = tree.data;
    const picked = new Set(value.map((id) => keyOf(nodes, id)));

    /** Whether `value` names any of `skill`'s subskills, unavailable ones included. */
    const anySubskillPicked = (skill: SkillNode) =>
      skill.subskills.some((subskill) => picked.has(subskill.id));

    const tick = (found: FoundSkill, id: string) => {
      // A whole Skill clears its subskills, and a subskill its whole Skill.
      const kept = value.filter((each) => {
        const other = findSkill(nodes, each);

        if (!other || other.skill.id !== found.skill.id) return true;

        return found.subskill === null ? false : other.subskill !== null;
      });

      onChange(firstPerNode(nodes, [...kept, id]));
    };

    const untick = (node: SubskillNode) =>
      onChange(
        firstPerNode(
          nodes,
          value.filter((id) => keyOf(nodes, id) !== node.id),
        ),
      );

    /** The box for `found`, named `name`, which a tick adds as `id`. */
    const box = (found: FoundSkill, name: string, id: string) => {
      const node = nodeOf(found);
      const checked = picked.has(node.id);

      const swaps =
        found.subskill === null ? anySubskillPicked(found.skill) : picked.has(found.skill.id);

      return (
        <Checkbox
          key={node.id}
          label={name}
          checked={checked}
          disabled={disabled || (full && !checked && !swaps)}
          onCheckedChange={(next) => (next ? tick(found, id) : untick(node))}
        />
      );
    };

    const skillRow = (skill: SkillNode) => {
      const subskills = skill.subskills.filter((subskill) => subskill.available);

      const startsOpen = subskills.some((subskill) =>
        initial.some((id) => keyOf(nodes, id) === subskill.id),
      );

      const open = toggled.get(skill.id) ?? startsOpen;
      const groupId = `${labelId}-${skill.id}`;

      return (
        <div key={skill.id} className={styles.skill}>
          {box({ skill, subskill: null }, skill.name, skill.id)}
          {subskills.length > 0 && (
            <>
              <Button
                variant="text"
                aria-expanded={open}
                aria-controls={open ? groupId : undefined}
                aria-label={t('skillPicker.subskillsOf', { name: skill.name })}
                onClick={() => setToggled((all) => new Map([...all, [skill.id, !open]]))}
              >
                {t('skillPicker.subskills')}
              </Button>
              {open && (
                <div id={groupId} role="group" aria-label={skill.name} className={styles.subskills}>
                  {subskills.map((subskill) =>
                    box({ skill, subskill }, subskill.name, subskill.id),
                  )}
                </div>
              )}
            </>
          )}
        </div>
      );
    };

    // What it named when it first showed that isn't available, once per node, in that order.
    const unavailable = firstPerNode(nodes, initial).flatMap((id) => {
      const found = findSkill(nodes, id);

      return found && !nodeOf(found).available ? [{ found, id }] : [];
    });

    return (
      <>
        {groups.map((group, i) => {
          const skills = group.skills.filter((skill) => skill.available);

          if (skills.length === 0) return null;

          if (group.label === null) {
            // Keyed by position: two groups may share a label.
            return (
              <div key={i} className={styles.skills}>
                {skills.map(skillRow)}
              </div>
            );
          }

          return (
            <div key={i} role="group" aria-labelledby={`${labelId}-${i}`} className={styles.skills}>
              <p id={`${labelId}-${i}`} className={styles.groupLabel}>
                {group.label}
              </p>
              {skills.map(skillRow)}
            </div>
          );
        })}
        {unavailable.length > 0 && (
          <div role="group" aria-labelledby={`${labelId}-unavailable`} className={styles.skills}>
            <p id={`${labelId}-unavailable`} className={styles.groupLabel}>
              {t('skillPicker.unavailable')}
            </p>
            {unavailable.map(({ found, id }) => box(found, skillLabel(found), id))}
          </div>
        )}
        {full && (
          <p id={noteId} className={styles.note}>
            {fullNote}
          </p>
        )}
      </>
    );
  };

  // The note at the limit and the error describe the whole group.
  const described = [...(full ? [noteId] : []), ...(error ? [errorId] : [])];

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      aria-describedby={described.length === 0 ? undefined : described.join(' ')}
      className={styles.picker}
    >
      <p id={labelId} className={styles.label}>
        {label}
      </p>
      {body()}
      {error && (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
