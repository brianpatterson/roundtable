import { useTranslation } from 'react-i18next';
import type { Persona, Version } from '@roundtable/contract';
import { BackLink } from '../../design-system';
import { useDocumentNames } from './documents';

/** The way back to the Personas page, from a page below it whose Persona or Document isn't known. */
export function BackToPersonas() {
  const { t } = useTranslation('personas');

  return <BackLink to="/personas">{t('common.backToPersonas')}</BackLink>;
}

/** The way back to the Skills page, from a Skill's page. */
export function BackToSkills() {
  const { t } = useTranslation('personas');

  return <BackLink to="/skills">{t('common.backToSkills')}</BackLink>;
}

/** The way back to a Persona's page, from its Document. */
export function BackToPersona({ persona }: { readonly persona: Pick<Persona, 'id' | 'name'> }) {
  const { t } = useTranslation('personas');

  return (
    <BackLink to="/personas/$personaId" params={{ personaId: persona.id }}>
      {t('common.backTo', { name: persona.name })}
    </BackLink>
  );
}

/** The way back to a Version's Document. */
export function BackToDocument({
  version,
}: {
  readonly version: Pick<Version, 'personaId' | 'kind'>;
}) {
  const { t } = useTranslation('personas');
  const names = useDocumentNames();

  return (
    <BackLink
      to="/personas/$personaId/documents/$kind"
      params={{ personaId: version.personaId, kind: version.kind }}
    >
      {t('common.backTo', { name: names.kind(version.kind) })}
    </BackLink>
  );
}
