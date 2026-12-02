import { Unauthorized } from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';

/** Whether a failed request was the API answering with the error `cause`. */
export const causedBy =
  <T>(cause: new (...args: never[]) => T) =>
  (error: Error) =>
    error instanceof ApiError && error.cause instanceof cause;

// The shell signs the user out on Unauthorized: it's never a module's page to report.
export const isUnauthorized = causedBy(Unauthorized);
