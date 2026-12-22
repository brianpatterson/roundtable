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

/** What an exported file is named by: the account's name, its Document's kind, and the company. */
interface FileNaming {
  /** The signed-in account's name (identity's `useAccountName()`). */
  readonly account: string;
  readonly kind: DocumentKind;
  /** The Application's company, on a Fork's page; a Version's page doesn't know one. */
  readonly company?: string;
}

/** The most characters (code points) a part of a file name keeps. */
const MAX_FILE_NAME_PART = 60;

// Characters no file system takes (Windows' set, which includes the others').
const ILLEGAL = new Set('/\\:*?"<>|');

/** Whether `char` can't be in a file name: an illegal character, or a control one (U+0000–U+001F, U+007F). */
const illegal = (char: string) => {
  const code = char.codePointAt(0) ?? 0;

  return ILLEGAL.has(char) || code < 0x20 || code === 0x7f;
};

// Names Windows keeps for devices, whatever their case: a file can't be named one.
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const trimEnds = (part: string) => part.replace(/^[.\s]+|[.\s]+$/g, '');

/** One part of a file name, safe on every system, or "" when nothing of it is left. */
function safePart(part: string): string {
  const legal = Array.from(part, (char) => (illegal(char) ? '-' : char)).join('');
  const cleaned = trimEnds(legal.replace(/\s+/g, ' '));

  // Code points, so an emoji at the cut is kept or left out whole.
  return trimEnds(Array.from(cleaned).slice(0, MAX_FILE_NAME_PART).join(''));
}

/**
 * A file name from its parts, joined with " - ", then `.` and `extension`. In each part, a
 * character illegal in a file name or a control character becomes `-`, whitespace one space, and
 * leading and trailing dots and spaces go; then it's cut to 60 characters. An empty part is left
 * out. A name Windows reserves (`CON`, `LPT1`…) gets a `-` after it.
 */
export function safeFileName(parts: readonly string[], extension: string): string {
  const name = parts
    .flatMap((part) => {
      const safe = safePart(part);

      return safe === '' ? [] : [safe];
    })
    .join(' - ');

  return `${RESERVED.test(name) ? `${name}-` : name}.${extension}`;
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

  /**
   * An exported file's name: the account's name, the kind, and the company when there is one,
   * made safe (`safeFileName`), then the extension ("Jane Doe - Resume - Acme.docx"). Never the
   * Persona's name, which is the user's own label.
   */
  fileName: ({ account, kind, company }: FileNaming, extension: string) =>
    safeFileName([account, kindName(kind, t), company ?? ''], extension),
});

/** Every name of a Document, a Version or a Fork, in personas' words, for a component. */
export function useDocumentNames(): ReturnType<typeof names> {
  const { t } = useTranslation('personas');

  return useMemo(() => names(t), [t]);
}
