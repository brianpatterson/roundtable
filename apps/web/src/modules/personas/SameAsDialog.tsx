import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { SubskillNode } from '@roundtable/contract';
import { Alert, Button, Dialog, Select } from '../../design-system';
import { api } from '../../shared/api';
import { useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { useRefreshSkills } from './queries';

/** What "Same as…" is opened about: one of the user's own Skills or subskills, and its choices. */
export interface SameAsSubject {
  /** The user's own Skill's id, and its name. */
  readonly id: string;
  readonly name: string;
  /** Whether it's a subskill, which matches only an inherited subskill of the same Skill. */
  readonly subskill: boolean;
  /** The available inherited ones none of the user's stands for, in the tree's order: never empty. */
  readonly options: readonly SubskillNode[];
}

/**
 * "Same as…" (ADR-0138's Matching): says which inherited Skill one of the user's own stands for,
 * picked from a menu, and Save. A failure shows in the dialog. Once saved, everything that names
 * Skills is asked again, and focus goes to `heading` when the dialog closes, since the button that
 * opened it is gone by then; Cancel and Escape give it back to that button.
 */
export function SameAs({
  dialog,
  heading,
}: {
  readonly dialog: DialogState<SameAsSubject>;
  readonly heading: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const refresh = useRefreshSkills();
  const subject = dialog.subject;
  // Stryker disable next-line OptionalChaining: the page opens it only with at least one option
  const [choice, setChoice] = useState(subject.options[0]?.id ?? '');

  // Once saved, focus goes to the heading as the dialog closes; until then, back to its opener.
  const [saved, setSaved] = useState(false);

  const save = useDialogMutation(dialog, {
    mutationFn: (standsFor: string) => api.updateSkill(subject.id, { standsFor }),
    onSuccess: async () => {
      await refresh();
      setSaved(true);
    },
  });

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('common.sameAsName', { name: subject.name })}
      description={
        subject.subskill
          ? t('sameAsDialog.subskillDescription', { name: subject.name })
          : t('sameAsDialog.skillDescription', { name: subject.name })
      }
      pending={save.isPending}
      returnFocusTo={saved ? heading : undefined}
      actions={
        <>
          <Button variant="text" disabled={save.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate(choice)}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Select
        label={subject.subskill ? t('sameAsDialog.subskill') : t('sameAsDialog.skill')}
        value={choice}
        onValueChange={(next) => {
          setChoice(next);
          save.reset();
        }}
        options={subject.options.map((option) => ({ value: option.id, label: option.name }))}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </Dialog>
  );
}
