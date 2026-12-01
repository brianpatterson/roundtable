import type { DocumentKind } from '@roundtable/contract';

/** Each kind of Document's name, as the user reads it: the one place the web app spells them. */
export const documentKindName: Readonly<Record<DocumentKind, string>> = {
  resume: 'Resume',
  'cover-letter': 'Cover letter',
};
