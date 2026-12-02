import { ApplicationNotFound, ForkNotFound, Unauthorized } from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';

/** Whether a failed request was the API answering with the error `cause`. */
const causedBy =
  <T>(cause: new (...args: never[]) => T) =>
  (error: Error) =>
    error instanceof ApiError && error.cause instanceof cause;

export const isApplicationNotFound = causedBy(ApplicationNotFound);

export const isForkNotFound = causedBy(ForkNotFound);

// The shell signs the user out on Unauthorized: it's never the page's to report.
export const isUnauthorized = causedBy(Unauthorized);
