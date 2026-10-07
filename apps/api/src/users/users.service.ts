import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BRANCH_STAFF_ROLES,
  ERROR_CODES,
  branchRuleIssue,
  type CreateStaffInput,
  type Paginated,
  type UpdateUserInput,
  type UserDto,
  type UserQuery,
} from '@jack/contracts';
import type { Branch, User } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { AuthService, toAuthUser } from '../auth/auth.service';
import { branchFilterFor } from '../auth/branch-scope';
import { PrismaService } from '../common/prisma/prisma.service';
import type { RequestUser } from '../auth/auth.types';

const LIVE = { deletedAt: null } satisfies Prisma.UserWhereInput;

type UserRow = User & { branch: Pick<Branch, 'nameAr' | 'nameEn'> | null };

const WITH_BRANCH = {
  branch: { select: { nameAr: true, nameEn: true } },
} satisfies Prisma.UserInclude;

/**
 * Account administration.
 *
 * Two things run through every method here. An administrator may not lock
 * themselves out of the system - not by suspending their own account, not by
 * demoting themselves, and not by removing the last remaining admin - because
 * the recovery path from that state is a database console. And a customer is
 * never created, only ever read and suspended: a customer account comes into
 * being by someone proving they hold a phone number, so an admin-created one
 * would have no verified owner behind it.
 */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The roster.
   *
   * An admin sees every account and may filter freely. A branch manager sees the
   * staff of their own branch and nothing else - not another branch's staff, and
   * not customers, who belong to no branch and are not a branch's to administer.
   *
   * Both restrictions are spread *after* the query, so a `?branchId=` or a
   * `?role=customer` in the request overwrites nothing and cannot widen them.
   * That ordering is the whole of the isolation here and must not be reversed.
   */
  async list(actor: RequestUser, query: UserQuery): Promise<Paginated<UserDto>> {
    const scope: Prisma.UserWhereInput =
      actor.role === 'admin'
        ? {}
        : { ...branchFilterFor(actor), role: { in: [...BRANCH_STAFF_ROLES] } };

    const where: Prisma.UserWhereInput = {
      ...LIVE,
      ...(query.role === undefined ? {} : { role: { in: query.role } }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.branchId === undefined ? {} : { branchId: query.branchId }),
      ...(query.search === undefined
        ? {}
        : {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }),
      ...scope,
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        include: WITH_BRANCH,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: rows.map(toUserDto),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }

  async findOne(id: string): Promise<UserDto> {
    return toUserDto(await this.load(id));
  }

  async createStaff(input: CreateStaffInput): Promise<UserDto> {
    if (input.branchId != null) await this.assertBranchExists(input.branchId);

    const passwordHash = await AuthService.hashPassword(input.password);

    try {
      const created = await this.prisma.user.create({
        data: {
          role: input.role,
          status: 'active',
          fullName: input.fullName,
          email: input.email,
          phone: input.phone ?? null,
          passwordHash,
          locale: input.locale,
          branchId: input.branchId ?? null,
        },
        include: WITH_BRANCH,
      });
      return toUserDto(created);
    } catch (error) {
      throw asDuplicateIdentity(error);
    }
  }

  /**
   * @param actor the administrator making the change, so the guards below can
   * tell "suspend that account" from "suspend my own".
   */
  async update(actor: RequestUser, id: string, input: UpdateUserInput): Promise<UserDto> {
    const existing = await this.load(id);

    if (
      existing.role === 'customer' &&
      (input.role !== undefined || input.branchId !== undefined)
    ) {
      throw AppException.conflict(
        ERROR_CODES.CUSTOMER_NOT_ADMINISTRABLE,
        'A customer account has no role or branch to change',
      );
    }

    // The role and the branch can move in the same request, so the rule is
    // tested against the state the change would leave behind rather than
    // against either field on its own.
    const role = input.role ?? existing.role;
    const branchId = input.branchId === undefined ? existing.branchId : input.branchId;

    // A field problem on the Admin Dashboard's own form, so it travels as a
    // `details` map the UI can put beside the branch selector. Shared with
    // `createStaffSchema` so the two routes into an account cannot drift apart.
    const branchIssue = branchRuleIssue(role, branchId);
    if (branchIssue !== null) {
      throw AppException.validation({ branchId: [branchIssue] });
    }
    if (branchId !== null && branchId !== existing.branchId) {
      await this.assertBranchExists(branchId);
    }

    if (id === actor.id) {
      if (input.status === 'suspended') {
        throw AppException.conflict(
          ERROR_CODES.SELF_ADMINISTRATION_REFUSED,
          'You cannot suspend your own account',
        );
      }
      if (input.role !== undefined && input.role !== existing.role) {
        throw AppException.conflict(
          ERROR_CODES.SELF_ADMINISTRATION_REFUSED,
          'You cannot change your own role',
        );
      }
    }

    if (existing.role === 'admin' && role !== 'admin') await this.assertNotLastAdmin(id);
    if (existing.role === 'admin' && input.status === 'suspended')
      await this.assertNotLastAdmin(id);

    try {
      const updated = await this.prisma.user.update({
        where: { id },
        data: {
          ...(input.fullName === undefined ? {} : { fullName: input.fullName }),
          ...(input.email === undefined ? {} : { email: input.email }),
          ...(input.phone === undefined ? {} : { phone: input.phone }),
          ...(input.locale === undefined ? {} : { locale: input.locale }),
          ...(input.role === undefined ? {} : { role: input.role }),
          ...(input.branchId === undefined ? {} : { branchId: input.branchId }),
          ...(input.status === undefined ? {} : { status: input.status }),
        },
        include: WITH_BRANCH,
      });

      // A suspended account keeps its rows but loses its way in: leaving the
      // sessions alive would let a revoked employee work until their access
      // token expired.
      if (input.status === 'suspended') await this.revokeSessions(id, 'account_suspended');

      return toUserDto(updated);
    } catch (error) {
      throw asDuplicateIdentity(error);
    }
  }

  /**
   * Sets a password on someone else's behalf.
   *
   * Every other session is ended, without exception. An admin resets a password
   * because the account may be compromised or the holder has left, and in both
   * readings a still-valid session elsewhere is the thing being closed off.
   */
  async resetPassword(actor: RequestUser, id: string, newPassword: string): Promise<void> {
    const user = await this.load(id);

    if (user.role === 'customer') {
      throw AppException.conflict(
        ERROR_CODES.CUSTOMER_NOT_ADMINISTRABLE,
        'Customers sign in with a one-time code, not a password',
      );
    }

    const passwordHash = await AuthService.hashPassword(newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
      });
      await tx.session.updateMany({
        where: {
          userId: id,
          revokedAt: null,
          // The admin resetting their own password stays signed in here; every
          // other session of theirs still goes.
          ...(id === actor.id ? { id: { not: actor.sessionId } } : {}),
        },
        data: { revokedAt: new Date(), revokedReason: 'password_changed' },
      });
    });
  }

  /**
   * Deactivating an account is a soft delete.
   *
   * Orders, addresses and stock movements all point at this row, and the person
   * who placed an order last month still placed it. The email and phone are
   * released so the same person can be re-registered later - both are unique
   * across the platform, and a deleted row must not hold a number hostage.
   */
  async softDelete(actor: RequestUser, id: string): Promise<void> {
    const user = await this.load(id);

    if (id === actor.id) {
      throw AppException.conflict(
        ERROR_CODES.SELF_ADMINISTRATION_REFUSED,
        'You cannot delete your own account',
      );
    }
    if (user.role === 'admin') await this.assertNotLastAdmin(id);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          deletedAt: now,
          status: 'deleted',
          email: user.email === null ? null : `deleted+${id}@${now.getTime().toString()}.invalid`,
          phone: null,
        },
      });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'account_deleted' },
      });
    });
  }

  /* -------------------------------- helpers ------------------------------- */

  private async load(id: string): Promise<UserRow> {
    const user = await this.prisma.user.findFirst({ where: { id, ...LIVE }, include: WITH_BRANCH });
    if (user === null) throw AppException.notFound('User');
    return user;
  }

  private async assertBranchExists(branchId: string): Promise<void> {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, deletedAt: null },
      select: { id: true },
    });
    if (branch === null) throw AppException.notFound('Branch');
  }

  /**
   * The system must always have someone who can administer it. Counting the
   * others rather than the total says exactly that, and reads the same whether
   * the caller is removing, demoting or suspending.
   */
  private async assertNotLastAdmin(id: string): Promise<void> {
    const others = await this.prisma.user.count({
      where: { ...LIVE, role: 'admin', status: 'active', id: { not: id } },
    });
    if (others === 0) {
      throw AppException.conflict(
        ERROR_CODES.LAST_ADMIN_PROTECTED,
        'This is the last active administrator; promote another before changing this one',
      );
    }
  }

  private async revokeSessions(userId: string, reason: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }
}

export function toUserDto(user: UserRow): UserDto {
  return {
    ...toAuthUser(user),
    branchName:
      user.branch === null
        ? null
        : user.branch.nameEn === null
          ? { ar: user.branch.nameAr }
          : { ar: user.branch.nameAr, en: user.branch.nameEn },
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    lockedUntil: user.lockedUntil?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * Phone and email are unique across the whole platform, so a clash is a real
 * answer rather than a server fault. Which field clashed is named, because
 * "already registered" over a two-field form is not actionable.
 */
function asDuplicateIdentity(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    // Prisma names the offending column as a string or an array of them,
    // depending on the connector and the constraint.
    const target: unknown = error.meta?.['target'];
    const fields = Array.isArray(target)
      ? target.filter((field): field is string => typeof field === 'string')
      : typeof target === 'string'
        ? [target]
        : [];

    if (fields.some((field) => field.includes('phone'))) {
      return AppException.conflict(
        ERROR_CODES.PHONE_ALREADY_REGISTERED,
        'This phone number already belongs to another account',
      );
    }
    return AppException.conflict(
      ERROR_CODES.EMAIL_ALREADY_REGISTERED,
      'This email address already belongs to another account',
    );
  }
  return error;
}
