import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import type { Application } from '@roundtable/contract';
import { Alert, Link, Select, useSnackbar, type SelectOption } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { usePersonas } from '../personas';
import { personaChoice, personaIdOf, personaOptions } from './persona';
import { applicationDocumentsQueryKey, applicationQueryKey, applicationsQueryKey } from './queries';

/**
 * Saves the Persona the user picks for `application`, and says so. The Application shows it at
 * once; the list, the Application and what it will send are asked again, not its Rounds, which a
 * Persona doesn't change. The Persona field in More and the Next step's picker both save through
 * it.
 */
export function useSetPersona(application: Pick<Application, 'id'>) {
  const { t } = useTranslation('applications');
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();

  return useMutation({
    mutationFn: (picked: SelectOption<string>) =>
      api.updateApplication(application.id, { personaId: personaIdOf(picked.value) }),
    onSuccess: (updated, picked) => {
      queryClient.setQueryData(applicationQueryKey(application.id), updated);
      showSnackbar(
        updated.personaId === null
          ? t('applicationPage.personaCleared')
          : t('applicationPage.personaSet', { name: picked.label }),
        'status',
      );
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: applicationsQueryKey, exact: true }),
        queryClient.invalidateQueries({
          queryKey: applicationQueryKey(application.id),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: applicationDocumentsQueryKey(application.id),
          exact: true,
        }),
      ]),
  });
}

/**
 * The Persona an Application is made as, and the picker that changes it. Names come from
 * `usePersonas()` by id, so a Persona renamed elsewhere shows its new name here. While a change is
 * saved the picker shows it; if it fails, the picker goes back to the stored Persona and the row
 * says why (one with tailored Documents keeps its Persona until they're discarded).
 */
export function PersonaField({ application }: { readonly application: Application }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const personas = usePersonas();
  const update = useSetPersona(application);

  if (personas.isPending) return t('common.loading');

  if (personas.isError) return errorText(personas.error);

  // Nothing to pick: point the way to adding a Persona instead.
  if (personas.data.length === 0 && application.personaId === null) {
    return (
      <Trans
        t={t}
        i18nKey="applicationPage.noPersonas"
        components={{ personas: <Link to="/personas" /> }}
      />
    );
  }

  const options = personaOptions(personas.data, application.personaId, t);

  return (
    <>
      <Select
        label={t('common.persona')}
        hideLabel
        options={options}
        value={update.isPending ? update.variables.value : personaChoice(application.personaId)}
        onValueChange={(choice) => {
          const picked = options.find((option) => option.value === choice);

          if (picked) update.mutate(picked);
        }}
      />
      {update.error && <Alert tone="error">{errorText(update.error)}</Alert>}
    </>
  );
}
