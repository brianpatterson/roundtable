import {
  ApplicationSent,
  DraftChanged,
  ForkSent,
  PersonaNotFound,
  Unauthorized,
  VersionNotFound,
} from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';

/** Whether a failed request was the API answering with the error `cause`. */
const causedBy =
  <T>(cause: new (...args: never[]) => T) =>
  (error: Error) =>
    error instanceof ApiError && error.cause instanceof cause;

export const isPersonaNotFound = causedBy(PersonaNotFound);

export const isDraftChanged = causedBy(DraftChanged);

export const isVersionNotFound = causedBy(VersionNotFound);

const isForkSent = causedBy(ForkSent);

const isApplicationSent = causedBy(ApplicationSent);

/** Whether a Fork's save was refused because it, or its Application, was sent: it never will be. */
export const isForkLocked = (error: Error) => isForkSent(error) || isApplicationSent(error);

// The shell signs the user out on Unauthorized: it's never the page's to report.
export const isUnauthorized = causedBy(Unauthorized);
