import { Injectable } from '@nestjs/common';
import {
  evaluateCoupon,
  type CouponDto,
  type CouponQuery,
  type CouponRecord,
  type CouponRejection,
  type CouponSummary,
  type CreateCouponInput,
  type Paginated,
  type UpdateCouponInput,
} from '@jack/contracts';
import type { Coupon, CouponBranch, Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';

type CouponRow = Coupon & { branches: CouponBranch[] };

/** A coupon the customer offered, judged against the cart in front of it. */
export type CouponOutcome =
  | { applied: true; coupon: CouponRow; summary: CouponSummary }
  | { applied: false; rejection: CouponRejection };

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Judges a coupon without throwing.
   *
   * The quote endpoint needs this: a bad code must not hide the customer's
   * total, it must sit beside it as an explanation. Checkout uses the same
   * verdict and turns a rejection into an error itself.
   */
  async evaluate(params: {
    code: string;
    userId: string;
    branchId: string;
    subtotal: number;
    now?: Date;
  }): Promise<CouponOutcome> {
    const coupon = await this.prisma.coupon.findUnique({
      where: { code: params.code },
      include: { branches: true },
    });

    if (coupon === null || coupon.deletedAt !== null) {
      return {
        applied: false,
        rejection: { code: 'COUPON_NOT_FOUND', message: 'That coupon code was not recognised.' },
      };
    }

    // Counted rather than assumed, because a customer may have redeemed the
    // same code on an earlier order.
    const userRedemptionCount = await this.prisma.couponRedemption.count({
      where: { couponId: coupon.id, userId: params.userId },
    });

    const verdict = evaluateCoupon(toCouponRecord(coupon), {
      subtotal: params.subtotal,
      branchId: params.branchId,
      userRedemptionCount,
      now: params.now ?? new Date(),
    });

    if (!verdict.valid) {
      return { applied: false, rejection: { code: verdict.code, message: verdict.message } };
    }

    return {
      applied: true,
      coupon,
      summary: {
        code: coupon.code,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        maxDiscountAmount: coupon.maxDiscountAmount,
        minOrderAmount: coupon.minOrderAmount,
        discount: verdict.discount,
      },
    };
  }

  /* ------------------------------ management ------------------------------ */

  async list(query: CouponQuery): Promise<Paginated<CouponDto>> {
    const where: Prisma.CouponWhereInput = {
      deletedAt: null,
      ...(query.isActive === undefined ? {} : { isActive: query.isActive === 'true' }),
      ...(query.search === undefined
        ? {}
        : { code: { contains: query.search, mode: 'insensitive' } }),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.coupon.findMany({
        where,
        include: { branches: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.coupon.count({ where }),
    ]);

    return {
      items: rows.map(toCouponDto),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }

  async findOne(id: string): Promise<CouponDto> {
    const coupon = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
      include: { branches: true },
    });
    if (coupon === null) throw AppException.notFound('Coupon');
    return toCouponDto(coupon);
  }

  async create(input: CreateCouponInput): Promise<CouponDto> {
    const clash = await this.prisma.coupon.findUnique({ where: { code: input.code } });
    if (clash !== null) {
      throw AppException.validation({ code: ['That coupon code already exists.'] });
    }

    await this.assertBranchesExist(input.branchIds);

    const coupon = await this.prisma.coupon.create({
      data: {
        code: input.code,
        discountType: input.discountType,
        discountValue: input.discountValue,
        maxDiscountAmount: input.maxDiscountAmount ?? null,
        minOrderAmount: input.minOrderAmount,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        usageLimit: input.usageLimit ?? null,
        perUserLimit: input.perUserLimit,
        isActive: input.isActive,
        branches: { create: input.branchIds.map((branchId) => ({ branchId })) },
      },
      include: { branches: true },
    });

    return toCouponDto(coupon);
  }

  async update(id: string, input: UpdateCouponInput): Promise<CouponDto> {
    const existing = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
      include: { branches: true },
    });
    if (existing === null) throw AppException.notFound('Coupon');

    const startsAt = input.startsAt === undefined ? existing.startsAt : new Date(input.startsAt);
    const endsAt = input.endsAt === undefined ? existing.endsAt : new Date(input.endsAt);
    if (endsAt <= startsAt) {
      throw AppException.validation({ endsAt: ['The end date must be after the start date.'] });
    }

    const discountValue = input.discountValue ?? existing.discountValue;
    if (existing.discountType === 'percentage' && discountValue > 10_000) {
      throw AppException.validation({
        discountValue: ['A percentage discount cannot exceed 100% (10000 basis points).'],
      });
    }

    // Lowering the global limit below what has already been redeemed would make
    // the counter read as over-budget for ever after.
    if (input.usageLimit != null && input.usageLimit < existing.currentUsage) {
      throw AppException.validation({
        usageLimit: [`This coupon has already been redeemed ${existing.currentUsage} time(s).`],
      });
    }

    if (input.branchIds !== undefined) await this.assertBranchesExist(input.branchIds);

    const coupon = await this.prisma.$transaction(async (tx) => {
      if (input.branchIds !== undefined) {
        await tx.couponBranch.deleteMany({ where: { couponId: id } });
        if (input.branchIds.length > 0) {
          await tx.couponBranch.createMany({
            data: input.branchIds.map((branchId) => ({ couponId: id, branchId })),
          });
        }
      }

      return tx.coupon.update({
        where: { id },
        data: {
          discountValue,
          ...(input.maxDiscountAmount === undefined
            ? {}
            : { maxDiscountAmount: input.maxDiscountAmount }),
          ...(input.minOrderAmount === undefined ? {} : { minOrderAmount: input.minOrderAmount }),
          startsAt,
          endsAt,
          ...(input.usageLimit === undefined ? {} : { usageLimit: input.usageLimit }),
          ...(input.perUserLimit === undefined ? {} : { perUserLimit: input.perUserLimit }),
          ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
        },
        include: { branches: true },
      });
    });

    return toCouponDto(coupon);
  }

  /**
   * Retires a coupon. Soft, because redemptions reference it and order history
   * must keep naming the code the customer actually used.
   */
  async softDelete(id: string): Promise<void> {
    const coupon = await this.prisma.coupon.findFirst({ where: { id, deletedAt: null } });
    if (coupon === null) throw AppException.notFound('Coupon');

    await this.prisma.coupon.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
  }

  private async assertBranchesExist(branchIds: readonly string[]): Promise<void> {
    if (branchIds.length === 0) return;

    const found = await this.prisma.branch.count({
      where: { id: { in: [...branchIds] }, deletedAt: null },
    });

    if (found !== new Set(branchIds).size) {
      throw AppException.validation({ branchIds: ['One or more branches do not exist.'] });
    }
  }
}

function toCouponRecord(coupon: CouponRow): CouponRecord {
  return {
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    maxDiscountAmount: coupon.maxDiscountAmount,
    minOrderAmount: coupon.minOrderAmount,
    startsAt: coupon.startsAt,
    endsAt: coupon.endsAt,
    usageLimit: coupon.usageLimit,
    currentUsage: coupon.currentUsage,
    perUserLimit: coupon.perUserLimit,
    isActive: coupon.isActive,
    deletedAt: coupon.deletedAt,
    branchIds: coupon.branches.map((row) => row.branchId),
  };
}

function toCouponDto(coupon: CouponRow): CouponDto {
  return {
    id: coupon.id,
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    maxDiscountAmount: coupon.maxDiscountAmount,
    minOrderAmount: coupon.minOrderAmount,
    startsAt: coupon.startsAt.toISOString(),
    endsAt: coupon.endsAt.toISOString(),
    usageLimit: coupon.usageLimit,
    currentUsage: coupon.currentUsage,
    perUserLimit: coupon.perUserLimit,
    isActive: coupon.isActive,
    branchIds: coupon.branches.map((row) => row.branchId),
    createdAt: coupon.createdAt.toISOString(),
  };
}
