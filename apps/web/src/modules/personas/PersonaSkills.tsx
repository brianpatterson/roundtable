import { useMutation } from '@tanstack/react-query';
import { useId, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_PERSONA_SKILLS,
  type Persona,
  type Skill,
  type SkillNode,
  type SubskillNode,
} from '@roundtable/contract';
import {
  Alert,
  Button,
  ButtonLink,
  Checkbox,
  Disclosure,
  Link,
  useSnackbar,
} from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { lostItems } from './errors';
import type { LosesOwnItemsSubject } from './LosesOwnItemsDialog';
import { holds } from './PersonaArchetypes';
import styles from './Personas.module.css';
import { useArchetypes, useRefreshSkills, useSkills, useSkillTree } from './queries';
import skillStyles from './Skills.module.css';
import { findSkill, type FoundSkill } from './skillTree';

export interface PersonaSkillsProps {
  readonly persona: Persona;
  /** Opens the dialog that asks to confirm a hide the API answered `LosesOwnItems`. */
  readonly confirmLoss: (subject: LosesOwnItemsSubject) => void;
  /** Before Hide or Show, and once it's answered: keeps focus on a control that's still there. */
  readonly focus: { readonly watch: (row: Element | null) => void; readonly settle: () => void };
}

/** A Skill the Persona inherits: its node in the tree, and the ids of the subskills it has. */
interface Inherited {
  readonly node: SkillNode;
  readonly subskillIds: readonly string[];
}

/** Both ids of a node, for comparing with ids saved elsewhere (an Archetype's, a `standsFor`). */
const idsOf = (node: SubskillNode) => (node.otherId === null ? [node.id] : [node.id, node.otherId]);

/**
 * The Persona's Skills (ADR-0138): the ones it inherits, each a link to its page with its
 * subskills under it and Hide on the inherited ones; what it hides, in a closed section with Show;
 * then the user's own top-level Skills as checkboxes, ticked when the Persona has them. Hide and
 * Show act at once, and focus stays on a control that's still there.
 */
export function PersonaSkills({ persona, confirmLoss, focus }: PersonaSkillsProps) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const refresh = useRefreshSkills();
  const skills = useSkills();
  const tree = useSkillTree();
  const archetypes = useArchetypes();
  const headingId = useId();
  const inheritedId = useId();
  const [showHidden, setShowHidden] = useState(false);

  const inherited: Inherited[] = persona.allSkills
    .filter((each) => each.inherited)
    .flatMap((each) => {
      const found = tree.data && findSkill(tree.data, each.id);

      return found?.subskill === null ? [{ node: found.skill, subskillIds: each.subskillIds }] : [];
    });

  // The Skills the Archetypes it's based on hold: a hidden Skill shows only when one of them does,
  // since a hide that's kept after the Persona stopped using its Archetype does nothing (ADR-0138).
  // Until the Archetypes load, what it hides and which of my own Skills to list aren't shown.
  const held = (archetypes.data ?? [])
    .filter((archetype) => holds(persona.archetypeIds, archetype.id))
    .flatMap((archetype) => archetype.skillIds);

  // What it hides: Skills it would inherit, and subskills of the Skills it does inherit and shows.
  const hidden = persona.hiddenSkillIds.flatMap((id) => {
    const found = tree.data && findSkill(tree.data, id);

    if (!found) return [];

    const shows =
      found.subskill === null
        ? idsOf(found.skill).some((each) => holds(held, each))
        : inherited.some(({ node }) => node.id === found.skill.id);

    return shows ? [{ id, found }] : [];
  });

  const hide = useMutation({
    mutationFn: (id: string) => api.hidePersonaSkill(persona.id, id),
  });

  const show = useMutation({
    mutationFn: (id: string) => api.showPersonaSkill(persona.id, id),
  });

  const answered = async () => {
    await refresh();
    focus.settle();
  };

  const onHide = (id: string, event: MouseEvent<HTMLElement>) => {
    if (hide.isPending || show.isPending) return;

    focus.watch(event.currentTarget.closest('li'));
    hide.mutate(id, {
      onSuccess: answered,
      onError: (error) => {
        const lost = lostItems(error);

        if (!lost) {
          showSnackbar(errorText(error));

          return;
        }

        confirmLoss({
          lost,
          confirm: async () => {
            await api.hidePersonaSkill(persona.id, id, { confirmed: true });
            await answered();
          },
          cancel: () => undefined,
        });
      },
    });
  };

  const onShow = (id: string, event: MouseEvent<HTMLElement>) => {
    if (hide.isPending || show.isPending) return;

    focus.watch(event.currentTarget.closest('li'));
    show.mutate(id, {
      onSuccess: answered,
      onError: (error) => showSnackbar(errorText(error)),
    });
  };

  const hidesName = ({ skill, subskill }: FoundSkill) =>
    subskill === null
      ? skill.name
      : t('personaPage.hiddenSubskill', { skill: skill.name, subskill: subskill.name });

  // Every id of a Skill it inherits, hidden or not: one of the user's own that stands for one of
  // them isn't listed among their own.
  const inheritedIds = [
    ...inherited.flatMap(({ node }) => idsOf(node)),
    ...hidden.flatMap(({ found }) => (found.subskill === null ? idsOf(found.skill) : [])),
  ];

  return (
    <section className={styles.skills} aria-labelledby={headingId}>
      <div className={styles.skillsHeader}>
        <h3 id={headingId}>{t('personaPage.skills')}</h3>
        <ButtonLink variant="text" to="/skills">
          {t('common.skills')}
        </ButtonLink>
      </div>
      {inherited.length > 0 && (
        <>
          <h4 id={inheritedId} className={styles.subheading}>
            {t('personaPage.inherited')}
          </h4>
          <ul className={skillStyles.list} aria-labelledby={inheritedId}>
            {inherited.map(({ node, subskillIds }) => (
              <li key={node.id}>
                <div className={skillStyles.row}>
                  <span className={skillStyles.name}>
                    <Link to="/skills/$skillId" params={{ skillId: node.id }}>
                      {node.name}
                    </Link>
                  </span>
                  <Button
                    variant="outlined"
                    aria-label={t('personaPage.hideName', { name: node.name })}
                    onClick={(event) => onHide(node.id, event)}
                  >
                    {t('personaPage.hide')}
                  </Button>
                </div>
                <InheritedSubskills
                  node={node}
                  subskillIds={subskillIds}
                  onHide={(id, event) => onHide(id, event)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {archetypes.isPending && <p>{t('common.loading')}</p>}
      {archetypes.isError && <p>{t('personaPage.skillsNeedArchetypes')}</p>}
      {archetypes.data && hidden.length > 0 && (
        <Disclosure
          title={t('personaPage.hiddenCount', { count: hidden.length })}
          level={4}
          open={showHidden}
          onOpenChange={setShowHidden}
        >
          <ul className={skillStyles.list} aria-label={t('personaPage.hidden')}>
            {hidden.map(({ id, found }) => (
              <li key={id} className={skillStyles.row}>
                <span className={skillStyles.name}>{hidesName(found)}</span>
                <Button
                  variant="outlined"
                  aria-label={t('personaPage.showName', { name: hidesName(found) })}
                  onClick={(event) => onShow(id, event)}
                >
                  {t('personaPage.show')}
                </Button>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {archetypes.data && (
        <OwnSkills
          persona={persona}
          skills={skills}
          tree={tree.data}
          inheritedIds={inheritedIds}
          labelledBy={headingId}
        />
      )}
    </section>
  );
}

/** The subskills of an inherited Skill the Persona has: Hide on the inherited ones, not on mine. */
function InheritedSubskills({
  node,
  subskillIds,
  onHide,
}: {
  readonly node: SkillNode;
  readonly subskillIds: readonly string[];
  readonly onHide: (id: string, event: MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation('personas');
  const subskills = node.subskills.filter((sub) => idsOf(sub).some((id) => holds(subskillIds, id)));

  if (subskills.length === 0) return null;

  return (
    <ul
      className={`${skillStyles.list} ${styles.subskills}`}
      aria-label={t('personaPage.subskillsOf', { name: node.name })}
    >
      {subskills.map((sub) => (
        <li key={sub.id} className={skillStyles.row}>
          <span className={skillStyles.name}>{sub.name}</span>
          {sub.inherited && (
            <Button
              variant="outlined"
              aria-label={t('personaPage.hideName', { name: sub.name })}
              onClick={(event) => onHide(sub.id, event)}
            >
              {t('personaPage.hide')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The user's own top-level Skills, as checkboxes: every active one, and any archived one the
 * Persona has, marked so. One that stands for a Skill the Persona inherits isn't listed; one that
 * stands for another is listed by its node's name. Ticking adds a Skill and unticking removes it;
 * the box shows the change at once, and a failure puts it back with a snackbar. The limit counts
 * `skillIds`, as the server does, with the ticks not yet answered.
 */
function OwnSkills({
  persona,
  skills,
  tree,
  inheritedIds,
  labelledBy,
}: {
  readonly persona: Persona;
  readonly skills: ReturnType<typeof useSkills>;
  readonly tree: readonly SkillNode[] | undefined;
  readonly inheritedIds: readonly string[];
  readonly labelledBy: string;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const refreshSkills = useRefreshSkills();
  // The changes sent and not yet answered: each Skill's id, and whether it's being ticked.
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(new Map());

  const settle = (skillId: string) =>
    setPending((changes) => new Map([...changes].filter(([id]) => id !== skillId)));

  const toggle = useMutation({
    mutationFn: ({ skill, checked }: { skill: Skill; checked: boolean }) =>
      checked
        ? api.addPersonaSkill(persona.id, skill.id)
        : api.removePersonaSkill(persona.id, skill.id),
    onSuccess: async (_updated, { skill }) => {
      // The box keeps its new state until the list it's read from has it too. A Persona's Skills
      // are a change to Skills, so everything read about them is asked for again.
      await refreshSkills();
      settle(skill.id);
    },
    onError: (_error, { skill }) => settle(skill.id),
    meta: { errorSnackbar: true },
  });

  const has = (skillId: string) => pending.get(skillId) ?? persona.skillIds.includes(skillId);

  const onCheckedChange = (skill: Skill, checked: boolean) => {
    // One change at a time per Skill: a second would race the first's answer.
    if (pending.has(skill.id)) return;

    setPending((changes) => new Map([...changes, [skill.id, checked]]));
    toggle.mutate({ skill, checked });
  };

  // Every active top-level Skill, and the archived ones the Persona has, in the library's order,
  // but for those that stand for a Skill it inherits.
  const topLevel = skills.data?.filter((skill) => skill.parentId === null);

  const listed =
    topLevel?.filter(
      (skill) =>
        (skill.archivedAt === null || persona.skillIds.includes(skill.id)) &&
        (skill.standsFor === null || !holds(inheritedIds, skill.standsFor)),
    ) ?? [];

  // Stryker disable next-line BooleanLiteral: anyActive is read only once skills.data is set, so the fallback never shows
  const anyActive = topLevel?.some((skill) => skill.archivedAt === null) ?? false;

  // What the Persona will have once every change sent is answered, counted as the server does.
  const count =
    persona.skillIds.filter((id) => pending.get(id) !== false).length +
    [...pending].filter(([id, ticked]) => ticked && !persona.skillIds.includes(id)).length;

  const full = count >= MAX_PERSONA_SKILLS;

  /** A Skill's name: its node's, which is the inherited one's while it stands for one available. */
  const nameOf = (skill: Skill) => {
    const found = tree && findSkill(tree, skill.id);

    return found?.subskill === null ? found.skill.name : skill.name;
  };

  return (
    <>
      {skills.isPending && <p>{t('common.loading')}</p>}
      {skills.isError && <Alert tone="error">{errorText(skills.error)}</Alert>}
      {skills.data && !anyActive && <p>{t('personaPage.noSkills')}</p>}
      {full && <p>{t('personaPage.full', { count: MAX_PERSONA_SKILLS })}</p>}
      {listed.length > 0 && (
        <div role="group" aria-labelledby={labelledBy} className={styles.checkboxes}>
          {listed.map((skill) => {
            const checked = has(skill.id);
            const name = nameOf(skill);

            return (
              <Checkbox
                key={skill.id}
                label={skill.archivedAt === null ? name : t('personaPage.archivedSkill', { name })}
                checked={checked}
                disabled={full && !checked}
                onCheckedChange={(next) => onCheckedChange(skill, next)}
              />
            );
          })}
        </div>
      )}
    </>
  );
}
