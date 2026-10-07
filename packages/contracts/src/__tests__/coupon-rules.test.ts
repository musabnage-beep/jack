import { describe, expect, it } from 'vitest';

import { computeCouponDiscount, evaluateCoupon, type CouponRecord } from '../coupon-rules.js';
import { ERROR_CODES } from '../errors.js';

const NOW = new Date('2026-06-15T10:00:00Z');

/** A coupon that passes every check, so a failing test names the one field it changed. */
function coupon(overrides: Partial<CouponRecord> = {}): CouponRecord {
  return {
    code: 'SAVE10',
    discountType: 'percentage',
    discountValue: 1000, // 10%
    maxDiscountAmount: null,
    minOrderAmount: 0,
    startsAt: new Date('2026-06-01T00:00:00Z'),
    endsAt: new Date('2026-06-30T00:00:00Z'),
    usageLimit: null,
    currentUsage: 0,
    perUserLimit: 1,
    isActive: true,
    deletedAt: null,
    branchIds: [],
    ...overrides,
  };
}

const context = {
  subtotal: 10_000,
  branchId: 'branch-1',
  userRedemptionCount: 0,
  now: NOW,
};

describe('computeCouponDiscount', () => {
  it('takes a percentage of the subtotal', () => {
    expect(computeCouponDiscount(coupon({ discountValue: 1500 }), 10_000)).toBe(1500);
  });

  it('takes a fixed amount at face value', () => {
    expect(
      computeCouponDiscount(coupon({ discountType: 'fixed', discountValue: 2500 }), 10_000),
    ).toBe(2500);
  });

  it('caps a percentage at the maximum discount', () => {
    // 50% of 100 SAR is 50 SAR, but the coupon promises at most 20 SAR.
    const capped = computeCouponDiscount(
      coupon({ discountValue: 5000, maxDiscountAmount: 2000 }),
      10_000,
    );
    expect(capped).toBe(2000);
  });

  it('never discounts more than the order is worth', () => {
    // A 100 SAR voucher against a 30 SAR basket must not create a refund.
    const discount = computeCouponDiscount(
      coupon({ discountType: 'fixed', discountValue: 10_000 }),
      3_000,
    );
    expect(discount).toBe(3_000);
  });

  it('returns an integer for an awkward percentage', () => {
    // 3.33% of 9999 halalas is 333.0 - not a whole number before rounding.
    const discount = computeCouponDiscount(coupon({ discountValue: 333 }), 9_999);
    expect(Number.isInteger(discount)).toBe(true);
  });
});

describe('evaluateCoupon', () => {
  it('accepts a coupon that clears every check', () => {
    expect(evaluateCoupon(coupon(), context)).toEqual({ valid: true, discount: 1000 });
  });

  it('refuses a coupon an admin has switched off', () => {
    const verdict = evaluateCoupon(coupon({ isActive: false }), context);
    expect(verdict).toMatchObject({ valid: false, code: ERROR_CODES.COUPON_INACTIVE });
  });

  it('refuses a coupon that has been deleted', () => {
    const verdict = evaluateCoupon(coupon({ deletedAt: new Date() }), context);
    expect(verdict).toMatchObject({ valid: false, code: ERROR_CODES.COUPON_INACTIVE });
  });

  it('distinguishes "not yet" from "too late"', () => {
    const early = evaluateCoupon(coupon({ startsAt: new Date('2026-07-01T00:00:00Z') }), context);
    const late = evaluateCoupon(coupon({ endsAt: new Date('2026-06-01T00:00:00Z') }), context);

    expect(early).toMatchObject({ code: ERROR_CODES.COUPON_NOT_STARTED });
    expect(late).toMatchObject({ code: ERROR_CODES.COUPON_EXPIRED });
  });

  it('treats an empty branch list as every branch', () => {
    expect(evaluateCoupon(coupon({ branchIds: [] }), context)).toMatchObject({ valid: true });
  });

  it('refuses a branch the coupon does not name', () => {
    const verdict = evaluateCoupon(coupon({ branchIds: ['branch-2'] }), context);
    expect(verdict).toMatchObject({ code: ERROR_CODES.COUPON_BRANCH_NOT_ELIGIBLE });
  });

  it('refuses once the global redemption budget is spent', () => {
    const verdict = evaluateCoupon(coupon({ usageLimit: 100, currentUsage: 100 }), context);
    expect(verdict).toMatchObject({ code: ERROR_CODES.COUPON_USAGE_LIMIT_REACHED });
  });

  it('allows the very last redemption', () => {
    const verdict = evaluateCoupon(coupon({ usageLimit: 100, currentUsage: 99 }), context);
    expect(verdict).toMatchObject({ valid: true });
  });

  it('refuses a customer who has already used their allowance', () => {
    const verdict = evaluateCoupon(coupon({ perUserLimit: 2 }), {
      ...context,
      userRedemptionCount: 2,
    });
    expect(verdict).toMatchObject({ code: ERROR_CODES.COUPON_USER_LIMIT_REACHED });
  });

  it('refuses a basket below the coupon minimum', () => {
    const verdict = evaluateCoupon(coupon({ minOrderAmount: 20_000 }), context);
    expect(verdict).toMatchObject({ code: ERROR_CODES.COUPON_MIN_ORDER_NOT_MET });
  });

  it('accepts a basket exactly at the minimum', () => {
    const verdict = evaluateCoupon(coupon({ minOrderAmount: 10_000 }), context);
    expect(verdict).toMatchObject({ valid: true });
  });

  it('refuses rather than silently applying a discount of nothing', () => {
    // 0.001% of 1 halala rounds to zero; "applied" with no change would confuse.
    const verdict = evaluateCoupon(coupon({ discountValue: 1 }), { ...context, subtotal: 10 });
    expect(verdict).toMatchObject({ valid: false });
  });

  it('reports eligibility before the spend-more nudge', () => {
    // Both the branch and the minimum are wrong; telling the customer to spend
    // more would send them shopping for a coupon they still could not use.
    const verdict = evaluateCoupon(
      coupon({ branchIds: ['branch-2'], minOrderAmount: 50_000 }),
      context,
    );
    expect(verdict).toMatchObject({ code: ERROR_CODES.COUPON_BRANCH_NOT_ELIGIBLE });
  });
});
