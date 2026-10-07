import { Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';
import type { AuthenticatedRequest } from './auth.types';

/**
 * Enforces @Roles. Runs after JwtAuthGuard, so `request.user` is the freshly
 * loaded database role rather than anything the client supplied.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const allowed = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // No @Roles means "any authenticated user"; JwtAuthGuard already ran.
    if (allowed === undefined || allowed.length === 0) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (user === undefined || !allowed.includes(user.role)) {
      throw AppException.forbidden('You do not have permission to perform this action');
    }

    return true;
  }
}
