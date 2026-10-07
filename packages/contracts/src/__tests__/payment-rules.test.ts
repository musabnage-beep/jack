import { describe, expect, it } from 'vitest';

import {
  canApplyPaymentStatus,
  canStartPayment,
  classifyPaymentUpdate,
  evaluateRefund,
  isTerminalPaymentStatus,
  orderPaymentStatusAfterAttempt,
  requiresPaymentIntent,
} from '../payment-rules.js';
import { PAYMENT_STATUSES } from '../enums.js';

describe('canApplyPaymentStatus', () => {
  it('lets a payment be authorised and then captured', () => {
    expect(canApplyPaymentStatus('pending', 'authorized')).toBe(true);
    expect(canApplyPaymentStatus('authorized', 'paid')).toBe(true);
  });

  it('lets a captured payment be given back', () => {
    expect(canApplyPaymentStatus('paid', 'refunded')).toBe(true);
    expect(canApplyPaymentStatus('paid', 'partially_refunded')).toBe(true);
    expect(canApplyPaymentStatus('partially_refunded', 'partially_refunded')).toBe(true);
  });

  it('never lets money travel backwards', () => {
    expect(canApplyPaymentStatus('paid', 'authorized')).toBe(false);
    expect(canApplyPaymentStatus('paid', 'pending')).toBe(false);
    expect(canApplyPaymentStatus('refunded', 'paid')).toBe(false);
  });

  it('will not revive a failed attempt', () => {
    // The customer retries with a new payment; this one is finished.
    for (const status of PAYMENT_STATUSES) {
      expect(canApplyPaymentStatus('failed', status)).toBe(false);
    }
  });

  it('treats every status as a known one', () => {
    for (const from of PAYMENT_STATUSES) {
      expect(() => canApplyPaymentStatus(from, 'paid')).not.toThrow();
    }
  });
});

describe('isTerminalPaymentStatus', () => {
  it('closes the door only on failure and a full refund', () => {
    expect(isTerminalPaymentStatus('failed')).toBe(true);
    expect(isTerminalPaymentStatus('refunded')).toBe(true);
    expect(isTerminalPaymentStatus('paid')).toBe(false);
    expect(isTerminalPaymentStatus('partially_refunded')).toBe(false);
  });
});

describe('classifyPaymentUpdate', () => {
  it('acts on genuine news', () => {
    expect(classifyPaymentUpdate('pending', 'paid')).toEqual({ apply: true });
  });

  it('recognises the same news twice as a duplicate, not an error', () => {
    // Providers retry until acknowledged, so this is the common case.
    expect(classifyPaymentUpdate('paid', 'paid')).toEqual({ apply: false, reason: 'duplicate' });
  });

  it('recognises an authorisation arriving after the capture', () => {
    expect(classifyPaymentUpdate('paid', 'authorized')).toEqual({
      apply: false,
      reason: 'out_of_order',
    });
  });

  it('ignores a late failure for a payment already taken', () => {
    expect(classifyPaymentUpdate('paid', 'failed').apply).toBe(false);
  });
});

describe('requiresPaymentIntent', () => {
  it('asks the provider for everything except cash', () => {
    expect(requiresPaymentIntent('card')).toBe(true);
    expect(requiresPaymentIntent('apple_pay')).toBe(true);
    expect(requiresPaymentIntent('stc_pay')).toBe(true);
    expect(requiresPaymentIntent('cod')).toBe(false);
  });
});

describe('canStartPayment', () => {
  const base = { method: 'card', orderStatus: 'pending', paymentStatus: 'pending' } as const;

  it('allows a fresh card order to be paid', () => {
    expect(canStartPayment(base)).toEqual({ allowed: true });
  });

  it('refuses to charge a cash order', () => {
    const verdict = canStartPayment({ ...base, method: 'cod' });
    expect(verdict).toMatchObject({ allowed: false, code: 'PAYMENT_METHOD_UNAVAILABLE' });
  });

  it('refuses to charge for a cancelled order', () => {
    const verdict = canStartPayment({ ...base, orderStatus: 'cancelled' });
    expect(verdict).toMatchObject({ allowed: false, code: 'ORDER_ALREADY_TERMINAL' });
  });

  it('refuses a second charge for an order already paid', () => {
    const verdict = canStartPayment({ ...base, paymentStatus: 'paid' });
    expect(verdict).toMatchObject({ allowed: false, code: 'PAYMENT_ALREADY_SETTLED' });
  });

  it('refuses while an authorisation is outstanding', () => {
    // Charging again here would place two holds on the same card.
    expect(canStartPayment({ ...base, paymentStatus: 'authorized' }).allowed).toBe(false);
  });
});

describe('orderPaymentStatusAfterAttempt', () => {
  it('mirrors a successful attempt onto the order', () => {
    expect(orderPaymentStatusAfterAttempt('paid')).toBe('paid');
    expect(orderPaymentStatusAfterAttempt('authorized')).toBe('authorized');
  });

  it('leaves the order payable after a declined card', () => {
    // The customer may try a different card; the order itself has not failed.
    expect(orderPaymentStatusAfterAttempt('failed')).toBe('pending');
  });
});

describe('evaluateRefund', () => {
  const paid = { paymentStatus: 'paid', paidAmount: 10_000, alreadyRefunded: 0 } as const;

  it('gives back part of a payment and says so', () => {
    expect(evaluateRefund({ ...paid, requested: 2_500 })).toEqual({
      allowed: true,
      refundedTotal: 2_500,
      resultingStatus: 'partially_refunded',
    });
  });

  it('marks a payment fully refunded when the last halala goes back', () => {
    expect(evaluateRefund({ ...paid, alreadyRefunded: 7_500, requested: 2_500 })).toEqual({
      allowed: true,
      refundedTotal: 10_000,
      resultingStatus: 'refunded',
    });
  });

  it('counts what was already given back, not just this request', () => {
    // Two partial refunds could each look affordable while together exceeding
    // the payment, which is why the running total is what is checked.
    const verdict = evaluateRefund({ ...paid, alreadyRefunded: 8_000, requested: 2_500 });
    expect(verdict).toMatchObject({ allowed: false, code: 'REFUND_EXCEEDS_PAID_AMOUNT' });
  });

  it('says how much is actually left', () => {
    const verdict = evaluateRefund({ ...paid, alreadyRefunded: 8_000, requested: 2_500 });
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.message).toContain('2000');
  });

  it('refuses to refund an order nobody has paid for', () => {
    const verdict = evaluateRefund({
      paymentStatus: 'pending',
      paidAmount: 10_000,
      alreadyRefunded: 0,
      requested: 100,
    });
    expect(verdict).toMatchObject({ allowed: false, code: 'REFUND_NOT_ALLOWED' });
  });

  it('refuses to refund a payment that already went back in full', () => {
    const verdict = evaluateRefund({
      paymentStatus: 'refunded',
      paidAmount: 10_000,
      alreadyRefunded: 10_000,
      requested: 100,
    });
    expect(verdict.allowed).toBe(false);
  });

  it('refuses a refund of nothing', () => {
    expect(evaluateRefund({ ...paid, requested: 0 })).toMatchObject({
      allowed: false,
      code: 'REFUND_NOT_ALLOWED',
    });
  });
});
