import { useMutation } from '@tanstack/react-query';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SKILL_NAME, type UpdateSkill } from '@roundtable/contract';
import { Alert, Button, Dialog, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import type { NameToSettle } from './namesToSettle';
import { skillNameProblem } from './names';
import { useRefreshSkills } from './queries';

export interface MatchNamesDialogProps {
  readonly open: boolean;
  /** The name it asks about: the first of `namesToSettle`, or the last one asked while it closes. */
  readonly pair: NameToSettle;
  /** Close: nothing more is sent, and the page's notice says how many are left. */
  readonly onClose: () => void;
  /** Where focus goes when it closes, when that isn't what had focus before it opened. */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}

/**
 * Asks about one name left to settle on a Persona's page (ADR-0138's Matching): "Same skill"
 * matches the user's own Skill (or subskill) to the inherited one of the same name, and "Rename
 * mine" gives theirs the new name in the field, which starts as its name. Once either is saved,
 * everything that names Skills is asked again and the page passes the next `pair`, until none is
 * left and it closes. A failure (a taken name, one matched already) shows here, on the same name.
 */
export function MatchNamesDialog({ open, pair, onClose, returnFocusTo }: MatchNamesDialogProps) {
  const { t } = useTranslation('personas');
  const errorText = useErrorText();
  const refresh = useRefreshSkills();
  // The name typed, for the pair it was typed for: another pair starts again from its own name.
  const [typed, setTyped] = useState({ id: pair.mine.id, name: pair.mine.name });
  const [problem, setProblem] = useState<{ id: string; text: string }>();
  const name = typed.id === pair.mine.id ? typed.name : pair.mine.name;

  const settle = useMutation({
    mutationFn: ({ id, change }: { id: string; change: UpdateSkill }) =>
      api.updateSkill(id, change),
    // Pending until the page has the answer, so it never asks about a pair that's settled.
    onSuccess: () => refresh(),
  });

  const rename = () => {
    const why = skillNameProblem(name, t);

    setProblem(why === undefined ? undefined : { id: pair.mine.id, text: why });

    // Stryker disable next-line MethodExpression: the typed client trims the name as it encodes it
    if (!why) settle.mutate({ id: pair.mine.id, change: { name: name.trim() } });
  };

  const names = { mine: pair.mine.name, inherited: pair.inherited.name };
  const subskill = pair.under !== null;
  const pending = settle.isPending;
  const failed = settle.error && settle.variables?.id === pair.mine.id ? settle.error : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={
        subskill
          ? t('matchNamesDialog.subskillTitle', { ...names, skill: pair.under?.name })
          : t('matchNamesDialog.skillTitle', names)
      }
      description={
        subskill
          ? t('matchNamesDialog.subskillDescription', names)
          : t('matchNamesDialog.skillDescription', names)
      }
      pending={pending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={pending} onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button variant="outlined" disabled={pending} onClick={rename}>
            {t('matchNamesDialog.rename')}
          </Button>
          <Button
            disabled={pending}
            onClick={() =>
              settle.mutate({ id: pair.mine.id, change: { standsFor: pair.inherited.id } })
            }
          >
            {t('matchNamesDialog.same')}
          </Button>
        </>
      }
    >
      <TextField
        label={t('matchNamesDialog.newName')}
        value={name}
        onChange={(e) => {
          setTyped({ id: pair.mine.id, name: e.target.value });
          setProblem(undefined);
          settle.reset();
        }}
        maxLength={MAX_SKILL_NAME}
        required
        error={problem?.id === pair.mine.id ? problem.text : undefined}
      />
      {failed && <Alert tone="error">{errorText(failed)}</Alert>}
    </Dialog>
  );
}
