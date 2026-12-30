import {
  ApplicationSent,
  DraftChanged,
  ForkSent,
  LosesOwnItems,
  PersonaNotFound,
  VersionNotFound,
} from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';
import { causedBy } from '../../shared/api-errors';

/**
 * What a refused change would make unavailable, when the API answered `LosesOwnItems`: the user's
 * own subskills and Exercises, which the dialog that asks to confirm names. Undefined otherwise.
 */
export const lostItems = (error: Error) =>
  error instanceof ApiError && error.cause instanceof LosesOwnItems ? error.cause : undefined;

export const isPersonaNotFound = causedBy(PersonaNotFound);

export const isDraftChanged = causedBy(DraftChanged);

export const isVersionNotFound = causedBy(VersionNotFound);

const isForkSent = causedBy(ForkSent);

const isApplicationSent = causedBy(ApplicationSent);

/** Whether a Fork's save was refused because it, or its Application, was sent: it never will be. */
export const isForkLocked = (error: Error) => isForkSent(error) || isApplicationSent(error);
