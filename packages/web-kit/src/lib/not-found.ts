import { notFound } from 'next/navigation';

import { ApiError } from './api-error';

/**
 * A 404 from the API is a 404 here.
 *
 * 403 is folded in on purpose. It is how the API answers an employee reaching
 * for another branch's record, and rendering "forbidden" would confirm that the
 * id exists somewhere - which is precisely what branch isolation is for.
 */
export function rethrowAsNotFound(error: unknown): never {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) notFound();
  throw error;
}
