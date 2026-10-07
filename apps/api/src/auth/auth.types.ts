import type { DriverAvailability, UserRole } from '@prisma/client';

/**
 * The delivery identity behind a `driver` account, resolved from the session.
 *
 * This exists so that no driver endpoint ever has to read a courier id out of a
 * request. `driverId` in a body or a path would be a claim; this is a fact the
 * guard looked up. `branchId` is the courier's branch and is deliberately *not*
 * copied onto `RequestUser.branchId` - see below.
 */
export type RequestDriver = {
  /** The `Courier` row id. This is what `Delivery.courierId` points at. */
  id: string;
  branchId: string;
  availability: DriverAvailability;
};

/**
 * The authenticated principal attached to every request by JwtAuthGuard.
 *
 * It is rebuilt from the database on each request rather than trusted from the
 * JWT, so a suspension, a role change or a revoked session takes effect
 * immediately instead of at the next token expiry.
 */
export type RequestUser = {
  id: string;
  role: UserRole;
  /**
   * Set for employees only. Admins, customers and drivers are not branch-scoped.
   *
   * A driver does have a branch, but it lives on `driver.branchId` rather than
   * here, and that separation is the point: `assertBranchAccess`,
   * `branchFilterFor` and `resolveBranchId` all read this field to decide what
   * branch authority someone has. Filling it in for a driver would hand them an
   * employee's reach over that branch's orders, products and staff.
   */
  branchId: string | null;
  /** Non-null only when `role === 'driver'` and a live courier record backs it. */
  driver: RequestDriver | null;
  sessionId: string;
};

/** Express request carrying the authenticated principal. */
export type AuthenticatedRequest = {
  user?: RequestUser;
  headers: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string | undefined>;
};
