import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@jack/contracts';

import { AppException } from '../../common/errors/app.exception';
import {
  assertBranchAccess,
  branchFilterFor,
  resolveBranchId,
  resolveReportBranchId,
} from '../branch-scope';
import type { RequestUser } from '../auth.types';

const ABHA = 'branch-abha';
const JAZAN = 'branch-jazan';

const admin: RequestUser = {
  id: 'u1',
  role: 'admin',
  branchId: null,
  driver: null,
  sessionId: 's1',
};
const employee: RequestUser = {
  id: 'u2',
  role: 'employee',
  branchId: ABHA,
  driver: null,
  sessionId: 's2',
};
const customer: RequestUser = {
  id: 'u3',
  role: 'customer',
  branchId: null,
  driver: null,
  sessionId: 's3',
};
/** A misconfigured staff account must fail closed, not fall back to "any branch". */
const unassigned: RequestUser = {
  id: 'u4',
  role: 'employee',
  branchId: null,
  driver: null,
  sessionId: 's4',
};

/** A branch manager of Abha. Scoped exactly as an employee is by these helpers. */
const manager: RequestUser = {
  id: 'u6',
  role: 'branch_manager',
  branchId: ABHA,
  driver: null,
  sessionId: 's6',
};

/**
 * A branch manager whose branch went missing. The database forbids this row
 * (`users_branch_scope_matches_role`), but the helpers must still fail closed
 * rather than read null as "unscoped".
 */
const unassignedManager: RequestUser = {
  id: 'u7',
  role: 'branch_manager',
  branchId: null,
  driver: null,
  sessionId: 's7',
};

/**
 * A driver who belongs to Abha. `branchId` stays null on the principal itself
 * precisely so these helpers cannot mistake them for staff there.
 */
const driver: RequestUser = {
  id: 'u5',
  role: 'driver',
  branchId: null,
  driver: { id: 'c1', branchId: ABHA, availability: 'online' },
  sessionId: 's5',
};

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as AppException).code;
  }
  throw new Error('expected the call to throw');
}

describe('assertBranchAccess', () => {
  it('lets an admin act on any branch', () => {
    expect(() => assertBranchAccess(admin, JAZAN)).not.toThrow();
  });

  it('lets an employee act on their own branch', () => {
    expect(() => assertBranchAccess(employee, ABHA)).not.toThrow();
  });

  it('blocks an employee from another branch', () => {
    expect(codeOf(() => assertBranchAccess(employee, JAZAN))).toBe(
      ERROR_CODES.BRANCH_SCOPE_VIOLATION,
    );
  });

  it('blocks a customer outright', () => {
    expect(codeOf(() => assertBranchAccess(customer, ABHA))).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('blocks an employee with no branch assigned', () => {
    expect(codeOf(() => assertBranchAccess(unassigned, ABHA))).toBe(ERROR_CODES.FORBIDDEN);
  });

  /**
   * The safety argument for adding `driver` to `UserRole` in one test.
   *
   * These three helpers are the only places in the API that grant authority over
   * a branch, and each of them asks whether the role is `employee` rather than
   * whether it is "not a customer". A driver who works out of Abha is therefore
   * refused Abha exactly as firmly as a stranger is - which is the intent, since
   * a driver carries orders and does not administer the store they carry for.
   */
  it('blocks a driver from their own branch, not just from other branches', () => {
    expect(codeOf(() => assertBranchAccess(driver, ABHA))).toBe(ERROR_CODES.FORBIDDEN);
    expect(codeOf(() => assertBranchAccess(driver, JAZAN))).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('lets a branch manager act on their own branch', () => {
    expect(() => assertBranchAccess(manager, ABHA)).not.toThrow();
  });

  /**
   * The load-bearing test for multi-branch isolation.
   *
   * A branch manager holds the most authority of any branch-scoped role, so if
   * elevation were going to leak across branches anywhere it would leak here. It
   * does not: `branch_manager` is on `BRANCH_STAFF_ROLES` and not on the admin
   * path, so naming another branch is refused with the same code an employee
   * gets, and for the same reason.
   */
  it('blocks a branch manager from another branch as firmly as an employee', () => {
    expect(codeOf(() => assertBranchAccess(manager, JAZAN))).toBe(
      ERROR_CODES.BRANCH_SCOPE_VIOLATION,
    );
  });

  it('blocks a branch manager with no branch assigned', () => {
    expect(codeOf(() => assertBranchAccess(unassignedManager, ABHA))).toBe(ERROR_CODES.FORBIDDEN);
  });
});

describe('branchFilterFor', () => {
  it('does not restrict an admin', () => {
    expect(branchFilterFor(admin)).toEqual({});
  });

  it('pins an employee to their branch so a list cannot leak by omission', () => {
    expect(branchFilterFor(employee)).toEqual({ branchId: ABHA });
  });

  it('refuses a customer', () => {
    expect(() => branchFilterFor(customer)).toThrow(AppException);
  });

  it('refuses a driver, so no list built on this helper can widen to them', () => {
    expect(() => branchFilterFor(driver)).toThrow(AppException);
  });

  it('pins a branch manager to their branch, exactly as it pins an employee', () => {
    expect(branchFilterFor(manager)).toEqual({ branchId: ABHA });
  });
});

describe('resolveBranchId', () => {
  it('requires an admin to name a branch explicitly', () => {
    expect(codeOf(() => resolveBranchId(admin))).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(resolveBranchId(admin, JAZAN)).toBe(JAZAN);
  });

  it('defaults an employee to their own branch', () => {
    expect(resolveBranchId(employee)).toBe(ABHA);
    expect(resolveBranchId(employee, ABHA)).toBe(ABHA);
  });

  it('rejects an employee naming another branch', () => {
    expect(codeOf(() => resolveBranchId(employee, JAZAN))).toBe(ERROR_CODES.BRANCH_SCOPE_VIOLATION);
  });

  /**
   * `branchId` tampering, stated as plainly as it can be.
   *
   * Every branch-scoped endpoint that takes a `branchId` from a query, a body or
   * a path runs it through one of these three helpers, and each of them compares
   * it against `RequestUser.branchId` - which `JwtAuthGuard` reloads from the
   * database on every request and never reads from the token. So editing the id
   * in a URL, a request body or a decoded JWT changes nothing that is consulted.
   */
  it('refuses a branch manager naming another branch', () => {
    expect(resolveBranchId(manager)).toBe(ABHA);
    expect(resolveBranchId(manager, ABHA)).toBe(ABHA);
    expect(codeOf(() => resolveBranchId(manager, JAZAN))).toBe(ERROR_CODES.BRANCH_SCOPE_VIOLATION);
  });
});

describe('resolveReportBranchId', () => {
  it('reads an admin omitting the branch as "every branch"', () => {
    expect(resolveReportBranchId(admin)).toBeNull();
    expect(resolveReportBranchId(admin, JAZAN)).toBe(JAZAN);
  });

  /**
   * The difference from `resolveBranchId` applies to admins only. Branch staff
   * omitting the branch still get their own, never the cross-branch view, so a
   * report endpoint cannot become the one place isolation is looser.
   */
  it('still pins branch staff, including when they omit the branch', () => {
    expect(resolveReportBranchId(employee)).toBe(ABHA);
    expect(resolveReportBranchId(manager)).toBe(ABHA);
    expect(codeOf(() => resolveReportBranchId(manager, JAZAN))).toBe(
      ERROR_CODES.BRANCH_SCOPE_VIOLATION,
    );
  });

  it('refuses a customer and a driver', () => {
    expect(codeOf(() => resolveReportBranchId(customer))).toBe(ERROR_CODES.FORBIDDEN);
    expect(codeOf(() => resolveReportBranchId(driver))).toBe(ERROR_CODES.FORBIDDEN);
  });
});
