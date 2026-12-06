import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_PERSONA_NAME, MAX_PERSONAS } from '@roundtable/contract';
import { Button, FormDialog, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import { personaNameProblem } from './names';
import { personaListQueryKey } from './queries';

export interface NewPersonaDialog {
  /** Opens it with an empty field and no error from an earlier try. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * New persona (UX rework step 2): a form in a dialog, opened from the Personas page. Once added,
 * the Personas list is asked again, then the dialog closes and the new Persona's page opens,
 * whose heading takes focus. When the user has `MAX_PERSONAS` Personas (`full`, archived ones
 * included), it says so in place of the field, with only Close.
 */
export function useNewPersonaDialog(full: boolean): NewPersonaDialog {
  return useDialog((dialog) => <NewPersonaForm dialog={dialog} full={full} />);
}

function NewPersonaForm({
  dialog,
  full,
}: {
  readonly dialog: DialogState<void>;
  readonly full: boolean;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();

  const create = useDialogMutation(dialog, {
    mutationFn: api.createPersona,
    onSuccess: async (persona) => {
      // Awaited, so the list the user goes back to already has the new Persona.
      await queryClient.invalidateQueries({ queryKey: personaListQueryKey });
      // Closed before the page opens, so focus can go to the new page's heading.
      dialog.close();

      return navigate({ to: '/personas/$personaId', params: { personaId: persona.id } });
    },
  });

  function onSubmit(event: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog prevents the default before it calls onSubmit
    event.preventDefault();

    // At the limit there's no field and no submit button: nothing to send.
    if (full) return;

    const why = personaNameProblem(name, t);

    setProblem(why);

    // The client sends the name trimmed (the contract's PersonaName), so it's trimmed here first.
    // Stryker disable next-line MethodExpression: the client's PersonaName trims what it sends too
    if (!why) create.mutate({ name: name.trim() });
  }

  const pending = create.isPending;

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('newPersonaDialog.title')}
      onSubmit={onSubmit}
      pending={pending}
      actions={
        full ? (
          <Button variant="text" onClick={dialog.close}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="text" disabled={pending} onClick={dialog.close}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {t('newPersonaDialog.add')}
            </Button>
          </>
        )
      }
    >
      {full ? (
        <p>{t('newPersonaDialog.full', { count: MAX_PERSONAS })}</p>
      ) : (
        <TextField
          label={t('newPersonaDialog.name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(undefined);
            create.reset();
          }}
          maxLength={MAX_PERSONA_NAME}
          required
          error={problem ?? (create.error ? errorText(create.error) : undefined)}
        />
      )}
    </FormDialog>
  );
}
