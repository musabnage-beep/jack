import { describe, expect, it } from 'vitest';

import { adjustStockSchema, upsertBranchProductSchema } from '../schemas/catalog.js';
import { passwordSchema, saudiPhoneSchema } from '../schemas/common.js';
import { checkoutSchema, createCouponSchema } from '../schemas/order.js';

describe('saudiPhoneSchema', () => {
  it.each([
    ['0512345678', '+966512345678'],
    ['+966512345678', '+966512345678'],
    ['00966512345678', '+966512345678'],
    ['512345678', '+966512345678'],
    ['05 1234 5678', '+966512345678'],
    ['05-1234-5678', '+966512345678'],
  ])('normalises %s to %s', (input, expected) => {
    expect(saudiPhoneSchema.parse(input)).toBe(expected);
  });

  it.each(['0412345678', '051234567', '05123456789', '', 'not-a-phone'])('rejects %s', (input) => {
    expect(saudiPhoneSchema.safeParse(input).success).toBe(false);
  });
});

describe('passwordSchema', () => {
  it('accepts a compliant password', () => {
    expect(passwordSchema.safeParse('Jack$Market1').success).toBe(true);
  });

  it.each(['short1A', 'alllowercase1', 'ALLUPPERCASE1', 'NoDigitsHere'])('rejects %s', (input) => {
    expect(passwordSchema.safeParse(input).success).toBe(false);
  });
});

describe('checkoutSchema', () => {
  const base = {
    branchId: '11111111-1111-4111-8111-111111111111',
    paymentMethod: 'cod' as const,
  };

  it('requires an address for delivery', () => {
    const result = checkoutSchema.safeParse({ ...base, fulfillmentType: 'delivery' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['addressId']);
    }
  });

  it('allows pickup without an address', () => {
    expect(checkoutSchema.safeParse({ ...base, fulfillmentType: 'pickup' }).success).toBe(true);
  });

  it('uppercases the coupon code', () => {
    const result = checkoutSchema.parse({
      ...base,
      fulfillmentType: 'pickup',
      couponCode: 'welcome10',
    });
    expect(result.couponCode).toBe('WELCOME10');
  });

  it('rejects a fractional expectedTotal', () => {
    const result = checkoutSchema.safeParse({
      ...base,
      fulfillmentType: 'pickup',
      expectedTotal: 123.45,
    });
    expect(result.success).toBe(false);
  });
});

describe('createCouponSchema', () => {
  const base = {
    code: 'welcome10',
    discountType: 'percentage' as const,
    discountValue: 1000,
    startsAt: '2026-01-01T00:00:00.000Z',
    endsAt: '2026-12-31T00:00:00.000Z',
  };

  it('uppercases the code', () => {
    expect(createCouponSchema.parse(base).code).toBe('WELCOME10');
  });

  it('rejects an end date before the start date', () => {
    const result = createCouponSchema.safeParse({
      ...base,
      startsAt: '2026-12-31T00:00:00.000Z',
      endsAt: '2026-01-01T00:00:00.000Z',
    });
    expect(result.success).toBe(false);
  });

  it('rejects a percentage above 100%', () => {
    expect(createCouponSchema.safeParse({ ...base, discountValue: 10_001 }).success).toBe(false);
  });

  it('allows a fixed discount larger than 10000 halalas', () => {
    const result = createCouponSchema.safeParse({
      ...base,
      discountType: 'fixed',
      discountValue: 25_000,
    });
    expect(result.success).toBe(true);
  });
});

describe('inventory schemas', () => {
  const ids = {
    branchId: '11111111-1111-4111-8111-111111111111',
    productId: '22222222-2222-4222-8222-222222222222',
  };

  it('never accepts negative stock', () => {
    const result = upsertBranchProductSchema.safeParse({
      ...ids,
      price: 1000,
      stockQuantity: -1,
    });
    expect(result.success).toBe(false);
  });

  it('requires exactly one of delta or absoluteQuantity', () => {
    expect(adjustStockSchema.safeParse({ ...ids, reason: 'restock' }).success).toBe(false);
    expect(
      adjustStockSchema.safeParse({ ...ids, reason: 'stock_take', delta: 5, absoluteQuantity: 5 })
        .success,
    ).toBe(false);
  });

  it('only allows an absolute count during a stock take', () => {
    expect(
      adjustStockSchema.safeParse({ ...ids, reason: 'restock', absoluteQuantity: 40 }).success,
    ).toBe(false);
    expect(
      adjustStockSchema.safeParse({ ...ids, reason: 'stock_take', absoluteQuantity: 40 }).success,
    ).toBe(true);
  });

  it('accepts a negative delta for damage', () => {
    expect(adjustStockSchema.safeParse({ ...ids, reason: 'damaged', delta: -3 }).success).toBe(
      true,
    );
  });

  it('rejects a zero delta', () => {
    expect(adjustStockSchema.safeParse({ ...ids, reason: 'restock', delta: 0 }).success).toBe(
      false,
    );
  });
});
