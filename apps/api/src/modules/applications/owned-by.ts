// The filter every query on an Application uses: its id and its user, so a missing Application and
// another user's are the same `ApplicationNotFound`. Only this module's files use it.
import { and, eq } from 'drizzle-orm';
import { applications } from './schema.js';

/** User `userId`'s Application `id`. */
export const ownedBy = (userId: string, id: string) =>
  and(eq(applications.id, id), eq(applications.userId, userId));
