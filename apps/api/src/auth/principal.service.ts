import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { TokenService } from './token.service';
import type { RequestUser } from './auth.types';

/**
 * Turns an access token into the principal every part of the API reasons about.
 *
 * It exists as a service rather than as code inside `JwtAuthGuard` because there
 * are now two doors into this system. A WebSocket handshake is not an HTTP
 * request and cannot run a Nest guard against an `ExecutionContext` that has no
 * `Authorization` header - but it must arrive at exactly the same answer, or the
 * socket becomes a way to hold authority the REST API has already taken away.
 *
 * The token names a session and nothing more. Role, branch, account status and
 * the courier record behind a driver are all re-read here, so a suspension, a
 * demotion or a revoked session takes effect on the next check rather than
 * whenever the access token happens to expire. For a socket that matters more
 * than for a request: a connection can sit open for hours, so it is re-checked
 * on a timer as well as at the handshake.
 */
@Injectable()
export class PrincipalService {
  constructor(
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async resolve(accessToken: string): Promise<RequestUser> {
    const payload = this.tokens.verifyAccessToken(accessToken);
    return this.resolveSession(payload.sid);
  }

  /**
   * The same answer, starting from a session that has already been named.
   *
   * This is what a long-lived socket is re-checked against, and it takes a
   * session id rather than the token it was opened with on purpose. An access
   * token lives fifteen minutes; a delivery takes longer than that, and a sweep
   * that re-verified the original token would hang up on every customer watching
   * a map at the quarter hour. The session is the thing that was revoked or not,
   * and the session is therefore the thing to ask about.
   *
   * It follows that the socket outlives its access token, which is correct: the
   * token proved who connected, and the session decides whether they may stay.
   */
  async resolveSession(sessionId: string): Promise<RequestUser> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          // One left join on a unique, indexed foreign key. Resolving the driver
          // here rather than in each driver endpoint is what makes it impossible
          // for a handler to take the courier id from anywhere but the session.
          include: {
            courierProfile: {
              select: {
                id: true,
                branchId: true,
                availability: true,
                isActive: true,
                deletedAt: true,
              },
            },
          },
        },
      },
    });

    if (session === null || session.revokedAt !== null) {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_INVALID, 'This session has ended');
    }

    const { user } = session;

    if (user.deletedAt !== null || user.status === 'deleted') {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_INVALID, 'This account no longer exists');
    }

    if (user.status === 'suspended') {
      throw AppException.unauthorized(
        ERROR_CODES.ACCOUNT_SUSPENDED,
        'This account has been suspended. Contact support.',
      );
    }

    const courier = user.courierProfile;

    // A driver whose courier record has been retired or soft-deleted still holds
    // a valid token, so the refusal has to happen here rather than at login. The
    // record is left in place - past deliveries still name who carried them - and
    // it is the *session* that stops working.
    if (
      user.role === 'driver' &&
      (courier === null || !courier.isActive || courier.deletedAt !== null)
    ) {
      throw AppException.unauthorized(
        ERROR_CODES.DRIVER_PROFILE_REQUIRED,
        'This driver account is not active. Contact your branch.',
      );
    }

    return {
      id: user.id,
      role: user.role,
      branchId: user.branchId,
      driver:
        user.role === 'driver' && courier !== null
          ? { id: courier.id, branchId: courier.branchId, availability: courier.availability }
          : null,
      sessionId: session.id,
    };
  }
}
