/**
 * What the server sends to a phone, and what the phone shows.
 *
 * The wording lives here rather than in the API for the same reason the state
 * machine does: it is a product decision, it has to be identical wherever it is
 * rendered, and it is far easier to assert as a pure function than as a side
 * effect of a database transaction.
 *
 * The one rule worth stating outright is that a notification is a *copy* of
 * something already true in the database, never the thing itself. A driver whose
 * phone is in a drawer still has the order; the push is how they find out
 * sooner, not how they are assigned. Everything here is therefore safe to drop,
 * duplicate or deliver late, and nothing downstream may assume otherwise.
 */

import { HALALAS_PER_SAR } from './money.js';
import type { Halalas } from './money.js';
import type { PaymentMethod } from './enums.js';

/* --------------------------------- devices -------------------------------- */

export const DEVICE_PLATFORMS = ['android', 'ios', 'web'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/* ------------------------------ notifications ----------------------------- */

export const NOTIFICATION_TYPES = [
  /** A dispatcher has given this driver an order. */
  'order_assigned',
  /** The order was taken back and given to somebody else. */
  'order_reassigned',
  /** The branch cancelled an order the driver was holding. */
  'order_cancelled',
  /** Sent to the customer: the driver is outside and there is a code to read out. */
  'driver_arrived',
  /** Sent to the customer: the order has been handed over. */
  'order_delivered',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * A notification ready to be stored and sent.
 *
 * `data` is flat and entirely strings because that is all FCM will carry: a
 * nested object silently becomes `[object Object]` on the handset. The deep
 * link the app follows is assembled from these keys rather than sent as a URL,
 * so a malformed one cannot navigate the app somewhere unintended.
 */
export type NotificationPayload = {
  type: NotificationType;
  titleAr: string;
  bodyAr: string;
  data: Record<string, string>;
  /**
   * The key that makes sending twice harmless.
   *
   * A unique index on this column is what actually enforces it; the value only
   * has to be stable for "the same event" and different for a genuinely new one.
   * Assignment keys name both the order and the driver, so re-notifying the same
   * driver about the same order is suppressed while handing it to somebody else
   * is not.
   */
  dedupeKey: string;
};

/** The facts a driver needs before deciding whether to accept. */
export type AssignmentNotificationInput = {
  orderId: string;
  orderNumber: string;
  courierId: string;
  branchName: string;
  /** The customer's district, which is as much of the address as this may carry. */
  customerArea: string;
  total: Halalas;
  paymentMethod: PaymentMethod;
  /** True when the order was taken off another driver to give to this one. */
  isReassignment?: boolean;
};

/**
 * Arabic money, formatted the way the Driver App formats it.
 *
 * Deliberately not `formatHalalas`, which goes through `Intl` and renders
 * Arabic-Indic digits under `ar-SA`. The notification sits directly above the
 * order card in the app's own list, and two different renderings of the same
 * riyal figure an inch apart reads as a bug even when both are correct.
 */
function money(halalas: Halalas): string {
  return `${(halalas / HALALAS_PER_SAR).toFixed(2)} ر.س`;
}

const PAYMENT_METHOD_AR: Record<PaymentMethod, string> = {
  cod: 'دفع عند الاستلام',
  card: 'مدفوع - بطاقة',
  apple_pay: 'مدفوع - Apple Pay',
  stc_pay: 'مدفوع - STC Pay',
  wallet: 'مدفوع - محفظة',
};

/**
 * The assignment push.
 *
 * Every fact the brief requires is in the body and not merely in `data`, because
 * `data` is only readable once the app is open and the entire point of this
 * message is to be useful on a lock screen. A driver should be able to decide
 * whether to pull over and accept without unlocking the phone.
 *
 * The address is reduced to a district. A lock screen is the least private
 * surface the product has - it renders over a locked handset, to whoever is
 * holding it - and a customer's street and building number have no business
 * there. The driver gets the full address inside the app, after accepting.
 */
export function assignmentNotification(input: AssignmentNotificationInput): NotificationPayload {
  const reassigned = input.isReassignment === true;

  return {
    type: reassigned ? 'order_reassigned' : 'order_assigned',
    titleAr: reassigned ? 'تم تحويل طلب إليك' : 'طلب جديد',
    bodyAr: [
      `طلب ${input.orderNumber}`,
      input.branchName,
      input.customerArea,
      money(input.total),
      PAYMENT_METHOD_AR[input.paymentMethod],
    ].join(' • '),
    data: {
      type: reassigned ? 'order_reassigned' : 'order_assigned',
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      branchName: input.branchName,
      customerArea: input.customerArea,
      total: String(input.total),
      paymentMethod: input.paymentMethod,
      screen: 'order',
    },
    dedupeKey: assignmentDedupeKey(input.orderId, input.courierId),
  };
}

/**
 * One assignment of one order to one driver.
 *
 * Not timestamped, on purpose. A dispatcher who reassigns an order away and then
 * changes their mind gets no second buzz, which is the correct trade: the driver
 * still has the order in their list either way, and a phone that buzzes twice
 * for one delivery is how drivers learn to ignore it.
 */
export function assignmentDedupeKey(orderId: string, courierId: string): string {
  return `order_assigned:${orderId}:${courierId}`;
}

/**
 * The customer's "he's outside" push.
 *
 * The code is not in it, and that is the whole design of this message. A
 * notification renders on a locked handset to whoever is holding it, which is the
 * least private surface the product has; a delivery code on a lock screen is a
 * delivery code readable by the person who picked the phone up off the table, and
 * the one thing the code is for is proving that the customer was there. So this
 * says come and look, and the code lives behind the lock on the order screen the
 * customer then opens.
 *
 * Timestamped by the arrival, so a driver who arrives, gives up, and is sent back
 * out buzzes the customer again - unlike an assignment, where a second buzz about
 * the same order is noise. Here the second buzz is the point.
 */
export function driverArrivedNotification(input: {
  orderId: string;
  orderNumber: string;
  arrivedAt: Date;
}): NotificationPayload {
  return {
    type: 'driver_arrived',
    titleAr: 'المندوب عند بابك',
    bodyAr: `طلب ${input.orderNumber} • افتح التطبيق لرؤية رمز التسليم`,
    data: {
      type: 'driver_arrived',
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      screen: 'order',
    },
    dedupeKey: `driver_arrived:${input.orderId}:${input.arrivedAt.toISOString()}`,
  };
}

/**
 * The customer's receipt.
 *
 * Keyed on the order alone: an order is delivered once, and a second one of these
 * would mean something has gone wrong that a push cannot fix.
 */
export function orderDeliveredNotification(input: {
  orderId: string;
  orderNumber: string;
}): NotificationPayload {
  return {
    type: 'order_delivered',
    titleAr: 'تم تسليم طلبك بنجاح',
    bodyAr: `طلب ${input.orderNumber}`,
    data: {
      type: 'order_delivered',
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      screen: 'order',
    },
    dedupeKey: `order_delivered:${input.orderId}`,
  };
}
