import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SKILL_NAME } from '@roundtable/contract';
import { Button, Dialog, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { skillNameProblem } from './names';
import { useRefreshSkills } from './queries';

/** A Skill of the user's own to rename: its id and the name it has now. */
export interface SkillToRename {
  readonly id: string;
  readonly name: string;
}

/**
 * Renames one of the user's own Skills or subskills, opened on its name: in the skill library's
 * dialog, and on a Skill's page. Once saved, everything that names Skills is asked again.
 */
export function RenameSkill({ dialog }: { readonly dialog: DialogState<SkillToRename> }) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const refresh = useRefreshSkills();
  const skill = dialog.subject;
  const [newName, setNewName] = useState(skill.name);
  const [problem, setProblem] = useState<string>();

  const rename = useDialogMutation(dialog, {
    mutationFn: (renamed: string) => api.updateSkill(skill.id, { name: renamed }),
    onSuccess: () => refresh(),
  });

  const save = () => {
    const why = skillNameProblem(newName, t);

    setProblem(why);

    // Stryker disable next-line MethodExpression: the client's SkillName schema trims the name as it sends it
    if (!why) rename.mutate(newName.trim());
  };

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('common.renameName', { name: skill.name })}
      description={t('common.renameSkillDescription')}
      pending={rename.isPending}
      actions={
        <>
          <Button variant="text" disabled={rename.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={rename.isPending} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <TextField
        label={t('common.name')}
        value={newName}
        onChange={(e) => {
          setNewName(e.target.value);
          setProblem(undefined);
          rename.reset();
        }}
        maxLength={MAX_SKILL_NAME}
        required
        error={problem ?? (rename.error ? errorText(rename.error) : undefined)}
      />
    </Dialog>
  );
}
