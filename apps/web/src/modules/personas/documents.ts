import type { DocumentKind, Persona } from '@roundtable/contract';
import type { TFunction } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

// The names of Documents, Versions and Forks: the one place the web app builds them, from
// personas' catalog. Every component, in this module or another, reads them through
// `useDocumentNames()`, passing domain values (a kind, numbers), never a name already translated.

/** What a Version is named by: its Document's kind, its number and its label, if it has one. */
interface VersionNaming {
  readonly kind: DocumentKind;
  readonly number: number;
  readonly label: string | null;
}

/** What a Fork is named by: its Document's kind and the number of the Version it came from. */
interface ForkNaming {
  readonly kind: DocumentKind;
  readonly versionNumber: number;
}

type T = TFunction<'personas'>;

const kindName = (kind: DocumentKind, t: T) => t(`documentKind.${kind}`);

const versionName = ({ kind, number, label }: VersionNaming, t: T) =>
  label === null
    ? t('documents.versionName', { kind: kindName(kind, t), number })
    : t('documents.versionNameLabelled', { kind: kindName(kind, t), number, label });

const names = (t: T) => ({
  /** A kind of Document's name, as the user reads it on its own ("Resume"). */
  kind: (kind: DocumentKind) => kindName(kind, t),

  /** A kind of Document's name in the middle of a sentence ("resume"). */
  kindInSentence: (kind: DocumentKind) => t(`documentKindInSentence.${kind}`),

  /**
   * A Version's name, wherever one is named: its Document's kind and number ("Resume v3"), then
   * its label after a dash when it has one ("Resume v3 – Final").
   */
  version: (version: VersionNaming) => versionName(version, t),

  /**
   * A Version's full name, as its own page heads it and other pages link to it: its name, then its
   * Persona's after a dot ("Resume v3 · Backend focus").
   */
  versionTitle: (version: VersionNaming, persona: Pick<Persona, 'name'>) =>
    t('documents.versionTitle', { version: versionName(version, t), persona: persona.name }),

  /**
   * A Comparison of two Versions of one Document, as its page heads it: the Document, then the
   * older Version's number and the newer's ("Resume v2 → v3").
   */
  versionsComparisonTitle: (
    before: Pick<VersionNaming, 'kind' | 'number'>,
    after: Pick<VersionNaming, 'number'>,
  ) =>
    t('documents.versionsComparisonTitle', {
      kind: kindName(before.kind, t),
      before: before.number,
      after: after.number,
    }),

  /** A Comparison of a Version with its Document's draft, as its page heads it ("Resume v3 → draft"). */
  draftComparisonTitle: ({ kind, number }: Pick<VersionNaming, 'kind' | 'number'>) =>
    t('documents.draftComparisonTitle', { kind: kindName(kind, t), number }),

  /**
   * A Fork's name (GLOSSARY.md), wherever one is named: its Document's kind, then the Version it
   * was tailored from ("Resume, tailored from v3").
   */
  fork: ({ kind, versionNumber }: ForkNaming) =>
    t('documents.forkName', { kind: kindName(kind, t), number: versionNumber }),

  /**
   * A Comparison of a Fork with the Version it came from, as its page heads it: the Version, then
   * the Fork ("Resume v3 → tailored").
   */
  forkComparisonTitle: ({ kind, versionNumber }: ForkNaming) =>
    t('documents.forkComparisonTitle', { kind: kindName(kind, t), number: versionNumber }),
});

/** Every name of a Document, a Version or a Fork, in personas' words, for a component. */
export function useDocumentNames(): ReturnType<typeof names> {
  const { t } = useTranslation('personas');

  return useMemo(() => names(t), [t]);
}
