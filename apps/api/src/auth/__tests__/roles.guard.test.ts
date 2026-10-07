import { describe, expect, it } from 'vitest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@prisma/client';

import { AppException } from '../../common/errors/app.exception';
import { Public, Roles } from '../decorators';
import { RolesGuard } from '../roles.guard';
import type { AuthenticatedRequest, RequestUser } from '../auth.types';

const customer: RequestUser = {
  id: 'u1',
  role: 'customer',
  branchId: null,
  driver: null,
  sessionId: 's1',
};
const employee: RequestUser = {
  id: 'u2',
  role: 'employee',
  branchId: 'b1',
  driver: null,
  sessionId: 's2',
};
const admin: RequestUser = {
  id: 'u3',
  role: 'admin',
  branchId: null,
  driver: null,
  sessionId: 's3',
};
const driver: RequestUser = {
  id: 'u4',
  role: 'driver',
  branchId: null,
  driver: { id: 'c1', branchId: 'b1', availability: 'online' },
  sessionId: 's4',
};

/**
 * Builds a real ExecutionContext over a class whose handler carries the actual
 * decorators, so the test exercises the metadata plumbing rather than a stub.
 */
function contextFor(handler: () => void, user?: RequestUser): ExecutionContext {
  const request: AuthenticatedRequest = { headers: {}, ...(user ? { user } : {}) };

  return {
    getHandler: () => handler,
    getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function guard(): RolesGuard {
  return new RolesGuard(new Reflector());
}

/* Handlers carrying the decorators under test. They take `this: void` because
 * the guard only ever receives them as bare references and never invokes them. */
class Routes {
  @Roles('admin')
  adminOnly(this: void): void {}

  @Roles('employee', 'admin')
  staffOnly(this: void): void {}

  authenticatedOnly(this: void): void {}

  @Public()
  open(this: void): void {}
}

const routes = new Routes();

describe('RolesGuard', () => {
  it('lets a listed role through', () => {
    expect(guard().canActivate(contextFor(routes.adminOnly, admin))).toBe(true);
    expect(guard().canActivate(contextFor(routes.staffOnly, employee))).toBe(true);
    expect(guard().canActivate(contextFor(routes.staffOnly, admin))).toBe(true);
  });

  it('stops a customer reaching an employee route', () => {
    expect(() => guard().canActivate(contextFor(routes.staffOnly, customer))).toThrow(AppException);
  });

  it('stops an employee reaching an admin-only route', () => {
    expect(() => guard().canActivate(contextFor(routes.adminOnly, employee))).toThrow(AppException);
  });

  /**
   * A driver holds a perfectly valid session, so the only thing standing between
   * them and `/orders/manage` or an admin route is this guard reading a role it
   * was never given. Asserted here as well as in the live harness because a unit
   * test fails on the developer's machine rather than in staging.
   */
  it('stops a driver reaching an employee route', () => {
    expect(() => guard().canActivate(contextFor(routes.staffOnly, driver))).toThrow(AppException);
  });

  it('stops a driver reaching an admin route', () => {
    expect(() => guard().canActivate(contextFor(routes.adminOnly, driver))).toThrow(AppException);
  });

  it('answers 403 rather than 401 for a wrong role', () => {
    try {
      guard().canActivate(contextFor(routes.adminOnly, customer));
      expect.unreachable('expected the guard to throw');
    } catch (error) {
      expect((error as AppException).getStatus()).toBe(403);
    }
  });

  it('fails closed when no user was attached to a role-guarded route', () => {
    expect(() => guard().canActivate(contextFor(routes.adminOnly))).toThrow(AppException);
  });

  it('treats an undecorated route as "any authenticated user"', () => {
    expect(guard().canActivate(contextFor(routes.authenticatedOnly, customer))).toBe(true);
  });

  it('honours @Public without needing a user', () => {
    expect(guard().canActivate(contextFor(routes.open))).toBe(true);
  });

  it('cannot be satisfied by a role the client invents', () => {
    const forged = { ...customer, role: 'superadmin' as UserRole };
    expect(() => guard().canActivate(contextFor(routes.adminOnly, forged))).toThrow(AppException);
  });
});
