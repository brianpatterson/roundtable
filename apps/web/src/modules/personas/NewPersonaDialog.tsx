import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_PERSONA_NAME, MAX_PERSONAS } from '@roundtable/contract';
import { Button, Checkbox, FormDialog, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import { askAboutNames } from './askAboutNames';
import { personaNameProblem } from './names';
import styles from './Personas.module.css';
import { useArchetypes, useRefreshSkills } from './queries';

export interface NewPersonaDialog {
  /** Opens it with an empty field and no error from an earlier try. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * New persona (UX rework step 2): a form in a dialog, opened from the Personas page, with its name
 * and the Archetypes to base it on (none ticked, no retired ones). Once added, the Personas and
 * Skills are asked again, then the dialog closes and the new Persona's page opens, whose heading
 * takes focus, and which asks about the names left to settle when it's based on any. While the
 * Archetypes load, or if they fail, it says so and still adds a Persona. When the user has
 * `MAX_PERSONAS` Personas (`full`, archived ones included), it says so in place of the field, with
 * only Close.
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
  const refresh = useRefreshSkills();
  const navigate = useNavigate();
  const archetypes = useArchetypes();
  const groupId = useId();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  const [picked, setPicked] = useState<readonly string[]>([]);

  const create = useDialogMutation(dialog, {
    mutationFn: api.createPersona,
    onSuccess: async (persona, { archetypeIds }) => {
      // Awaited, so the list the user goes back to already has the new Persona, and the tree has
      // what it inherits.
      await refresh();
      // Closed before the page opens, so focus can go to the new page's heading.
      dialog.close();

      // Based on Archetypes, the page asks about the names left to settle, once.
      return navigate({
        to: '/personas/$personaId',
        params: { personaId: persona.id },
        state: (state) =>
          archetypeIds && archetypeIds.length > 0 ? { ...state, ...askAboutNames } : state,
      });
    },
  });

  // The Archetypes a new Persona can be based on: retired ones can't be newly chosen.
  const choices = archetypes.data?.filter((archetype) => !archetype.retired) ?? [];

  const pick = (id: string, checked: boolean) =>
    setPicked((ids) => (checked ? [...ids, id] : ids.filter((each) => each !== id)));

  function onSubmit(event: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog prevents the default before it calls onSubmit
    event.preventDefault();

    // At the limit there's no field and no submit button: nothing to send.
    if (full) return;

    const why = personaNameProblem(name, t);

    setProblem(why);

    // The client sends the name trimmed (the contract's PersonaName), so it's trimmed here first.
    // Stryker disable next-line MethodExpression: the client's PersonaName trims what it sends too
    if (!why) {
      create.mutate(
        picked.length > 0
          ? { name: name.trim(), archetypeIds: [...picked] }
          : { name: name.trim() },
      );
    }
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
        <>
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
          {archetypes.isPending && <p>{t('common.loadingArchetypes')}</p>}
          {archetypes.isError && <p>{t('newPersonaDialog.archetypesFailed')}</p>}
          {choices.length > 0 && (
            <div role="group" aria-labelledby={groupId} className={styles.checkboxes}>
              <span id={groupId} className={styles.groupLabel}>
                {t('common.basedOn')}
              </span>
              {choices.map((archetype) => (
                <Checkbox
                  key={archetype.id}
                  label={archetype.name}
                  checked={picked.includes(archetype.id)}
                  disabled={pending}
                  onCheckedChange={(checked) => pick(archetype.id, checked)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </FormDialog>
  );
}
