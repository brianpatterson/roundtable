import { ApplicationNotFound, ForkNotFound } from '@roundtable/contract';
import { causedBy } from '../../shared/api-errors';

export { isUnauthorized } from '../../shared/api-errors';

export const isApplicationNotFound = causedBy(ApplicationNotFound);

export const isForkNotFound = causedBy(ForkNotFound);
