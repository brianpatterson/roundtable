import type { DocumentKind, VersionSummary } from '@roundtable/contract';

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
