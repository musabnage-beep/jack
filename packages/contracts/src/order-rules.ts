/**
 * Pure order rules shared by the API, the dashboards and the Flutter client.
 *
 * These decide *whether* something may happen. The transitions themselves live in
 * order-state-machine.ts. Keeping both pure means the button a client renders and
 * the answer the server gives are produced by the same code, so the two can never
 * drift into disagreeing about what an order allows.
 */

import { ERROR_CODES, type ErrorCode } from './errors.js';
import {
  isOfflinePaymentMethod,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from './enums.js';
import { CUSTOMER_CANCELLABLE_STATUSES } from './order-state-machine.js';
import type { Halalas } from './money.js';

export type CancellationVerdict =
  { allowed: true } | { allowed: false; code: ErrorCode; message: string };

export type CustomerCancelContext = {
  status: OrderStatus;
  placedAt: Date;
  now: Date;
  /**
   * Grace period in minutes, from `orders.cancellation_window_minutes`.
   * Zero means the window is not time-limited, only status-limited.
   */
  windowMinutes: number;
};

/**
 * A customer may call off an order they have only just placed.
 *
 * Two independent gates apply, and both must pass. The status gate is the real
 * protection: once the branch starts assembling the basket it has committed
 * perishable stock, and undoing that is a staff decision rather than a tap. The
 * time gate exists for the case where nobody at the branch has touched the order
 * for hours - the store should not be ambushed by a cancellation on an order it
 * has long since built its day around.
 */
export function canCustomerCancel(context: CustomerCancelContext): CancellationVerdict {
  if (!CUSTOMER_CANCELLABLE_STATUSES.includes(context.status)) {
    return {
      allowed: false,
      code: ERROR_CODES.ORDER_NOT_CANCELLABLE,
      message:
        'The branch has already started preparing this order. Please call the store to cancel it.',
    };
  }

  if (context.windowMinutes > 0) {
    const elapsedMinutes = (context.now.getTime() - context.placedAt.getTime()) / 60_000;
    if (elapsedMinutes > context.windowMinutes) {
      return {
        allowed: false,
        code: ERROR_CODES.ORDER_NOT_CANCELLABLE,
        message: `Orders can only be cancelled within ${String(context.windowMinutes)} minutes of being placed. Please call the store.`,
      };
    }
  }

  return { allowed: true };
}

/**
 * What an order's payment status is the instant it is placed.
 *
 * Nothing is ever born `paid`. Cash is collected at the door and card payments are
 * confirmed by the provider's webhook, so in both cases the truth arrives later
 * and from somewhere else.
 */
export function initialPaymentStatus(): PaymentStatus {
  return 'pending';
}

/**
 * Whether handing the goods over settles the bill.
 *
 * Only for cash: the employee has the money in their hand at that moment. A card
 * order that reaches the door unpaid stays unpaid, because marking it settled
 * here would invent a payment the provider never confirmed.
 */
export function settlesOnDelivery(method: PaymentMethod): boolean {
  return isOfflinePaymentMethod(method);
}

/**
 * Whether a cancelled order's money must be given back.
 *
 * Cash that was never collected needs no refund; anything the provider has
 * actually taken does.
 */
export function requiresRefundOnCancel(paymentStatus: PaymentStatus): boolean {
  return paymentStatus === 'paid' || paymentStatus === 'authorized';
}

/**
 * Guards against the customer confirming a total the server no longer agrees with.
 *
 * The client sends what it displayed; this only ever *rejects*. The server's own
 * figure is the one that would be charged, so silently taking a different amount
 * than the screen showed would be the one outcome worse than an error.
 */
export function hasPriceDrifted(expectedTotal: Halalas | undefined, actualTotal: Halalas): boolean {
  return expectedTotal !== undefined && expectedTotal !== actualTotal;
}
