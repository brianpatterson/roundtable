import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SKILL_NAME, MAX_SKILLS } from '@roundtable/contract';
import { Button, FormDialog, TextField, useSnackbar } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { skillNameProblem } from './names';
import { useRefreshSkills, useSkills } from './queries';

/** The Skill a new subskill goes under: its node's id and its name. */
export interface SubskillParent {
  readonly id: string;
  readonly name: string;
}

export interface NewSkillDialog {
  /** Opens it with an empty field and no error from an earlier try. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * New skill, or Add subskill with a `parent`: a name in a dialog. Once added, the Skills are asked
 * again (`useRefreshSkills`), the dialog closes and a snackbar says so, and the user stays on the
 * page. A name that's taken shows its reason on the field; at `MAX_SKILLS` Skills and subskills
 * together, archived ones included, the dialog says so in place of the field, with only Close.
 */
export function useNewSkillDialog(parent?: SubskillParent): NewSkillDialog {
  // Read here, so opening the dialog doesn't ask for the Skills again.
  const skills = useSkills();
  // Full only once the Skills have loaded: before then (or if they failed) the API's own limit applies.
  const full = (skills.data?.length ?? 0) >= MAX_SKILLS;

  return useDialog((dialog) => <NewSkillForm dialog={dialog} parent={parent} full={full} />);
}

function NewSkillForm({
  dialog,
  parent,
  full,
}: {
  readonly dialog: DialogState<void>;
  readonly parent: SubskillParent | undefined;
  readonly full: boolean;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const refresh = useRefreshSkills();
  const showSnackbar = useSnackbar();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();

  const create = useDialogMutation(dialog, {
    mutationFn: (added: string) => api.createSkill({ name: added, parentId: parent?.id ?? null }),
    onSuccess: async (skill) => {
      // Awaited, so the list already has the new Skill when the dialog closes.
      await refresh();
      showSnackbar(t('newSkillDialog.added', { name: skill.name }), 'status');
    },
  });

  function onSubmit(event: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog prevents the default before it calls onSubmit
    event.preventDefault();

    // At the limit there's no field and no submit button: nothing to send.
    if (full) return;

    const why = skillNameProblem(name, t);

    setProblem(why);

    // The client sends the name trimmed (the contract's SkillName), so it's trimmed here first.
    // Stryker disable next-line MethodExpression: the client's SkillName schema trims the name as it sends it
    if (!why) create.mutate(name.trim());
  }

  const pending = create.isPending;

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={
        parent === undefined
          ? t('newSkillDialog.title')
          : t('newSkillDialog.subskillTitle', { name: parent.name })
      }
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
              {parent === undefined ? t('newSkillDialog.add') : t('newSkillDialog.addSubskill')}
            </Button>
          </>
        )
      }
    >
      {full ? (
        <p>{t('newSkillDialog.full', { count: MAX_SKILLS })}</p>
      ) : (
        <TextField
          label={parent === undefined ? t('common.skillName') : t('newSkillDialog.subskillName')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(undefined);
            create.reset();
          }}
          maxLength={MAX_SKILL_NAME}
          required
          error={problem ?? (create.error ? errorText(create.error) : undefined)}
        />
      )}
    </FormDialog>
  );
}
