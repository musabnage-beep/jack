import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { ERROR_CODES, type AuthSession, type AuthUser } from '@jack/contracts';
import type { OtpPurpose, User } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';

/** Consecutive failed staff logins before the account is temporarily locked. */
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60_000;

/**
 * Argon2id parameters. Deliberately matched to the seed script so a password
 * hashed at seed time verifies here without a rehash.
 */
const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
};

type SessionContext = {
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
  ) {}

  static hashPassword(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }

  /* ------------------------------ staff login ----------------------------- */

  /**
   * Email + password login for employees and admins.
   *
   * Every failure returns the same INVALID_CREDENTIALS message so the endpoint
   * cannot be used to discover which email addresses exist.
   */
  async staffLogin(
    email: string,
    password: string,
    context: SessionContext = {},
  ): Promise<AuthSession> {
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (user === null || user.passwordHash === null || user.deletedAt !== null) {
      // Spend comparable time on a miss so timing does not leak account existence.
      await argon2.hash(password, ARGON2_OPTIONS);
      throw AppException.unauthorized(
        ERROR_CODES.INVALID_CREDENTIALS,
        'Incorrect email or password',
      );
    }

    if (user.role === 'customer') {
      throw AppException.unauthorized(
        ERROR_CODES.INVALID_CREDENTIALS,
        'Incorrect email or password',
      );
    }

    if (user.lockedUntil !== null && user.lockedUntil.getTime() > Date.now()) {
      throw AppException.unauthorized(
        ERROR_CODES.ACCOUNT_LOCKED,
        'Too many failed attempts. Try again in a few minutes.',
      );
    }

    const valid = await argon2.verify(user.passwordHash, password);

    if (!valid) {
      await this.recordFailedLogin(user);
      throw AppException.unauthorized(
        ERROR_CODES.INVALID_CREDENTIALS,
        'Incorrect email or password',
      );
    }

    this.assertUsable(user);

    const fresh = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    return this.buildSession(fresh, context);
  }

  /* ------------------------- customer / driver login ---------------------- */

  async requestOtp(phone: string, purpose: OtpPurpose): Promise<{ expiresAt: Date }> {
    const existing = await this.prisma.user.findUnique({ where: { phone } });

    if (existing !== null) {
      this.assertOtpEligible(existing);
      this.assertUsable(existing);
    }

    return this.otp.request(phone, purpose);
  }

  /**
   * Verifies a code and returns a session, registering the customer on first
   * use. The account is only created after the code is proven correct.
   *
   * Drivers come through this same door rather than a second one. The brief is
   * explicit that there must not be a parallel authentication system, and there
   * is no reason for one: a driver proves a phone number exactly as a customer
   * does, and everything that differs afterwards - what they may read, what they
   * may change - is decided by the role on the account, not by how they signed
   * in. Sessions, rotation, revocation and lockout are therefore identical.
   */
  async verifyOtp(
    phone: string,
    purpose: OtpPurpose,
    code: string,
    context: SessionContext = {},
  ): Promise<AuthSession & { isNewAccount: boolean }> {
    await this.otp.verify(phone, purpose, code);

    const existing = await this.prisma.user.findUnique({ where: { phone } });

    if (existing !== null) {
      this.assertOtpEligible(existing);
      this.assertUsable(existing);
      if (existing.role === 'driver') await this.assertDriverEmployable(existing.id);
    }

    const user =
      existing === null
        ? await this.prisma.user.create({
            data: {
              // Auto-registration stays customer-only, deliberately. A driver is
              // someone an administrator hired and linked to a courier record;
              // minting one because an unknown number passed an OTP would let
              // anybody with a phone join the dispatch pool.
              role: 'customer',
              // Filled in by the profile step; the phone is the identity.
              fullName: '',
              phone,
              phoneVerifiedAt: new Date(),
              lastLoginAt: new Date(),
            },
          })
        : await this.prisma.user.update({
            where: { id: existing.id },
            data: {
              phoneVerifiedAt: existing.phoneVerifiedAt ?? new Date(),
              lastLoginAt: new Date(),
            },
          });

    const session = await this.buildSession(user, context);

    return { ...session, isNewAccount: existing === null };
  }

  /**
   * Who may use a one-time code at all.
   *
   * Employees and admins still may not: they hold a password, they sign in from
   * a browser on a desk, and letting an SMS stand in for that would make the
   * weakest factor the one that reaches the Admin Dashboard.
   */
  private assertOtpEligible(user: User): void {
    if (user.role === 'customer' || user.role === 'driver') return;
    throw AppException.forbidden('Staff accounts sign in with an email and password.');
  }

  /**
   * A driver account is only usable while the courier record behind it is.
   *
   * Retiring a courier is a soft delete - the row stays so past deliveries keep
   * naming who carried them - so the account is not deleted along with it and
   * would otherwise still sign in. Refusing here means a branch can stand someone
   * down by editing the roster, without anyone having to remember there is also a
   * `User` row somewhere.
   */
  private async assertDriverEmployable(userId: string): Promise<void> {
    const courier = await this.prisma.courier.findUnique({
      where: { userId },
      select: { isActive: true, deletedAt: true },
    });

    if (courier === null || !courier.isActive || courier.deletedAt !== null) {
      throw AppException.forbidden(
        'This driver account is not active. Contact your branch.',
        ERROR_CODES.DRIVER_PROFILE_REQUIRED,
      );
    }
  }

  /* -------------------------------- profile ------------------------------- */

  async completeProfile(
    userId: string,
    input: { fullName: string; email?: string | null; locale: 'ar' | 'en' },
  ): Promise<AuthUser> {
    if (input.email) {
      const clash = await this.prisma.user.findUnique({ where: { email: input.email } });
      if (clash !== null && clash.id !== userId) {
        throw AppException.conflict(
          ERROR_CODES.EMAIL_ALREADY_REGISTERED,
          'That email is already in use.',
        );
      }
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        fullName: input.fullName,
        // An omitted email leaves the stored one alone; an explicit null clears
        // it. Collapsing the two would silently wipe a verified address.
        ...(input.email === undefined ? {} : { email: input.email, emailVerifiedAt: null }),
        locale: input.locale,
      },
    });

    return toAuthUser(user);
  }

  /**
   * Changing a password ends every other session, so a stolen token cannot
   * outlive the credential it was obtained with.
   */
  async changePassword(
    userId: string,
    currentSessionId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (user === null || user.passwordHash === null) {
      throw AppException.forbidden('This account does not use a password.');
    }

    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw AppException.unauthorized(
        ERROR_CODES.INVALID_CREDENTIALS,
        'Your current password is incorrect',
      );
    }

    const passwordHash = await AuthService.hashPassword(newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
      });
      await tx.session.updateMany({
        where: { userId, revokedAt: null, id: { not: currentSessionId } },
        data: { revokedAt: new Date(), revokedReason: 'password_changed' },
      });
    });
  }

  /* ---------------------------- self-deletion ----------------------------- */

  /**
   * A customer closing their own account.
   *
   * App Store Guideline 5.1.1(v) requires this to exist inside any app that can
   * create an account, and PDPL gives the reader a right to erasure. The two
   * want slightly different things, and what is implemented here is the overlap:
   * everything that identifies the person is released, and the record of what
   * they bought is not.
   *
   * It is a soft delete for the same reason the dashboard's is - orders,
   * addresses and coupon redemptions all point at this row, and the person who
   * placed an order last month still placed it. Tax and accounting rules in
   * Saudi Arabia require those records to survive, and the published privacy
   * policy says so rather than promising an erasure that cannot be delivered.
   *
   * What does go, immediately:
   *
   * - the phone and the email, which are the login identities. Both are unique
   *   platform-wide, so a deleted row must not hold a number hostage: the same
   *   person signing up again tomorrow gets a fresh account on the same phone.
   * - the name on the account. The `recipientName` stored on each past order's
   *   address stays, because that is a record of who actually took delivery.
   * - every session, so the app on every handset is signed out at once.
   * - every push token, so nothing can be addressed to the device afterwards.
   * - every saved address.
   */
  async deleteOwnAccount(userId: string): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, role: true, email: true },
    });

    if (user === null) throw AppException.notFound('User');

    // A driver's or an employee's account is the branch's record of an
    // employment. Ending it is a dashboard action with somebody accountable for
    // it, and a driver who deleted their own login mid-shift would strand the
    // orders assigned to them.
    if (user.role !== 'customer') {
      throw AppException.forbidden(
        'Only a customer account can be deleted from the app.',
        ERROR_CODES.SELF_DELETION_NOT_AVAILABLE,
      );
    }

    // Anything not delivered or cancelled is still somebody's problem: a driver
    // may be holding the bag, or money may have been taken for goods that have
    // not been handed over. `delivery_failed` counts as open on purpose - it is
    // a refund or a redelivery waiting to happen, and the number to call about
    // it is the one this would release.
    const open = await this.prisma.order.count({
      where: { customerId: userId, status: { notIn: ['delivered', 'cancelled'] } },
    });

    if (open > 0) {
      throw AppException.conflict(
        ERROR_CODES.ACCOUNT_HAS_OPEN_ORDERS,
        'Finish or cancel your open orders before deleting your account.',
      );
    }

    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: now,
          status: 'deleted',
          // Released, not blanked. The column is unique and nullable, so the
          // placeholder only exists to keep a row that had an email
          // distinguishable from one that never did; `.invalid` is reserved by
          // RFC 2606 and can never be a real address.
          email:
            user.email === null ? null : `deleted+${userId}@${now.getTime().toString()}.invalid`,
          phone: null,
          fullName: 'حساب محذوف',
        },
      });
      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'account_deleted' },
      });
      // Hard deleted: a push token is a routing address for a handset, not a
      // record of anything that happened, and one left behind would keep an
      // order notification deliverable to a phone whose owner just left.
      await tx.deviceToken.deleteMany({ where: { userId } });
      await tx.address.updateMany({
        where: { userId, deletedAt: null },
        data: { deletedAt: now },
      });
    });
  }

  /* -------------------------------- helpers ------------------------------- */

  private async buildSession(user: User, context: SessionContext): Promise<AuthSession> {
    const issued = await this.tokens.issue(user, context);

    return {
      user: toAuthUser(user),
      tokens: {
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        expiresIn: issued.expiresIn,
        tokenType: 'Bearer',
      },
    };
  }

  private async recordFailedLogin(user: User): Promise<void> {
    const attempts = user.failedLoginAttempts + 1;

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: attempts,
        lockedUntil: attempts >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MS) : null,
      },
    });
  }

  private assertUsable(user: User): void {
    if (user.deletedAt !== null || user.status === 'deleted') {
      throw AppException.unauthorized(
        ERROR_CODES.INVALID_CREDENTIALS,
        'Incorrect email or password',
      );
    }
    if (user.status === 'suspended') {
      throw AppException.unauthorized(
        ERROR_CODES.ACCOUNT_SUSPENDED,
        'This account has been suspended. Contact support.',
      );
    }
  }
}

/** Projects a database row onto the public shape. Never exposes passwordHash. */
export function toAuthUser(user: User): AuthUser {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    fullName: user.fullName,
    phone: user.phone,
    email: user.email,
    locale: user.locale,
    branchId: user.branchId,
    phoneVerifiedAt: user.phoneVerifiedAt?.toISOString() ?? null,
  };
}
