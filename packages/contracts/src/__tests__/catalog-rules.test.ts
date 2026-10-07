import { describe, expect, it } from 'vitest';

import {
  displayCompareAtPrice,
  distanceMeters,
  effectivePrice,
  isOpenAt,
  isPurchasable,
  isValidQuantityStep,
} from '../catalog-rules.js';

describe('effectivePrice', () => {
  it('prefers the branch override', () => {
    expect(effectivePrice({ branchPrice: 450, basePrice: 500 })).toBe(450);
  });

  it('falls back to the catalog price when the branch does not override', () => {
    expect(effectivePrice({ branchPrice: null, basePrice: 500 })).toBe(500);
  });

  it('treats a zero override as a real price, not as "unset"', () => {
    expect(effectivePrice({ branchPrice: 0, basePrice: 500 })).toBe(0);
  });
});

describe('isPurchasable', () => {
  const stocked = { isAvailable: true, stockQuantity: 5 };

  it('allows an active, available, in-stock product', () => {
    expect(
      isPurchasable({ productIsActive: true, productDeletedAt: null, branchProduct: stocked }),
    ).toBe(true);
  });

  it('refuses a product the branch does not stock at all', () => {
    expect(
      isPurchasable({ productIsActive: true, productDeletedAt: null, branchProduct: null }),
    ).toBe(false);
  });

  it('refuses zero stock', () => {
    expect(
      isPurchasable({
        productIsActive: true,
        productDeletedAt: null,
        branchProduct: { isAvailable: true, stockQuantity: 0 },
      }),
    ).toBe(false);
  });

  it('refuses a branch that has switched the product off despite stock', () => {
    expect(
      isPurchasable({
        productIsActive: true,
        productDeletedAt: null,
        branchProduct: { isAvailable: false, stockQuantity: 99 },
      }),
    ).toBe(false);
  });

  it('refuses a deactivated or soft-deleted product', () => {
    expect(
      isPurchasable({ productIsActive: false, productDeletedAt: null, branchProduct: stocked }),
    ).toBe(false);
    expect(
      isPurchasable({
        productIsActive: true,
        productDeletedAt: new Date(),
        branchProduct: stocked,
      }),
    ).toBe(false);
  });

  it('never reports negative stock as purchasable', () => {
    expect(
      isPurchasable({
        productIsActive: true,
        productDeletedAt: null,
        branchProduct: { isAvailable: true, stockQuantity: -1 },
      }),
    ).toBe(false);
  });
});

describe('displayCompareAtPrice', () => {
  it('shows a genuine strike-through price', () => {
    expect(displayCompareAtPrice(600, 450)).toBe(600);
  });

  it('hides a "was" price that is not actually higher', () => {
    expect(displayCompareAtPrice(400, 450)).toBeNull();
    expect(displayCompareAtPrice(450, 450)).toBeNull();
  });

  it('passes null through', () => {
    expect(displayCompareAtPrice(null, 450)).toBeNull();
  });
});

describe('isValidQuantityStep', () => {
  it('accepts any positive integer when the step is 1', () => {
    expect(isValidQuantityStep(1, 1)).toBe(true);
    expect(isValidQuantityStep(7, 1)).toBe(true);
  });

  it('enforces the sold-by step', () => {
    expect(isValidQuantityStep(250, 250)).toBe(true);
    expect(isValidQuantityStep(500, 250)).toBe(true);
    expect(isValidQuantityStep(300, 250)).toBe(false);
  });

  it('rejects zero, negatives and fractions', () => {
    expect(isValidQuantityStep(0, 1)).toBe(false);
    expect(isValidQuantityStep(-2, 1)).toBe(false);
    expect(isValidQuantityStep(1.5, 1)).toBe(false);
  });
});

describe('distanceMeters', () => {
  it('is zero for the same point', () => {
    expect(
      distanceMeters({ latitude: 18.2, longitude: 42.5 }, { latitude: 18.2, longitude: 42.5 }),
    ).toBe(0);
  });

  it('is symmetric', () => {
    const abha = { latitude: 18.2164, longitude: 42.5053 };
    const jazan = { latitude: 16.8892, longitude: 42.5611 };
    expect(distanceMeters(abha, jazan)).toBe(distanceMeters(jazan, abha));
  });

  it('matches the known Abha-Jazan separation within 1%', () => {
    const metres = distanceMeters(
      { latitude: 18.2164, longitude: 42.5053 },
      { latitude: 16.8892, longitude: 42.5611 },
    );
    // ~147.7 km great-circle.
    expect(metres).toBeGreaterThan(146_000);
    expect(metres).toBeLessThan(149_000);
  });

  it('returns whole metres', () => {
    const metres = distanceMeters(
      { latitude: 18.2, longitude: 42.5 },
      { latitude: 18.3, longitude: 42.6 },
    );
    expect(Number.isInteger(metres)).toBe(true);
  });
});

describe('isOpenAt', () => {
  const week = (
    overrides: Partial<
      Record<number, { opensAt: string; closesAt: string; isClosed: boolean }>
    > = {},
  ) =>
    Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      opensAt: '08:00',
      closesAt: '23:00',
      isClosed: false,
      ...overrides[dayOfWeek],
    }));

  it('is open inside the window', () => {
    expect(isOpenAt(week(), { dayOfWeek: 1, minutes: 12 * 60 })).toBe(true);
  });

  it('is shut before opening and at closing time exactly', () => {
    expect(isOpenAt(week(), { dayOfWeek: 1, minutes: 7 * 60 + 59 })).toBe(false);
    expect(isOpenAt(week(), { dayOfWeek: 1, minutes: 23 * 60 })).toBe(false);
  });

  it('honours a day marked closed', () => {
    const hours = week({ 5: { opensAt: '08:00', closesAt: '23:00', isClosed: true } });
    expect(isOpenAt(hours, { dayOfWeek: 5, minutes: 12 * 60 })).toBe(false);
  });

  it('handles a shift that runs past midnight', () => {
    const hours = week({ 4: { opensAt: '16:00', closesAt: '02:00', isClosed: false } });
    expect(isOpenAt(hours, { dayOfWeek: 4, minutes: 23 * 60 })).toBe(true);
    expect(isOpenAt(hours, { dayOfWeek: 4, minutes: 1 * 60 })).toBe(true);
    expect(isOpenAt(hours, { dayOfWeek: 4, minutes: 10 * 60 })).toBe(false);
  });

  it('fails closed when the day has no entry', () => {
    expect(isOpenAt([], { dayOfWeek: 3, minutes: 12 * 60 })).toBe(false);
  });

  it('fails closed on a malformed time rather than guessing', () => {
    const hours = [{ dayOfWeek: 0, opensAt: '8am', closesAt: '23:00', isClosed: false }];
    expect(isOpenAt(hours, { dayOfWeek: 0, minutes: 12 * 60 })).toBe(false);
  });
});
