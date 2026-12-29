import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkillNode } from '@roundtable/contract';
import { Alert, Button, Disclosure, Link, Page } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useNewSkillDialog } from './NewSkillDialog';
import { useSkillTree } from './queries';
import styles from './Skills.module.css';

/** One Skill in a list: its name, linking to its page, and how many available subskills it has. */
function SkillItem({ skill }: { readonly skill: SkillNode }) {
  const { t } = useTranslation('personas');
  const count = skill.subskills.filter((subskill) => subskill.available).length;

  return (
    <li className={styles.row}>
      <span className={styles.name}>
        <Link to="/skills/$skillId" params={{ skillId: skill.id }}>
          {skill.name}
        </Link>
      </span>
      <span>{t('skillsPage.subskill', { count })}</span>
    </li>
  );
}

/**
 * The Skills page: every available Skill in the user's Skill tree (ADR-0138), inherited and their
 * own, by name, each linking to its page. The user's archived top-level Skills sit in a section
 * closed by default; an inherited Skill none of their Personas has isn't listed. New skill, its
 * header's action, adds a top-level Skill in a dialog and stays here.
 */
export function SkillsPage() {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const tree = useSkillTree();
  const newSkill = useNewSkillDialog();
  const [showArchived, setShowArchived] = useState(false);

  const available = tree.data?.filter((skill) => skill.available) ?? [];

  const archived =
    tree.data?.filter((skill) => !skill.available && skill.archivedAt !== null) ?? [];

  return (
    <Page
      title={t('skillsPage.title')}
      actions={
        <Button variant="tonal" onClick={newSkill.open}>
          <Plus size={20} aria-hidden="true" />
          {t('skillsPage.newSkill')}
        </Button>
      }
    >
      {tree.isPending && <p>{t('common.loading')}</p>}
      {tree.isError && <Alert tone="error">{errorText(tree.error)}</Alert>}
      {tree.data && available.length === 0 && archived.length === 0 && (
        <p>{t('skillsPage.empty')}</p>
      )}
      {available.length > 0 && (
        <ul className={styles.list} aria-label={t('skillsPage.list')}>
          {available.map((skill) => (
            <SkillItem key={skill.id} skill={skill} />
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <Disclosure
          title={t('common.archivedCount', { count: archived.length })}
          open={showArchived}
          onOpenChange={setShowArchived}
        >
          <ul className={styles.list} aria-label={t('common.archived')}>
            {archived.map((skill) => (
              <SkillItem key={skill.id} skill={skill} />
            ))}
          </ul>
        </Disclosure>
      )}
      {newSkill.dialog}
    </Page>
  );
}
