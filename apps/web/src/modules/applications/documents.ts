import type { DocumentKind } from '@roundtable/contract';
import { documentKindName } from '../personas';

/** What a Fork is named by: its kind of Document and the number of the Version it came from. */
interface ForkNaming {
  readonly kind: DocumentKind;
  readonly versionNumber: number;
}

/**
 * A Fork's name (GLOSSARY.md), as the user reads it wherever one is named: its Document's kind,
 * then the Version it was tailored from ("Resume, tailored from v3"). The one place it's spelled.
 */
export const forkName = ({ kind, versionNumber }: ForkNaming) =>
  `${documentKindName[kind]}, tailored from v${versionNumber}`;

/**
 * A Comparison of a Fork with the Version it came from, as its page heads it: the Version, then
 * the Fork ("Resume v3 → tailored").
 */
export const forkComparisonTitle = ({ kind, versionNumber }: ForkNaming) =>
  `${documentKindName[kind]} v${versionNumber} → tailored`;
