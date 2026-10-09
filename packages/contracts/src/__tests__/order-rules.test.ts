import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '../errors.js';
import {
  canCustomerCancel,
  collectsCashOnDelivery,
  hasPriceDrifted,
  initialPaymentStatus,
  requiresRefundOnCancel,
} from '../order-rules.js';
import type { OrderStatus } from '../enums.js';

const PLACED = new Date('2026-06-15T10:00:00Z');

function context(overrides: Partial<Parameters<typeof canCustomerCancel>[0]> = {}) {
  return {
    status: 'pending' as OrderStatus,
    placedAt: PLACED,
    now: new Date(PLACED.getTime() + 60_000),
    windowMinutes: 15,
    ...overrides,
  };
}

describe('canCustomerCancel', () => {
  it('allows a customer to call off an order the branch has not touched', () => {
    expect(canCustomerCancel(context())).toEqual({ allowed: true });
  });

  it('still allows it once the branch has merely accepted the order', () => {
    expect(canCustomerCancel(context({ status: 'confirmed' })).allowed).toBe(true);
  });

  it('refuses once the basket is being assembled', () => {
    const verdict = canCustomerCancel(context({ status: 'preparing' }));
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.code).toBe(ERROR_CODES.ORDER_NOT_CANCELLABLE);
  });

  it('points the customer at the store rather than leaving them stuck', () => {
    const verdict = canCustomerCancel(context({ status: 'out_for_delivery' }));
    expect(verdict.allowed === false && verdict.message).toContain('call the store');
  });

  it('refuses to reopen an order that is already finished', () => {
    expect(canCustomerCancel(context({ status: 'delivered' })).allowed).toBe(false);
    expect(canCustomerCancel(context({ status: 'cancelled' })).allowed).toBe(false);
  });

  it('refuses once the grace period has run out', () => {
    const verdict = canCustomerCancel(context({ now: new Date(PLACED.getTime() + 16 * 60_000) }));
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.message).toContain('15 minutes');
  });

  it('allows a cancellation on the last second of the window', () => {
    const verdict = canCustomerCancel(context({ now: new Date(PLACED.getTime() + 15 * 60_000) }));
    expect(verdict.allowed).toBe(true);
  });

  it('treats a zero window as no time limit at all, not as no time at all', () => {
    const verdict = canCustomerCancel(
      context({ windowMinutes: 0, now: new Date(PLACED.getTime() + 86_400_000) }),
    );
    expect(verdict.allowed).toBe(true);
  });

  it('applies the status gate even inside the time window', () => {
    // The clock is generous here; the branch has still started cooking.
    const verdict = canCustomerCancel(context({ status: 'ready', windowMinutes: 0 }));
    expect(verdict.allowed).toBe(false);
  });
});

describe('payment lifecycle', () => {
  it('never creates an order that is already paid', () => {
    expect(initialPaymentStatus()).toBe('pending');
  });

  it('expects notes to change hands at the door on a cash order', () => {
    expect(collectsCashOnDelivery('cod')).toBe(true);
  });

  it('expects no cash at the door on an order already paid through a provider', () => {
    expect(collectsCashOnDelivery('card')).toBe(false);
    expect(collectsCashOnDelivery('apple_pay')).toBe(false);
    expect(collectsCashOnDelivery('stc_pay')).toBe(false);
  });

  it('refunds only money that was actually taken', () => {
    expect(requiresRefundOnCancel('paid')).toBe(true);
    expect(requiresRefundOnCancel('authorized')).toBe(true);
    expect(requiresRefundOnCancel('pending')).toBe(false);
    expect(requiresRefundOnCancel('failed')).toBe(false);
  });
});

describe('hasPriceDrifted', () => {
  it('accepts a client that agrees with the server', () => {
    expect(hasPriceDrifted(10_000, 10_000)).toBe(false);
  });

  it('catches a client showing a stale total', () => {
    expect(hasPriceDrifted(9_000, 10_000)).toBe(true);
  });

  it('catches a total that drifted in the customer\u2019s favour too', () => {
    // Charging less than the server computed is still a figure nobody agreed to.
    expect(hasPriceDrifted(11_000, 10_000)).toBe(true);
  });

  it('lets a client that made no claim through', () => {
    expect(hasPriceDrifted(undefined, 10_000)).toBe(false);
  });

  it('does not treat a genuinely free order as a missing claim', () => {
    expect(hasPriceDrifted(0, 0)).toBe(false);
    expect(hasPriceDrifted(0, 10_000)).toBe(true);
  });
});
