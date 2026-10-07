import { describe, expect, it } from 'vitest';

import { hashBody } from '../idempotency.service';

describe('hashBody', () => {
  it('treats the same request as the same request', () => {
    expect(hashBody({ branchId: 'b1', paymentMethod: 'cod' })).toBe(
      hashBody({ branchId: 'b1', paymentMethod: 'cod' }),
    );
  });

  it('ignores field order, which no client controls deliberately', () => {
    expect(hashBody({ a: 1, b: 2 })).toBe(hashBody({ b: 2, a: 1 }));
  });

  it('separates requests that differ anywhere', () => {
    expect(hashBody({ branchId: 'b1' })).not.toBe(hashBody({ branchId: 'b2' }));
  });

  it('distinguishes a coupon from no coupon', () => {
    expect(hashBody({ couponCode: null })).not.toBe(hashBody({ couponCode: 'SAVE10' }));
  });

  it('treats an absent field and an undefined one as the same request', () => {
    expect(hashBody({ branchId: 'b1', notes: undefined })).toBe(hashBody({ branchId: 'b1' }));
  });

  it('does not confuse a null with a missing value', () => {
    expect(hashBody({ notes: null })).not.toBe(hashBody({}));
  });

  it('respects array order, which is meaningful', () => {
    expect(hashBody({ items: [1, 2] })).not.toBe(hashBody({ items: [2, 1] }));
  });

  it('does not confuse the number 1 with the string "1"', () => {
    expect(hashBody({ quantity: 1 })).not.toBe(hashBody({ quantity: '1' }));
  });

  it('handles nested objects rather than flattening them away', () => {
    expect(hashBody({ a: { b: 1 } })).not.toBe(hashBody({ a: { b: 2 } }));
    expect(hashBody({ a: { b: 1, c: 2 } })).toBe(hashBody({ a: { c: 2, b: 1 } }));
  });
});
