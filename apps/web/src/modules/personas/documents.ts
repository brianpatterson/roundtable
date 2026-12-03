import type { DocumentKind, Persona, VersionSummary } from '@roundtable/contract';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

// A Document's and a Version's names: the one place the web app builds them. Each takes personas'
// `t`; other modules use the hooks at the end, which bind it.

type Named = Pick<VersionSummary, 'kind' | 'number' | 'label'>;

/** A kind of Document's name, as the user reads it on its own ("Resume"). */
export const documentKindName = (kind: DocumentKind, t: TFunction<'personas'>) =>
  t(`documentKind.${kind}`);

/** A kind of Document's name in the middle of a sentence ("resume"). */
export const documentKindNameInSentence = (kind: DocumentKind, t: TFunction<'personas'>) =>
  t(`documentKindInSentence.${kind}`);

/**
 * A Version's name, as the user reads it wherever one is named: its Document's kind and number
 * ("Resume v3"), then its label after a dash when it has one ("Resume v3 – Final").
 */
export const versionName = ({ kind, number, label }: Named, t: TFunction<'personas'>) =>
  label === null
    ? t('documents.versionName', { kind: documentKindName(kind, t), number })
    : t('documents.versionNameLabelled', { kind: documentKindName(kind, t), number, label });

/**
 * A Comparison of two Versions of one Document, as its page heads it: the Document, then the older
 * Version's number and the newer's ("Resume v2 → v3").
 */
export const versionsComparisonTitle = (
  before: Pick<VersionSummary, 'kind' | 'number'>,
  after: Pick<VersionSummary, 'number'>,
  t: TFunction<'personas'>,
) =>
  t('documents.versionsComparisonTitle', {
    kind: documentKindName(before.kind, t),
    before: before.number,
    after: after.number,
  });

/** A Comparison of a Version with its Document's draft, as its page heads it ("Resume v3 → draft"). */
export const draftComparisonTitle = (
  version: Pick<VersionSummary, 'kind' | 'number'>,
  t: TFunction<'personas'>,
) =>
  t('documents.draftComparisonTitle', {
    kind: documentKindName(version.kind, t),
    number: version.number,
  });

/**
 * A Version's full name, as its own page heads it and other pages link to it: its name, then its
 * Persona's after a dot ("Resume v3 · Backend focus").
 */
export const versionTitle = (
  version: Named,
  persona: Pick<Persona, 'name'>,
  t: TFunction<'personas'>,
) => t('documents.versionTitle', { version: versionName(version, t), persona: persona.name });

/** `documentKindName` for a component, or another module: "Resume", "Cover letter". */
export function useDocumentKindName(): (kind: DocumentKind) => string {
  const { t } = useTranslation('personas');

  return (kind) => documentKindName(kind, t);
}

/** `documentKindNameInSentence` for a component, or another module: "resume", "cover letter". */
export function useDocumentKindNameInSentence(): (kind: DocumentKind) => string {
  const { t } = useTranslation('personas');

  return (kind) => documentKindNameInSentence(kind, t);
}

/** `versionName` for a component, or another module: "Resume v3", "Resume v3 – Final". */
export function useVersionName(): (version: Named) => string {
  const { t } = useTranslation('personas');

  return (version) => versionName(version, t);
}

/** `versionTitle` for a component, or another module: "Resume v3 · Backend focus". */
export function useVersionTitle(): (version: Named, persona: Pick<Persona, 'name'>) => string {
  const { t } = useTranslation('personas');

  return (version, persona) => versionTitle(version, persona, t);
}
