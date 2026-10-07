import { describe, expect, it } from 'vitest';

import {
  MoneyError,
  clampDiscount,
  computeOrderTotals,
  multiplyByQuantity,
  percentToBasisPoints,
  percentageOf,
  resolveDeliveryFee,
  sarToHalalas,
  sum,
} from '../money.js';

const VAT_15 = 1500;

describe('sarToHalalas', () => {
  it.each([
    [0, 0],
    [1, 100],
    [12.35, 1235],
    [0.1, 10],
    [0.01, 1],
    [1999.99, 199_999],
    ['49.95', 4995],
  ])('converts %s SAR to %i halalas', (input, expected) => {
    expect(sarToHalalas(input)).toBe(expected);
  });

  it('survives binary float artefacts', () => {
    // 12.35 * 100 === 1234.9999999999998 in IEEE-754.
    expect(sarToHalalas(12.35)).toBe(1235);
    expect(sarToHalalas(1.005)).toBe(101);
  });

  it('rejects non-finite input', () => {
    expect(() => sarToHalalas(Number.NaN)).toThrow(MoneyError);
    expect(() => sarToHalalas('abc')).toThrow(MoneyError);
  });

  it('rejects negative amounts', () => {
    expect(() => sarToHalalas(-1)).toThrow(MoneyError);
  });
});

describe('percentToBasisPoints', () => {
  it.each([
    [0, 0],
    [15, 1500],
    [12.5, 1250],
    [100, 10_000],
    [0.01, 1],
    ['7.5', 750],
  ])('converts %s%% to %i basis points', (input, expected) => {
    expect(percentToBasisPoints(input)).toBe(expected);
  });

  it('survives binary float artefacts', () => {
    expect(percentToBasisPoints(12.35)).toBe(1235);
    expect(percentToBasisPoints(1.005)).toBe(101);
  });

  it('round-trips through percentageOf', () => {
    expect(percentageOf(20_000, percentToBasisPoints(12.5))).toBe(2500);
  });

  it('rejects non-finite input', () => {
    expect(() => percentToBasisPoints(Number.NaN)).toThrow(MoneyError);
    expect(() => percentToBasisPoints('abc')).toThrow(MoneyError);
  });

  it('leaves the legal range to the schema that asked', () => {
    // Deliberately not a MoneyError: "how much is too much" differs between a
    // coupon and a VAT rate, and only the schema knows which one is asking.
    expect(percentToBasisPoints(250)).toBe(25_000);
    expect(percentToBasisPoints(-5)).toBe(-500);
  });
});

describe('primitives', () => {
  it('rejects fractional halalas', () => {
    expect(() => sum([100.5])).toThrow(/integer number of halalas/);
  });

  it('rejects a zero or fractional quantity', () => {
    expect(() => multiplyByQuantity(500, 0)).toThrow(MoneyError);
    expect(() => multiplyByQuantity(500, 1.5)).toThrow(MoneyError);
  });

  it('computes percentages in basis points', () => {
    expect(percentageOf(10_000, 1500)).toBe(1500);
    expect(percentageOf(333, 1500)).toBe(50); // 49.95 -> 50
    expect(percentageOf(1, 1500)).toBe(0);
  });

  it('rejects a percentage above 100%', () => {
    expect(() => percentageOf(1000, 10_001)).toThrow(MoneyError);
  });

  it('never lets a discount exceed the subtotal', () => {
    expect(clampDiscount(50_000, 10_000)).toBe(10_000);
    expect(clampDiscount(2_000, 10_000)).toBe(2_000);
  });
});

describe('computeOrderTotals - VAT-exclusive pricing', () => {
  it('adds VAT on top of subtotal + delivery - discount', () => {
    const totals = computeOrderTotals({
      subtotal: 10_000,
      discount: 0,
      deliveryFee: 1_500,
      vatBasisPoints: VAT_15,
      pricesIncludeVat: false,
    });

    expect(totals.taxableAmount).toBe(11_500);
    expect(totals.vatAmount).toBe(1_725);
    expect(totals.total).toBe(13_225);
  });

  it('applies the discount before VAT', () => {
    const totals = computeOrderTotals({
      subtotal: 10_000,
      discount: 2_000,
      deliveryFee: 0,
      vatBasisPoints: VAT_15,
      pricesIncludeVat: false,
    });

    expect(totals.discount).toBe(2_000);
    expect(totals.taxableAmount).toBe(8_000);
    expect(totals.vatAmount).toBe(1_200);
    expect(totals.total).toBe(9_200);
  });
});

describe('computeOrderTotals - VAT-inclusive pricing (Saudi retail default)', () => {
  it('extracts VAT rather than adding it', () => {
    const totals = computeOrderTotals({
      subtotal: 11_500,
      discount: 0,
      deliveryFee: 0,
      vatBasisPoints: VAT_15,
      pricesIncludeVat: true,
    });

    expect(totals.total).toBe(11_500);
    expect(totals.vatAmount).toBe(1_500);
    expect(totals.taxableAmount - totals.vatAmount).toBe(10_000);
  });

  it('keeps the total equal to the taxable amount', () => {
    const totals = computeOrderTotals({
      subtotal: 8_733,
      discount: 1_200,
      deliveryFee: 999,
      vatBasisPoints: VAT_15,
      pricesIncludeVat: true,
    });

    expect(totals.total).toBe(totals.taxableAmount);
    expect(totals.total).toBe(8_733 - 1_200 + 999);
  });
});

describe('computeOrderTotals - invariants', () => {
  it('always returns integers', () => {
    for (let subtotal = 0; subtotal < 3_000; subtotal += 137) {
      for (const deliveryFee of [0, 1, 999, 1_500]) {
        for (const discount of [0, 7, 250]) {
          for (const inclusive of [true, false]) {
            const totals = computeOrderTotals({
              subtotal,
              discount,
              deliveryFee,
              vatBasisPoints: VAT_15,
              pricesIncludeVat: inclusive,
            });
            for (const [key, value] of Object.entries(totals)) {
              if (typeof value === 'number') {
                expect(Number.isInteger(value), `${key} = ${value}`).toBe(true);
                expect(value).toBeGreaterThanOrEqual(0);
              }
            }
          }
        }
      }
    }
  });

  it('is monotonic in subtotal', () => {
    let previous = -1;
    for (let subtotal = 0; subtotal <= 100_000; subtotal += 1_111) {
      const { total } = computeOrderTotals({
        subtotal,
        discount: 0,
        deliveryFee: 0,
        vatBasisPoints: VAT_15,
        pricesIncludeVat: false,
      });
      expect(total).toBeGreaterThanOrEqual(previous);
      previous = total;
    }
  });

  it('charges no VAT when the rate is zero', () => {
    const totals = computeOrderTotals({
      subtotal: 10_000,
      discount: 0,
      deliveryFee: 500,
      vatBasisPoints: 0,
      pricesIncludeVat: false,
    });
    expect(totals.vatAmount).toBe(0);
    expect(totals.total).toBe(10_500);
  });

  it('rejects an out-of-range VAT rate', () => {
    expect(() =>
      computeOrderTotals({
        subtotal: 100,
        discount: 0,
        deliveryFee: 0,
        vatBasisPoints: 12_000,
        pricesIncludeVat: false,
      }),
    ).toThrow(MoneyError);
  });

  it('rejects a fractional subtotal outright', () => {
    expect(() =>
      computeOrderTotals({
        subtotal: 100.4,
        discount: 0,
        deliveryFee: 0,
        vatBasisPoints: VAT_15,
        pricesIncludeVat: false,
      }),
    ).toThrow(MoneyError);
  });
});

describe('resolveDeliveryFee', () => {
  it('is free for pickup', () => {
    expect(
      resolveDeliveryFee({
        fulfillmentType: 'pickup',
        branchDeliveryFee: 1_500,
        freeDeliveryThreshold: null,
        subtotalAfterDiscount: 100,
      }),
    ).toBe(0);
  });

  it('charges the branch fee below the threshold', () => {
    expect(
      resolveDeliveryFee({
        fulfillmentType: 'delivery',
        branchDeliveryFee: 1_500,
        freeDeliveryThreshold: 10_000,
        subtotalAfterDiscount: 9_999,
      }),
    ).toBe(1_500);
  });

  it('waives the fee at exactly the threshold', () => {
    expect(
      resolveDeliveryFee({
        fulfillmentType: 'delivery',
        branchDeliveryFee: 1_500,
        freeDeliveryThreshold: 10_000,
        subtotalAfterDiscount: 10_000,
      }),
    ).toBe(0);
  });

  it('always charges when no threshold is configured', () => {
    expect(
      resolveDeliveryFee({
        fulfillmentType: 'delivery',
        branchDeliveryFee: 1_500,
        freeDeliveryThreshold: null,
        subtotalAfterDiscount: 1_000_000,
      }),
    ).toBe(1_500);
  });
});
