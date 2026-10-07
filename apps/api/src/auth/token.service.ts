import { createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES, type AccessTokenPayload } from '@jack/contracts';
import type { Prisma, User } from '@prisma/client';

import { AppConfig } from '../config/config.module';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';

/** Refresh tokens are 256 bits of entropy - never guessable, never a JWT. */
const REFRESH_TOKEN_BYTES = 32;

export type IssuedTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionId: string;
};

/** Rotation already loads the account, so callers never re-query for it. */
export type RotatedTokens = IssuedTokens & { user: User };

type SessionContext = {
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
};

@Injectable()
export class TokenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
  ) {}

  /**
   * Refresh tokens are stored as an HMAC, not a bare hash. An attacker holding
   * only a database dump therefore cannot verify guessed tokens offline.
   */
  fingerprint(refreshToken: string): string {
    return createHmac('sha256', this.config.get('JWT_REFRESH_SECRET'))
      .update(refreshToken)
      .digest('hex');
  }

  async issue(user: User, context: SessionContext = {}): Promise<IssuedTokens> {
    const refreshToken = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');

    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: this.fingerprint(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
        userAgent: context.userAgent?.slice(0, 300) ?? null,
        ipAddress: context.ipAddress?.slice(0, 64) ?? null,
      },
    });

    return {
      accessToken: this.signAccessToken(user, session.id),
      refreshToken,
      expiresIn: Math.floor(this.accessTtlMs() / 1000),
      sessionId: session.id,
    };
  }

  /**
   * Exchanges a refresh token for a new pair and retires the old one.
   *
   * Rotation happens inside a transaction: the presented token is marked
   * replaced in the same statement that creates its successor, so two
   * simultaneous refreshes cannot both succeed.
   */
  async rotate(refreshToken: string, context: SessionContext = {}): Promise<RotatedTokens> {
    const fingerprint = this.fingerprint(refreshToken);

    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: fingerprint },
      include: { user: true },
    });

    if (session === null) {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_INVALID, 'Invalid refresh token');
    }

    // A token that was already rotated or revoked is being replayed. The most
    // likely cause is theft, so every session for this user is destroyed.
    if (session.replacedById !== null || session.revokedAt !== null) {
      await this.revokeAllForUser(session.userId, 'refresh_token_reuse');
      throw AppException.unauthorized(
        ERROR_CODES.REFRESH_TOKEN_REUSED,
        'This session was ended for security reasons. Please sign in again.',
      );
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_EXPIRED, 'Your session has expired');
    }

    this.assertUsable(session.user);

    const nextToken = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');

    const next = await this.prisma.$transaction(async (tx) => {
      // Guarded update: only the row that is still un-rotated may be claimed.
      const claimed = await tx.session.updateMany({
        where: { id: session.id, replacedById: null, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'rotated' },
      });

      if (claimed.count === 0) {
        throw AppException.unauthorized(
          ERROR_CODES.REFRESH_TOKEN_REUSED,
          'This session was ended for security reasons. Please sign in again.',
        );
      }

      const created = await tx.session.create({
        data: {
          userId: session.userId,
          refreshTokenHash: this.fingerprint(nextToken),
          expiresAt: new Date(Date.now() + this.refreshTtlMs()),
          userAgent: context.userAgent?.slice(0, 300) ?? session.userAgent,
          ipAddress: context.ipAddress?.slice(0, 64) ?? session.ipAddress,
        },
      });

      await tx.session.update({
        where: { id: session.id },
        data: { replacedById: created.id },
      });

      return created;
    });

    return {
      accessToken: this.signAccessToken(session.user, next.id),
      refreshToken: nextToken,
      expiresIn: Math.floor(this.accessTtlMs() / 1000),
      sessionId: next.id,
      user: session.user,
    };
  }

  /** Ends one device's session. Unknown tokens are a silent no-op. */
  async revoke(refreshToken: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: this.fingerprint(refreshToken), revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'logout' },
    });
  }

  async revokeSession(sessionId: string, reason: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason.slice(0, 80) },
    });
  }

  async revokeAllForUser(
    userId: string,
    reason: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    await (tx ?? this.prisma).session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason.slice(0, 80) },
    });
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    try {
      return this.jwt.verify<AccessTokenPayload>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET'),
      });
    } catch (error) {
      const expired = error instanceof Error && error.name === 'TokenExpiredError';
      throw AppException.unauthorized(
        expired ? ERROR_CODES.TOKEN_EXPIRED : ERROR_CODES.TOKEN_INVALID,
        expired ? 'Your session has expired' : 'Invalid access token',
      );
    }
  }

  private signAccessToken(user: User, sessionId: string): string {
    return this.jwt.sign(
      { role: user.role, branchId: user.branchId, sid: sessionId },
      {
        secret: this.config.get('JWT_ACCESS_SECRET'),
        // Seconds rather than the "15m" string: the TTL is already parsed, and
        // jsonwebtoken's string form is a narrow template type.
        expiresIn: Math.floor(this.accessTtlMs() / 1000),
        subject: user.id,
      },
    );
  }

  private assertUsable(user: User): void {
    if (user.deletedAt !== null || user.status === 'deleted') {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_INVALID, 'This account no longer exists');
    }
    if (user.status === 'suspended') {
      throw AppException.unauthorized(
        ERROR_CODES.ACCOUNT_SUSPENDED,
        'This account has been suspended. Contact support.',
      );
    }
  }

  private accessTtlMs(): number {
    return parseDuration(this.config.get('JWT_ACCESS_TTL'));
  }

  private refreshTtlMs(): number {
    return parseDuration(this.config.get('JWT_REFRESH_TTL'));
  }
}

const DURATION_UNITS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** Parses the `15m` / `30d` form shared with jsonwebtoken's `expiresIn`. */
export function parseDuration(value: string): number {
  const match = /^(\d+)\s*([smhd])$/.exec(value.trim());
  if (match === null) {
    throw new Error(`Unsupported duration "${value}". Use forms like 15m, 12h or 30d.`);
  }

  const amount = Number(match[1]);
  const unit = DURATION_UNITS[match[2] as string];

  if (unit === undefined || amount <= 0) {
    throw new Error(`Unsupported duration "${value}".`);
  }

  return amount * unit;
}
