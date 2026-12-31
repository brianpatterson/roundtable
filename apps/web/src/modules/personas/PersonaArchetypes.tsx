import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Persona } from '@roundtable/contract';
import { Alert, Checkbox, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { lostItems } from './errors';
import type { LosesOwnItemsSubject } from './LosesOwnItemsDialog';
import styles from './Personas.module.css';
import { useArchetypes, useRefreshSkills } from './queries';

/** Whether `ids` holds `id`, ignoring case as Postgres compares uuids. */
export const holds = (ids: readonly string[], id: string) =>
  ids.some((each) => each.toLowerCase() === id.toLowerCase());

export interface PersonaArchetypesProps {
  readonly persona: Persona;
  /** Opens the dialog that asks to confirm a change the API answered `LosesOwnItems`. */
  readonly confirmLoss: (subject: LosesOwnItemsSubject) => void;
  /** Before a save, and once it's answered: keeps focus on the page if the box that had it goes. */
  readonly focus: { readonly watch: (row: Element | null) => void; readonly settle: () => void };
  /** Once a save that added an Archetype is answered: the page asks about the names to settle. */
  readonly onBased: () => void;
}

/**
 * "Based on": a checkbox for each Archetype (GLOSSARY.md), ticked when the Persona is based on it.
 * A retired one shows only while it is. A tick or an untick saves the whole set at once, ids the
 * server doesn't list included; until it's answered, further ticks do nothing. A failure puts the
 * box back with a snackbar, and `LosesOwnItems` asks first (the box stays ticked until it's
 * answered or cancelled).
 */
export function PersonaArchetypes({
  persona,
  confirmLoss,
  focus,
  onBased,
}: PersonaArchetypesProps) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const showSnackbar = useSnackbar();
  const refresh = useRefreshSkills();
  const archetypes = useArchetypes();
  const headingId = useId();
  // The set sent and not yet answered (or waiting for the user to confirm it).
  const [sent, setSent] = useState<readonly string[]>();

  const set = useMutation({
    mutationFn: (archetypeIds: readonly string[]) =>
      api.setPersonaArchetypes(persona.id, { archetypeIds: [...archetypeIds] }),
  });

  /** Once the set is saved: the page shows it, then asks about names when one was added. */
  const saved = async (added: boolean) => {
    await refresh();
    setSent(undefined);
    focus.settle();

    if (added) onBased();
  };

  const onCheckedChange = (id: string, checked: boolean) => {
    if (sent) return;

    const archetypeIds = checked
      ? [...persona.archetypeIds, id]
      : persona.archetypeIds.filter((each) => each.toLowerCase() !== id.toLowerCase());

    setSent(archetypeIds);
    focus.watch(null);
    set.mutate(archetypeIds, {
      onSuccess: () => saved(checked),
      onError: (error) => {
        const lost = lostItems(error);

        if (!lost) {
          setSent(undefined);
          showSnackbar(errorText(error));

          return;
        }

        confirmLoss({
          lost,
          confirm: async () => {
            await api.setPersonaArchetypes(persona.id, {
              archetypeIds: [...archetypeIds],
              confirmed: true,
            });
            await saved(checked);
          },
          cancel: () => setSent(undefined),
        });
      },
    });
  };

  const based = sent ?? persona.archetypeIds;

  // A retired Archetype shows while the Persona is saved as based on it, ticked or not.
  const listed = archetypes.data?.filter(
    (archetype) => !archetype.retired || holds(persona.archetypeIds, archetype.id),
  );

  return (
    <section className={styles.skills} aria-labelledby={headingId}>
      <h3 id={headingId}>{t('common.basedOn')}</h3>
      {archetypes.isPending && <p>{t('common.loadingArchetypes')}</p>}
      {archetypes.isError && <Alert tone="error">{errorText(archetypes.error)}</Alert>}
      {listed && listed.length > 0 && (
        <div role="group" aria-labelledby={headingId} className={styles.checkboxes}>
          {listed.map((archetype) => (
            <Checkbox
              key={archetype.id}
              label={archetype.name}
              checked={holds(based, archetype.id)}
              onCheckedChange={(checked) => onCheckedChange(archetype.id, checked)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
