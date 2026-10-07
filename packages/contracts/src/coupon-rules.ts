/**
 * Coupon rules.
 *
 * Pure functions, so the discount a customer previews, the discount the quote
 * endpoint returns and the discount the order records are produced by exactly
 * one piece of code. The API remains the only authority: it supplies the facts
 * (usage counts, the clock) and enforces the verdict.
 */

import type { DiscountType } from './enums.js';
import { ERROR_CODES, type ErrorCode } from './errors.js';
import { clampDiscount, percentageOf, type Halalas } from './money.js';

/** The coupon facts a verdict depends on. Mirrors the `coupons` table. */
export type CouponRecord = {
  code: string;
  discountType: DiscountType;
  /** Basis points when percentage (1500 = 15%), halalas when fixed. */
  discountValue: number;
  /** Halalas. Caps a percentage discount; ignored for a fixed one. */
  maxDiscountAmount: Halalas | null;
  minOrderAmount: Halalas;
  startsAt: Date;
  endsAt: Date;
  usageLimit: number | null;
  currentUsage: number;
  perUserLimit: number;
  isActive: boolean;
  deletedAt: Date | null;
  /** An empty list means the coupon is valid at every branch. */
  branchIds: readonly string[];
};

export type CouponContext = {
  /** Halalas, before any discount. */
  subtotal: Halalas;
  branchId: string;
  /** How many times this customer has already redeemed this coupon. */
  userRedemptionCount: number;
  now: Date;
};

export type CouponVerdict =
  { valid: true; discount: Halalas } | { valid: false; code: ErrorCode; message: string };

/**
 * The money a coupon takes off, before it is clamped to the subtotal.
 *
 * A percentage is applied to the subtotal and then capped; a fixed amount is
 * taken at face value. Both are integers throughout - no float ever enters.
 */
export function computeCouponDiscount(coupon: CouponRecord, subtotal: Halalas): Halalas {
  const raw =
    coupon.discountType === 'percentage'
      ? percentageOf(subtotal, coupon.discountValue)
      : coupon.discountValue;

  const capped = coupon.maxDiscountAmount === null ? raw : Math.min(raw, coupon.maxDiscountAmount);

  // A coupon may never turn an order into a payout.
  return clampDiscount(capped, subtotal);
}

/**
 * Decides whether a coupon may be used, and for how much.
 *
 * The checks are ordered so the customer gets the most actionable reason:
 * existence and eligibility problems are reported before the minimum-spend
 * nudge, because "spend 20 more" is only useful advice for a coupon that would
 * otherwise apply.
 */
export function evaluateCoupon(coupon: CouponRecord, context: CouponContext): CouponVerdict {
  if (!coupon.isActive || coupon.deletedAt !== null) {
    return reject(ERROR_CODES.COUPON_INACTIVE, 'This coupon is no longer available.');
  }

  if (context.now < coupon.startsAt) {
    return reject(ERROR_CODES.COUPON_NOT_STARTED, 'This coupon is not active yet.');
  }

  if (context.now > coupon.endsAt) {
    return reject(ERROR_CODES.COUPON_EXPIRED, 'This coupon has expired.');
  }

  // An empty branch list means "every branch", so only a non-empty list can
  // exclude one.
  if (coupon.branchIds.length > 0 && !coupon.branchIds.includes(context.branchId)) {
    return reject(
      ERROR_CODES.COUPON_BRANCH_NOT_ELIGIBLE,
      'This coupon cannot be used at this branch.',
    );
  }

  if (coupon.usageLimit !== null && coupon.currentUsage >= coupon.usageLimit) {
    return reject(ERROR_CODES.COUPON_USAGE_LIMIT_REACHED, 'This coupon has been fully redeemed.');
  }

  if (context.userRedemptionCount >= coupon.perUserLimit) {
    return reject(
      ERROR_CODES.COUPON_USER_LIMIT_REACHED,
      'You have already used this coupon the maximum number of times.',
    );
  }

  if (context.subtotal < coupon.minOrderAmount) {
    return reject(
      ERROR_CODES.COUPON_MIN_ORDER_NOT_MET,
      'Your order is below the minimum for this coupon.',
    );
  }

  const discount = computeCouponDiscount(coupon, context.subtotal);

  // A coupon that takes nothing off is a worse experience than a clear refusal,
  // because the customer would see it "accepted" and the total unchanged.
  if (discount === 0) {
    return reject(
      ERROR_CODES.COUPON_MIN_ORDER_NOT_MET,
      'This coupon would not reduce your order total.',
    );
  }

  return { valid: true, discount };
}

function reject(code: ErrorCode, message: string): CouponVerdict {
  return { valid: false, code, message };
}
