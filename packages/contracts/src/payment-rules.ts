/**
 * Pure payment rules shared by the API, the dashboards and the Flutter client.
 *
 * The recurring theme is that the API never decides on its own that money has
 * moved. A payment's terminal status arrives from the provider, and the only
 * question this file answers is whether a given announcement is one the payment
 * is allowed to hear. Webhooks are delivered more than once, and sometimes out
 * of order, so "already applied" and "arrived too late" must both be recognised
 * and both be harmless.
 */

import { ERROR_CODES, type ErrorCode } from './errors.js';
import {
  isOfflinePaymentMethod,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from './enums.js';
import type { Halalas } from './money.js';

/**
 * A payment attempt that can never change again.
 *
 * A failed attempt is finished as an *attempt* - the customer retries with a new
 * one rather than resurrecting this row - and a fully refunded payment has
 * nothing left to give back.
 */
export const TERMINAL_PAYMENT_STATUSES: readonly PaymentStatus[] = ['failed', 'refunded'];

export function isTerminalPaymentStatus(status: PaymentStatus): boolean {
  return TERMINAL_PAYMENT_STATUSES.includes(status);
}

/**
 * The only forward moves a single payment attempt may make.
 *
 * Money travels one way: authorised before captured, captured before refunded.
 * Nothing here allows a status to walk backwards, which is what makes a late
 * webhook safe to receive.
 */
const PAYMENT_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  pending: ['authorized', 'paid', 'failed'],
  authorized: ['paid', 'failed', 'refunded'],
  paid: ['partially_refunded', 'refunded'],
  // A second partial refund is still a partial refund.
  partially_refunded: ['partially_refunded', 'refunded'],
  failed: [],
  refunded: [],
};

export function canApplyPaymentStatus(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

/**
 * Why an incoming provider status is, or is not, worth acting on.
 *
 * Neither refusal is an error. A provider that retries until it is acknowledged
 * must be acknowledged, so the caller's job on `apply: false` is to record that
 * the event was seen and change nothing.
 */
export type PaymentUpdateVerdict =
  { apply: true } | { apply: false; reason: 'duplicate' | 'out_of_order' };

export function classifyPaymentUpdate(
  current: PaymentStatus,
  incoming: PaymentStatus,
): PaymentUpdateVerdict {
  // The same news twice - the common case, since providers retry on any
  // response they did not like the look of.
  if (current === incoming) return { apply: false, reason: 'duplicate' };

  // `authorized` arriving after `paid` is the classic reordering. Applying it
  // would un-capture a payment the provider has already taken.
  if (!canApplyPaymentStatus(current, incoming)) return { apply: false, reason: 'out_of_order' };

  return { apply: true };
}

/**
 * Cash needs no online payment. Asking a card provider to charge a customer who
 * is going to hand notes to an employee would create a charge nobody intended.
 */
export function requiresPaymentIntent(method: PaymentMethod): boolean {
  return !isOfflinePaymentMethod(method);
}

export type PaymentVerdict =
  { allowed: true } | { allowed: false; code: ErrorCode; message: string };

/**
 * Whether an order may be sent to the payment provider at all.
 *
 * Guards the two ways a second charge could be created by accident: paying an
 * order that has already been settled, and paying one that no longer exists as
 * a commitment.
 */
export function canStartPayment(context: {
  method: PaymentMethod;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
}): PaymentVerdict {
  if (!requiresPaymentIntent(context.method)) {
    return {
      allowed: false,
      code: ERROR_CODES.PAYMENT_METHOD_UNAVAILABLE,
      message: 'This order is paid in cash when it is handed over. There is nothing to pay now.',
    };
  }

  if (context.orderStatus === 'cancelled') {
    return {
      allowed: false,
      code: ERROR_CODES.ORDER_ALREADY_TERMINAL,
      message: 'This order has been cancelled and cannot be paid for.',
    };
  }

  if (context.paymentStatus !== 'pending') {
    return {
      allowed: false,
      code: ERROR_CODES.PAYMENT_ALREADY_SETTLED,
      message: 'This order has already been paid for.',
    };
  }

  return { allowed: true };
}

/**
 * What an order's payment status becomes when one of its attempts lands on
 * `attempt`.
 *
 * A failed attempt leaves the order *payable*, not failed: the customer's card
 * was declined, so they may reasonably try another one. Recording the order
 * itself as failed would close a door that is still open.
 */
export function orderPaymentStatusAfterAttempt(attempt: PaymentStatus): PaymentStatus {
  return attempt === 'failed' ? 'pending' : attempt;
}

export type RefundVerdict =
  | { allowed: true; refundedTotal: Halalas; resultingStatus: PaymentStatus }
  | { allowed: false; code: ErrorCode; message: string };

/**
 * Whether money may be given back, and what the payment looks like afterwards.
 *
 * The sum of refunds may never exceed what was actually collected - that is the
 * whole point of tracking `alreadyRefunded` rather than trusting each request in
 * isolation, since two concurrent partial refunds could otherwise each look
 * affordable while together exceeding the payment.
 */
export function evaluateRefund(context: {
  paymentStatus: PaymentStatus;
  paidAmount: Halalas;
  alreadyRefunded: Halalas;
  requested: Halalas;
}): RefundVerdict {
  if (context.paymentStatus !== 'paid' && context.paymentStatus !== 'partially_refunded') {
    return {
      allowed: false,
      code: ERROR_CODES.REFUND_NOT_ALLOWED,
      message: 'Nothing has been collected for this order, so there is nothing to refund.',
    };
  }

  if (context.requested <= 0) {
    return {
      allowed: false,
      code: ERROR_CODES.REFUND_NOT_ALLOWED,
      message: 'A refund must be for more than zero.',
    };
  }

  const remaining = context.paidAmount - context.alreadyRefunded;
  if (context.requested > remaining) {
    return {
      allowed: false,
      code: ERROR_CODES.REFUND_EXCEEDS_PAID_AMOUNT,
      message: `Only ${String(remaining)} halalas of this payment remain refundable.`,
    };
  }

  const refundedTotal = context.alreadyRefunded + context.requested;
  return {
    allowed: true,
    refundedTotal,
    resultingStatus: refundedTotal === context.paidAmount ? 'refunded' : 'partially_refunded',
  };
}
