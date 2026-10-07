import { ERROR_CODES, isBranchStaffRole } from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import type { RequestUser } from './auth.types';

/**
 * Branch isolation.
 *
 * Branch staff - `employee` and `branch_manager` - may only ever touch their own
 * branch. Admins are unrestricted. Customers and drivers are not branch staff, so
 * they have no branch authority at all: their access to a branch's data is
 * governed by the customer- or driver-facing rules of the resource itself, never
 * by these helpers.
 *
 * The branch these read is `RequestUser.branchId`, which JwtAuthGuard reloads from
 * the database on every request. Nothing a client sends can change it, which is
 * why passing a foreign `branchId` in a query, a body or a path is a 403 here
 * rather than a widened result set.
 *
 * A `branch_manager` is not more privileged than an `employee` *here*. The extra
 * authority it carries is over the branch's own configuration - staff, settings,
 * statistics - and that is expressed with `@Roles('branch_manager', 'admin')` on
 * the endpoints concerned, not by loosening isolation.
 */

/** The scoping decision for one request, before any resource is touched. */
function pinnedBranch(user: RequestUser): string {
  if (!isBranchStaffRole(user.role) || user.branchId === null) {
    throw AppException.forbidden('You do not have permission to perform this action');
  }
  return user.branchId;
}

/** Throws unless `user` may act on `branchId`. */
export function assertBranchAccess(user: RequestUser, branchId: string): void {
  if (user.role === 'admin') return;

  if (pinnedBranch(user) !== branchId) {
    throw new AppException(
      ERROR_CODES.BRANCH_SCOPE_VIOLATION,
      403,
      'This record belongs to another branch',
    );
  }
}

/**
 * The branch filter to merge into a staff query.
 *
 * Returns `{}` for admins (all branches) and a pinned `branchId` for branch staff,
 * so a list endpoint cannot leak another branch's rows by omission.
 */
export function branchFilterFor(user: RequestUser): { branchId?: string } {
  if (user.role === 'admin') return {};

  return { branchId: pinnedBranch(user) };
}

/**
 * Resolves the branch a staff request should act on.
 *
 * Branch staff may omit the branch (their own is used) or name their own; naming
 * any other branch is a scope violation. An admin must name one explicitly,
 * because there is no sensible default.
 */
export function resolveBranchId(user: RequestUser, requested?: string | null): string {
  if (user.role === 'admin') {
    if (!requested) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'branchId is required');
    }
    return requested;
  }

  const own = pinnedBranch(user);

  if (requested && requested !== own) {
    throw new AppException(
      ERROR_CODES.BRANCH_SCOPE_VIOLATION,
      403,
      'This record belongs to another branch',
    );
  }

  return own;
}

/**
 * The branch an admin-or-staff request is *reporting* on.
 *
 * Differs from `resolveBranchId` in one way only: an admin may legitimately omit
 * the branch to mean "every branch", which aggregation endpoints support and
 * mutation endpoints must not. Branch staff are pinned exactly as before.
 */
export function resolveReportBranchId(user: RequestUser, requested?: string | null): string | null {
  if (user.role === 'admin') return requested ?? null;
  return resolveBranchId(user, requested);
}
