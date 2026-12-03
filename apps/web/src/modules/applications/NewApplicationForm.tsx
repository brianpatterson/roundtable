import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ApplicationStatus } from '@roundtable/contract';
import { Alert, Button, Select, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { usePersonas } from '../personas';
import styles from './NewApplicationForm.module.css';
import { NO_PERSONA, personaIdOf, personaOptions } from './persona';
import { applicationsQueryKey } from './queries';

export function NewApplicationForm() {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const personas = usePersonas();
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [personaChoice, setPersonaChoice] = useState(NO_PERSONA);
  // Only an active Persona can be picked, so without one there's nothing to choose.
  const canPickPersona = personas.data?.some((persona) => persona.archivedAt === null) ?? false;
  // Which button submitted the form. Enter in a field clicks the first one, Add, so it's set either
  // way; a ref, because the submit event follows the click before React re-renders.
  // Stryker disable next-line StringLiteral: every submit sets it first, so its initial value is never sent
  const status = useRef<ApplicationStatus>('applied');

  const create = useMutation({
    mutationFn: api.createApplication,
    onSuccess: () => {
      setCompany('');
      setJobTitle('');
      setJobUrl('');
      setPersonaChoice(NO_PERSONA);

      return queryClient.invalidateQueries({ queryKey: applicationsQueryKey });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    create.mutate({
      company,
      jobTitle,
      jobUrl: jobUrl || null,
      status: status.current,
      // Without the field, None: a choice left from before the last active Persona went.
      personaId: canPickPersona ? personaIdOf(personaChoice) : null,
    });
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <TextField
        label={t('common.company')}
        value={company}
        onChange={(e) => setCompany(e.target.value)}
        required
      />
      <TextField
        label={t('common.jobTitle')}
        value={jobTitle}
        onChange={(e) => setJobTitle(e.target.value)}
        required
      />
      <TextField
        label={t('newApplicationForm.jobLink')}
        description={t('newApplicationForm.optional')}
        type="url"
        value={jobUrl}
        onChange={(e) => setJobUrl(e.target.value)}
      />
      {canPickPersona && (
        <Select
          label={t('common.persona')}
          // Stryker disable next-line ArrayDeclaration: the field shows only once Personas have loaded, so the fallback is never used
          options={personaOptions(personas.data ?? [], null, t)}
          value={personaChoice}
          onValueChange={setPersonaChoice}
        />
      )}
      <div className={styles.submit}>
        <Button
          type="submit"
          disabled={create.isPending}
          onClick={() => (status.current = 'applied')}
        >
          {t('newApplicationForm.addAsApplied')}
        </Button>
        <Button
          type="submit"
          variant="outlined"
          disabled={create.isPending}
          onClick={() => (status.current = 'saved')}
        >
          {t('newApplicationForm.saveForLater')}
        </Button>
      </div>
      {create.isError && <Alert tone="error">{errorText(create.error)}</Alert>}
    </form>
  );
}
