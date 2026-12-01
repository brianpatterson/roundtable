import { DraftChanged, PersonaNotFound, Unauthorized, VersionNotFound } from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';

/** Whether a failed request was the API answering with the error `cause`. */
const causedBy =
  <T>(cause: new (...args: never[]) => T) =>
  (error: Error) =>
    error instanceof ApiError && error.cause instanceof cause;

export const isPersonaNotFound = causedBy(PersonaNotFound);

export const isDraftChanged = causedBy(DraftChanged);

export const isVersionNotFound = causedBy(VersionNotFound);

// The shell signs the user out on Unauthorized: it's never the page's to report.
export const isUnauthorized = causedBy(Unauthorized);
