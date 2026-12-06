import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_PERSONAS, type Persona } from '@roundtable/contract';
import { Alert, Button, Link, PageHeader } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useNewPersonaDialog } from './NewPersonaDialog';
import styles from './Personas.module.css';
import { useSkillLibraryDialog } from './SkillLibraryDialog';
import { usePersonas } from './queries';

/** One Persona in a list: its name, linking to its page, and how many Skills it has. */
function PersonaItem({ persona }: { readonly persona: Persona }) {
  const { t } = useTranslation('personas');

  return (
    <li className={styles.persona}>
      <span className={styles.name}>
        <Link to="/personas/$personaId" params={{ personaId: persona.id }}>
          {persona.name}
        </Link>
      </span>
      {/* Archived Skills included. */}
      <span>{t('personasPage.skill', { count: persona.skillIds.length })}</span>
    </li>
  );
}

/**
 * The Personas page: the user's Personas (GLOSSARY.md), with Skill library and New persona buttons
 * as its header's actions, each opening its dialog. Each Persona links to its own page, where it's
 * renamed, archived and given its Skills. Archived Personas sit in a collapsed section below the
 * active ones, as in the skill library.
 */
export function PersonasPage() {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const personas = usePersonas();
  const archivedId = useId();
  const [showArchived, setShowArchived] = useState(false);
  // Full only once the list has loaded: before then (or if it failed) the API's own limit applies.
  const newPersona = useNewPersonaDialog((personas.data?.length ?? 0) >= MAX_PERSONAS);
  const library = useSkillLibraryDialog();

  const active = personas.data?.filter((persona) => persona.archivedAt === null) ?? [];
  const archived = personas.data?.filter((persona) => persona.archivedAt !== null) ?? [];

  return (
    <section className={styles.page} aria-labelledby="personas-heading">
      {/* Before the header, so that when the page goes (New persona opens the Persona's page) the
          dialogs unmount while their openers, in the header, are still in the document: a dialog
          that can't return focus to its opener sends it to an earlier one, such as the phone's
          navigation button, away from the next page's heading. Both portal to the body. */}
      {newPersona.dialog}
      {library.dialog}
      <PageHeader
        headingId="personas-heading"
        title={t('personasPage.title')}
        actions={
          <>
            <Button variant="text" onClick={library.open}>
              {t('common.skillLibrary')}
            </Button>
            <Button variant="tonal" onClick={newPersona.open}>
              <Plus size={20} aria-hidden="true" />
              {t('personasPage.newPersona')}
            </Button>
          </>
        }
      />
      {personas.isPending && <p>{t('common.loading')}</p>}
      {personas.isError && <Alert tone="error">{errorText(personas.error)}</Alert>}
      {personas.data?.length === 0 && <p>{t('personasPage.empty')}</p>}
      {active.length > 0 && (
        <ul className={styles.list} aria-label={t('personasPage.list')}>
          {active.map((persona) => (
            <PersonaItem key={persona.id} persona={persona} />
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <div className={styles.archived}>
          <Button
            variant="text"
            aria-expanded={showArchived}
            aria-controls={archivedId}
            onClick={() => setShowArchived((shown) => !shown)}
          >
            {t('common.archivedCount', { count: archived.length })}
          </Button>
          <ul
            id={archivedId}
            className={styles.list}
            aria-label={t('common.archived')}
            hidden={!showArchived}
          >
            {archived.map((persona) => (
              <PersonaItem key={persona.id} persona={persona} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
