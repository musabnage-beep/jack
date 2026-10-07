import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@prisma/client';

import type { AuthenticatedRequest, RequestDriver, RequestUser } from './auth.types';

export const IS_PUBLIC_KEY = 'auth:public';
export const ROLES_KEY = 'auth:roles';

/**
 * Opts an endpoint out of authentication.
 *
 * Authentication is on by default for every route; this decorator is the only
 * way to open one up, so a new controller is never accidentally unprotected.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/** Restricts an endpoint to the listed roles. */
export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

/** Injects the authenticated principal resolved by JwtAuthGuard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (request.user === undefined) {
      // Only reachable if a route is marked @Public but still asks for a user.
      throw new Error('@CurrentUser() used on a route that is not authenticated');
    }

    return request.user;
  },
);

/**
 * Injects the courier record behind a driver's session.
 *
 * This decorator is the reason no driver endpoint has to think about ownership.
 * A handler asks for the driver and is handed the one the guard looked up, so
 * there is no path by which a courier id arrives from a body, a query or a URL -
 * the parameter simply does not exist for a client to fill in.
 *
 * It throws rather than returning null on a non-driver, because reaching here
 * without one means a route was decorated with `@CurrentDriver()` and not with
 * `@Roles('driver')`. That is a wiring mistake, and failing loudly in
 * development is better than quietly serving an empty list in production.
 */
export const CurrentDriver = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestDriver => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const driver = request.user?.driver;

    if (driver === undefined || driver === null) {
      throw new Error('@CurrentDriver() used on a route that is not restricted to drivers');
    }

    return driver;
  },
);
