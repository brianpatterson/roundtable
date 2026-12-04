import type { TFunction } from 'i18next';

/**
 * Why a Persona name can't be sent, in plain words: one of only spaces trims to nothing, which the
 * contract's `PersonaName` refuses with a generic message. The field's `maxLength` covers the length.
 */
export function personaNameProblem(value: string, t: TFunction<'personas'>) {
  return value.trim() === '' ? t('common.enterPersonaName') : undefined;
}

/**
 * Why a Skill name can't be sent, in plain words: one of only spaces trims to nothing, which the
 * contract's `SkillName` refuses with a generic message. The field's `maxLength` covers the length.
 */
export function skillNameProblem(value: string, t: TFunction<'personas'>) {
  return value.trim() === '' ? t('common.enterSkillName') : undefined;
}
