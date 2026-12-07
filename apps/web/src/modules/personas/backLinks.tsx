import { useTranslation } from 'react-i18next';
import type { Persona, Version } from '@roundtable/contract';
import { Link } from '../../design-system';
import { useDocumentNames } from './documents';

/** The way back to the Personas page, from a page below it whose Persona or Document isn't known. */
export function BackToPersonas() {
  const { t } = useTranslation('personas');

  // Exact, or the router would mark it as the current page on every page below /personas.
  return (
    <Link to="/personas" activeOptions={{ exact: true }}>
      {t('common.backToPersonas')}
    </Link>
  );
}

/** The way back to a Persona's page, from its Document. */
export function BackToPersona({ persona }: { readonly persona: Pick<Persona, 'id' | 'name'> }) {
  const { t } = useTranslation('personas');

  return (
    <Link
      to="/personas/$personaId"
      params={{ personaId: persona.id }}
      // Exact, or the router would mark it current on the Document, under the Persona's path.
      activeOptions={{ exact: true }}
    >
      {t('common.backTo', { name: persona.name })}
    </Link>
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
    <Link
      to="/personas/$personaId/documents/$kind"
      params={{ personaId: version.personaId, kind: version.kind }}
      // Exact, or the router would mark it current on the draft's Comparison, under the Document's path.
      activeOptions={{ exact: true }}
    >
      {t('common.backTo', { name: names.kind(version.kind) })}
    </Link>
  );
}
