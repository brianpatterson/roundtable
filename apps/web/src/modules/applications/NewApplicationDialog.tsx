import { useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ApplicationStatus, Persona } from '@roundtable/contract';
import { Alert, Button, FormDialog, Select, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useNavigate } from '../../shared/navigate';
import { usePersonas } from '../personas';
import { NO_PERSONA, personaIdOf, personaOptions } from './persona';
import { applicationsQueryKey } from './queries';

export interface NewApplicationDialogOptions {
  /**
   * Where focus goes when the dialog closes without adding, in place of the button that opened it:
   * the shell's top bar button, which a Frame change replaces while the dialog is open.
   */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}

export interface NewApplicationDialog {
  /** Opens it empty, with no error from an earlier try. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * New application (UX rework step 2): a form in a dialog, opened from wherever the caller puts its
 * button (the top bar, the Applications page). Once added, it closes and opens the new
 * Application's page, whose heading then takes focus.
 */
export function useNewApplicationDialog({
  returnFocusTo,
}: NewApplicationDialogOptions = {}): NewApplicationDialog {
  // Asked as soon as the caller renders, not when the dialog opens, so the Persona field doesn't
  // appear after the others; and here, so opening the dialog doesn't ask again.
  const personas = usePersonas();

  return useDialog((dialog) => (
    <NewApplicationForm dialog={dialog} personas={personas.data} returnFocusTo={returnFocusTo} />
  ));
}

function NewApplicationForm({
  dialog,
  personas,
  returnFocusTo,
}: NewApplicationDialogOptions & {
  readonly dialog: DialogState<void>;
  /** The user's Personas, once loaded. */
  readonly personas: readonly Persona[] | undefined;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [personaChoice, setPersonaChoice] = useState(NO_PERSONA);
  // Only an active Persona can be picked, so without one there's nothing to choose.
  const canPickPersona = personas?.some((persona) => persona.archivedAt === null) ?? false;
  // Which button submitted the form. Enter in a field clicks the only submit button, Add as
  // applied, so it's set either way; a ref, because the submit event follows the click before
  // React re-renders.
  // Stryker disable next-line StringLiteral: every submit sets it first, so its initial value is never sent
  const status = useRef<ApplicationStatus>('applied');
  // Once added, the new page's heading takes focus: `returnFocusTo` would take it back.
  const [added, setAdded] = useState(false);

  const create = useDialogMutation(dialog, {
    mutationFn: api.createApplication,
    onSuccess: (application) => {
      // Closed before the page opens, so focus can go to the new page's heading.
      setAdded(true);
      dialog.close();
      // Not awaited: the list (and the Agenda under its key) refreshes while the page opens.
      void queryClient.invalidateQueries({ queryKey: applicationsQueryKey });

      return navigate({
        to: '/applications/$applicationId',
        params: { applicationId: application.id },
      });
    },
  });

  function onSubmit(event: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog prevents the default before it calls onSubmit
    event.preventDefault();
    create.mutate({
      company,
      jobTitle,
      jobUrl: jobUrl || null,
      status: status.current,
      // Without the field, None: a choice left from before the last active Persona went.
      personaId: canPickPersona ? personaIdOf(personaChoice) : null,
    });
  }

  const pending = create.isPending;

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      returnFocusTo={added ? undefined : returnFocusTo}
      title={t('newApplicationDialog.title')}
      onSubmit={onSubmit}
      pending={pending}
      actions={
        <>
          <Button variant="text" disabled={pending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="outlined"
            disabled={pending}
            onClick={(event) => {
              status.current = 'saved';
              // Validates the fields as Enter does; the browser refuses an incomplete form.
              // Stryker disable next-line OptionalChaining: the button always renders inside FormDialog's form, so form is never null
              event.currentTarget.form?.requestSubmit();
            }}
          >
            {t('newApplicationDialog.saveForLater')}
          </Button>
          <Button type="submit" disabled={pending} onClick={() => (status.current = 'applied')}>
            {t('newApplicationDialog.addAsApplied')}
          </Button>
        </>
      }
    >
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
        label={t('newApplicationDialog.jobLink')}
        description={t('common.optional')}
        type="url"
        value={jobUrl}
        onChange={(e) => setJobUrl(e.target.value)}
      />
      {canPickPersona && (
        <Select
          label={t('common.persona')}
          // Stryker disable next-line ArrayDeclaration: the field shows only once Personas have loaded, so the fallback is never used
          options={personaOptions(personas ?? [], null, t)}
          value={personaChoice}
          onValueChange={setPersonaChoice}
        />
      )}
      {create.isError && <Alert tone="error">{errorText(create.error)}</Alert>}
    </FormDialog>
  );
}
