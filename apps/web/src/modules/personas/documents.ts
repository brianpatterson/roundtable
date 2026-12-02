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
 * A Comparison of two Versions of one Document, as its page heads it: the Document, then the older
 * Version's number and the newer's ("Resume v2 → v3").
 */
export const versionsComparisonTitle = (
  before: Pick<VersionSummary, 'kind' | 'number'>,
  after: Pick<VersionSummary, 'number'>,
) => `${documentKindName[before.kind]} v${before.number} → v${after.number}`;

/** A Comparison of a Version with its Document's draft, as its page heads it ("Resume v3 → draft"). */
export const draftComparisonTitle = (version: Pick<VersionSummary, 'kind' | 'number'>) =>
  `${documentKindName[version.kind]} v${version.number} → draft`;

/**
 * A Version's full name, as its own page heads it and other pages link to it: its name, then its
 * Persona's after a dot ("Resume v3 · Backend focus").
 */
export const versionTitle = (
  version: Pick<VersionSummary, 'kind' | 'number' | 'label'>,
  persona: Pick<Persona, 'name'>,
) => `${versionName(version)} · ${persona.name}`;
