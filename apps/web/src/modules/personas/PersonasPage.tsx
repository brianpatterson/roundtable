import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { MAX_PERSONAS, type Persona } from '@roundtable/contract';
import { Alert, Button, Link } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import { useNewPersonaDialog } from './NewPersonaDialog';
import styles from './Personas.module.css';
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
 * The Personas page: the user's Personas (GLOSSARY.md), with a New persona button beside the
 * heading that opens the New persona dialog. Each links to its own page, where it's renamed,
 * archived and given its Skills. Archived Personas sit in a collapsed section below the active
 * ones, as on the Skills page.
 */
export function PersonasPage() {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const personas = usePersonas();
  const archivedId = useId();
  const [showArchived, setShowArchived] = useState(false);
  // Full only once the list has loaded: before then (or if it failed) the API's own limit applies.
  const newPersona = useNewPersonaDialog((personas.data?.length ?? 0) >= MAX_PERSONAS);

  const active = personas.data?.filter((persona) => persona.archivedAt === null) ?? [];
  const archived = personas.data?.filter((persona) => persona.archivedAt !== null) ?? [];

  return (
    <section className={styles.page} aria-labelledby="personas-heading">
      <div className={styles.header}>
        <h2 id="personas-heading">{t('personasPage.title')}</h2>
        <Button variant="tonal" onClick={newPersona.open}>
          <Plus size={20} aria-hidden="true" />
          {t('personasPage.newPersona')}
        </Button>
      </div>
      {/* The Skills page left the navigation (UX rework step 1); step 2 makes it a dialog here. */}
      <p>
        <Trans
          t={t}
          i18nKey="personasPage.skillLibrary"
          components={{ library: <Link to="/skills" /> }}
        />
      </p>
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
      {newPersona.dialog}
    </section>
  );
}
