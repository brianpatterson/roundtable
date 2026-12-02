import {
  ApplicationSent,
  DraftChanged,
  ForkSent,
  PersonaNotFound,
  VersionNotFound,
} from '@roundtable/contract';
import { causedBy } from '../../shared/api-errors';

export { isUnauthorized } from '../../shared/api-errors';

export const isPersonaNotFound = causedBy(PersonaNotFound);

export const isDraftChanged = causedBy(DraftChanged);

export const isVersionNotFound = causedBy(VersionNotFound);

const isForkSent = causedBy(ForkSent);

const isApplicationSent = causedBy(ApplicationSent);

/** Whether a Fork's save was refused because it, or its Application, was sent: it never will be. */
export const isForkLocked = (error: Error) => isForkSent(error) || isApplicationSent(error);
