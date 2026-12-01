import type { DocumentKind, Persona, VersionSummary } from '@roundtable/contract';

/** Each kind of Document's name, as the user reads it: the one place the web app spells them. */
export const documentKindName: Readonly<Record<DocumentKind, string>> = {
  resume: 'Resume',
  'cover-letter': 'Cover letter',
};

/**
 * A Version's name, as the user reads it wherever one is named: its Document's kind and number
 * ("Resume v3"), then its label after a dash when it has one ("Resume v3 – Final").
 */
export const versionName = ({
  kind,
  number,
  label,
}: Pick<VersionSummary, 'kind' | 'number' | 'label'>) =>
  `${documentKindName[kind]} v${number}${label === null ? '' : ` – ${label}`}`;

/**
 * A Version's full name, as its own page heads it and other pages link to it: its name, then its
 * Persona's after a dot ("Resume v3 · Backend focus").
 */
export const versionTitle = (
  version: Pick<VersionSummary, 'kind' | 'number' | 'label'>,
  persona: Pick<Persona, 'name'>,
) => `${versionName(version)} · ${persona.name}`;
