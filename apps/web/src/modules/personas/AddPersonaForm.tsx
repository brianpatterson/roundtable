import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { MAX_PERSONA_NAME, MAX_PERSONAS } from '@roundtable/contract';
import { Button, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import styles from './Personas.module.css';
import { personaListQueryKey } from './queries';

/**
 * Why a Persona name can't be sent, in plain words: one of only spaces trims to nothing, which the
 * contract's `PersonaName` refuses with a generic message. The field's `maxLength` covers the length.
 */
export function personaNameProblem(value: string, t: TFunction<'personas'>) {
  return value.trim() === '' ? t('common.enterPersonaName') : undefined;
}

/**
 * Adds a Persona. The field clears once it's added; a name the API refuses (taken, say) stays,
 * with the reason under it. `MAX_PERSONAS` Personas, archived ones included, disable the form.
 */
export function AddPersonaForm({ full }: { readonly full: boolean }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();

  const create = useMutation({
    mutationFn: api.createPersona,
    onSuccess: async () => {
      // The list is asked again first, so the new Persona shows as the field clears.
      await queryClient.invalidateQueries({ queryKey: personaListQueryKey });
      setName('');
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const why = personaNameProblem(name, t);

    setProblem(why);

    // The client sends the name trimmed (the contract's PersonaName), so it's trimmed here first.
    if (!why) create.mutate({ name: name.trim() });
  }

  return (
    <form className={styles.add} aria-label={t('addPersonaForm.label')} onSubmit={onSubmit}>
      <TextField
        label={t('addPersonaForm.name')}
        description={full ? t('addPersonaForm.full', { count: MAX_PERSONAS }) : undefined}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setProblem(undefined);
          create.reset();
        }}
        maxLength={MAX_PERSONA_NAME}
        required
        disabled={full}
        error={problem ?? (create.error ? errorText(create.error) : undefined)}
      />
      <Button type="submit" disabled={full || create.isPending}>
        {t('addPersonaForm.add')}
      </Button>
    </form>
  );
}
