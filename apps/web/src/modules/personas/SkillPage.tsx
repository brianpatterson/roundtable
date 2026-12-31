import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isSkillId, type SkillNode, type SubskillNode } from '@roundtable/contract';
import { Alert, Button, Disclosure, Page, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { BackToSkills } from './backLinks';
import { useNewSkillDialog } from './NewSkillDialog';
import { useRefreshSkills, useSkills, useSkillTree } from './queries';
import { RenameSkill, type SkillToRename } from './RenameSkillDialog';
import { SameAs, type SameAsSubject } from './SameAsDialog';
import { SkillExercises } from './SkillExercises';
import styles from './Skills.module.css';
import { findSkill, useSkillLabel } from './skillTree';

/**
 * A Skill's page: its name, its subskills, its Exercises, and what the user can do with it (ADR-0138). The shell
 * passes the id from the URL, which may be either id of a Skill's node, or of one of its subskills:
 * the page then shows that Skill, at the URL as it was. A malformed id, a missing one and another
 * user's all show "not found", as a Persona's page does.
 */
export function SkillPage({ skillId }: { readonly skillId: string }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const tree = useSkillTree();
  const found = tree.data && isSkillId(skillId) ? findSkill(tree.data, skillId) : undefined;

  if (!isSkillId(skillId) || (tree.data && !found)) {
    return (
      <Page title={t('skillPage.notFound')} back={<BackToSkills />}>
        <p>{t('skillPage.elsewhere')}</p>
      </Page>
    );
  }

  // Until the tree has loaded, the name isn't known: the page is headed by what it is.
  if (tree.isError || !tree.data || !found) {
    return (
      <Page title={t('skillPage.kind')} back={<BackToSkills />}>
        {tree.isError ? (
          <Alert tone="error">{errorText(tree.error)}</Alert>
        ) : (
          <p>{t('common.loading')}</p>
        )}
      </Page>
    );
  }

  return <SkillDetails skill={found.skill} tree={tree.data} />;
}

/** What Archive, Restore and Undo send: the user's own Skill's id, the change, and what to say. */
interface Change {
  readonly id: string;
  readonly change: { readonly archived: boolean } | { readonly standsFor: null };
  readonly done: 'common.archivedName' | 'common.restoredName' | 'skillPage.undone';
}

function SkillDetails({
  skill,
  tree,
}: {
  readonly skill: SkillNode;
  readonly tree: readonly SkillNode[];
}) {
  const { t } = useTranslation('personas');
  const skills = useSkills();
  const refresh = useRefreshSkills();
  const showSnackbar = useSnackbar();
  const label = useSkillLabel();
  const subskillsId = useId();
  const [showArchived, setShowArchived] = useState(false);

  // Archive, Restore and Undo take away the button that was pressed, so focus goes to the heading
  // once the page has changed. Counts the moves asked for; each new one runs the effect once.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [focusMoves, setFocusMoves] = useState(0);

  useEffect(() => {
    // Stryker disable next-line OptionalChaining: the heading always renders, so the ref is set when the effect runs
    if (focusMoves > 0) headingRef.current?.focus();
  }, [focusMoves]);

  const act = useMutation({
    mutationFn: ({ id, change }: Change) => api.updateSkill(id, change),
    onSuccess: async (updated, { done }) => {
      await refresh();
      setFocusMoves((moves) => moves + 1);
      showSnackbar(t(done, { name: updated.name }), 'status');
    },
    meta: { errorSnackbar: true },
  });

  // Not disabled while the request runs: a disabled button loses focus before it can move. A
  // second press waits.
  const run = (change: Change) => {
    if (!act.isPending) act.mutate(change);
  };

  const renamer = useDialog<SkillToRename>((dialog) => <RenameSkill dialog={dialog} />);

  const sameAs = useDialog<SameAsSubject>((dialog) => (
    <SameAs dialog={dialog} heading={headingRef} />
  ));

  const newSubskill = useNewSkillDialog({ id: skill.id, name: skill.name });

  /** The name the user gave their own Skill `id`, once the Skills have loaded. */
  const ownName = (id: string) => skills.data?.find((each) => each.id === id)?.name;

  /** Rename, Archive or Restore, and Undo when it's matched, for one of the user's own. */
  const ownActions = (node: SubskillNode, named: boolean) => {
    const archived = node.archivedAt !== null;

    const name = (key: 'common.renameName' | 'common.archiveName' | 'common.restoreName') =>
      named ? t(key, { name: node.name }) : undefined;

    return (
      <>
        {node.otherId !== null && (
          <Button
            variant="outlined"
            aria-label={named ? t('skillPage.undoName', { name: node.name }) : undefined}
            onClick={() =>
              run({ id: node.id, change: { standsFor: null }, done: 'skillPage.undone' })
            }
          >
            {t('skillPage.undo')}
          </Button>
        )}
        <Button
          variant="outlined"
          aria-label={name('common.renameName')}
          onClick={() => renamer.open({ id: node.id, name: node.name })}
        >
          {t('common.rename')}
        </Button>
        <Button
          variant="outlined"
          aria-label={name(archived ? 'common.restoreName' : 'common.archiveName')}
          onClick={() =>
            run({
              id: node.id,
              change: { archived: !archived },
              done: archived ? 'common.restoredName' : 'common.archivedName',
            })
          }
        >
          {archived ? t('common.restore') : t('common.archive')}
        </Button>
      </>
    );
  };

  // The available inherited Skills, and subskills of this one, that none of the user's stands for.
  const skillOptions = tree.filter(
    (node) => node.inherited && node.available && node.otherId === null,
  );

  const subskillOptions = skill.subskills.filter(
    (node) => node.inherited && node.available && node.otherId === null,
  );

  /** "Same as…" for one of the user's own, unmatched, when there's an inherited one to pick. */
  const sameAsButton = (node: SubskillNode, subskill: boolean) => {
    const options = subskill ? subskillOptions : skillOptions;

    return (
      node.otherId === null &&
      options.length > 0 && (
        <Button
          variant="outlined"
          aria-label={subskill ? t('common.sameAsName', { name: node.name }) : undefined}
          onClick={() => sameAs.open({ id: node.id, name: node.name, subskill, options })}
        >
          {t('skillPage.sameAs')}
        </Button>
      )
    );
  };

  /** A subskill's row: its name, what it's matched to, and its actions when it's the user's own. */
  const subskillItem = (subskill: SubskillNode, withLabel: boolean) => {
    // The user's own subskill this inherited one shows for, if any, and the name they gave it.
    const matchedId = subskill.inherited ? subskill.otherId : null;
    const theirs = matchedId === null ? undefined : ownName(matchedId);

    return (
      <li key={subskill.id} className={styles.row}>
        <span className={styles.label}>
          <span className={styles.name}>
            {withLabel ? label({ skill, subskill }) : subskill.name}
          </span>
          {theirs !== undefined && <span>{t('skillPage.sameAsSubskill', { name: theirs })}</span>}
          {!subskill.inherited && subskill.otherId !== null && (
            <span>{t('skillPage.matchedUnavailable')}</span>
          )}
        </span>
        {matchedId !== null && (
          <span className={styles.actions}>
            <Button
              variant="outlined"
              aria-label={t('skillPage.undoName', { name: theirs ?? subskill.name })}
              onClick={() =>
                run({ id: matchedId, change: { standsFor: null }, done: 'skillPage.undone' })
              }
            >
              {t('skillPage.undo')}
            </Button>
          </span>
        )}
        {!subskill.inherited && (
          <span className={styles.actions}>
            {ownActions(subskill, true)}
            {sameAsButton(subskill, true)}
          </span>
        )}
      </li>
    );
  };

  // Its subskills: the available ones, in the tree's order; under a Skill that isn't available,
  // the user's own that aren't archived, marked, so none is ever out of reach. The archived ones
  // go in a section of their own.
  const listed = skill.available
    ? skill.subskills.filter((subskill) => subskill.available)
    : skill.subskills.filter((subskill) => !subskill.inherited && subskill.archivedAt === null);

  const archived = skill.subskills.filter((subskill) => subskill.archivedAt !== null);
  // The user's own Skill this inherited one shows for, if any, and the name they gave it.
  const matchedId = skill.inherited ? skill.otherId : null;
  const matchedTo = matchedId === null ? undefined : ownName(matchedId);

  // The heading takes focus whenever another Skill shows: arriving from a link, and when a match
  // or its undoing shows the Skill as another node.
  return (
    <Page title={skill.name} back={<BackToSkills />} focusKey={skill.id} headingRef={headingRef}>
      {matchedId !== null && (
        <div className={styles.notice}>
          {matchedTo !== undefined && <p>{t('skillPage.sameAsSkill', { name: matchedTo })}</p>}
          <Button
            variant="outlined"
            onClick={() =>
              run({ id: matchedId, change: { standsFor: null }, done: 'skillPage.undone' })
            }
          >
            {t('skillPage.undo')}
          </Button>
        </div>
      )}
      {!skill.inherited && skill.otherId !== null && <p>{t('skillPage.matchedUnavailable')}</p>}
      {skill.archivedAt !== null && <p>{t('skillPage.archivedNotice')}</p>}
      {!skill.available && skill.archivedAt === null && <p>{t('skillPage.unavailableNotice')}</p>}
      {!skill.inherited && (
        <div className={styles.actions}>
          {ownActions(skill, false)}
          {sameAsButton(skill, false)}
        </div>
      )}
      <section className={styles.section} aria-labelledby={subskillsId}>
        <div className={styles.sectionHeader}>
          <h3 id={subskillsId}>{t('skillPage.subskills')}</h3>
          {skill.available && (
            <Button variant="text" onClick={newSubskill.open}>
              <Plus size={20} aria-hidden="true" />
              {t('skillPage.addSubskill')}
            </Button>
          )}
        </div>
        {listed.length === 0 && archived.length === 0 && <p>{t('skillPage.noSubskills')}</p>}
        {listed.length > 0 && (
          <ul className={styles.list} aria-labelledby={subskillsId}>
            {listed.map((subskill) => subskillItem(subskill, !skill.available))}
          </ul>
        )}
        {archived.length > 0 && (
          <Disclosure
            title={t('common.archivedCount', { count: archived.length })}
            level={4}
            open={showArchived}
            onOpenChange={setShowArchived}
          >
            <ul className={styles.list} aria-label={t('common.archived')}>
              {archived.map((subskill) => subskillItem(subskill, false))}
            </ul>
          </Disclosure>
        )}
      </section>
      <SkillExercises skill={skill} tree={tree} pageHeading={headingRef} />
      {renamer.dialog}
      {sameAs.dialog}
      {newSubskill.dialog}
    </Page>
  );
}
