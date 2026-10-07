import { Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@jack/contracts';
import type { CanActivate, ExecutionContext } from '@nestjs/common';

import { AppException } from '../common/errors/app.exception';
import { PrincipalService } from './principal.service';
import { IS_PUBLIC_KEY } from './decorators';
import type { AuthenticatedRequest } from './auth.types';

/**
 * Authenticates every request unless the route is marked @Public.
 *
 * The JWT is only used to identify the session; role, branch and status are
 * re-read from the database on each request by `PrincipalService`. A suspension,
 * a role change or a revoked session therefore takes effect immediately rather
 * than whenever the access token happens to expire.
 *
 * That resolution lives in a service rather than here because the WebSocket
 * gateway has to reach the identical answer from a handshake, which is not an
 * HTTP request and cannot run a guard. Two copies of "who is this" is exactly
 * how a socket ends up outliving the authority that opened it.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly principals: PrincipalService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = bearerToken(request);

    if (token === null) {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_INVALID, 'Authentication required');
    }

    request.user = await this.principals.resolve(token);

    return true;
  }
}

function bearerToken(request: AuthenticatedRequest): string | null {
  const header = request.headers['authorization'];
  if (typeof header !== 'string') return null;

  const [scheme, value] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !value) return null;

  return value;
}
