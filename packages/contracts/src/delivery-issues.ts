/**
 * What a driver says when a delivery stops going to plan, and what happens next.
 *
 * The whole module exists to keep one rule enforceable: reporting a problem is
 * not a decision about the order. A driver who taps "العميل لا يرد" has told the
 * branch something; they have not cancelled anything, failed anything, or
 * released themselves from the delivery. The order sits exactly where it was and
 * somebody in the branch decides what happens to it.
 *
 * That is why there is no mapping from an issue type to an order action anywhere
 * in this file. The temptation is obvious - `customer_unreachable` looks like it
 * could auto-fail after twenty minutes - and it is the single worst thing this
 * feature could do: a driver standing at the right door with a sleeping baby
 * inside would watch the order cancel itself, and the stock, the money and the
 * customer's evening all move on a timer nobody pressed.
 */

/* --------------------------------- types ---------------------------------- */

/**
 * The seven things that actually go wrong, as a closed list.
 *
 * Free text alone would be easier to build and useless to read: a branch cannot
 * filter, count or act on three hundred sentences, and the one question a
 * supervisor asks at the end of a week - "which addresses keep failing" - needs
 * a column, not a paragraph. The note is still there for the particulars.
 *
 * `other` is last and is not a dumping ground: it is the honest answer when the
 * list does not fit, and `reportDeliveryIssueSchema` requires a note for it
 * precisely because a bare `other` tells the branch nothing at all.
 */
export const DELIVERY_ISSUE_TYPES = [
  'customer_unreachable',
  'wrong_address',
  'customer_postponed',
  'store_delayed',
  'delivery_attempt_failed',
  'order_problem',
  'other',
] as const;
export type DeliveryIssueType = (typeof DELIVERY_ISSUE_TYPES)[number];

/** The driver's words, as the driver app and both dashboards print them. */
export const DELIVERY_ISSUE_TYPE_LABELS_AR: Record<DeliveryIssueType, string> = {
  customer_unreachable: 'العميل لا يرد',
  wrong_address: 'العنوان غير صحيح',
  customer_postponed: 'العميل طلب التأجيل',
  store_delayed: 'المتجر متأخر',
  delivery_attempt_failed: 'تعذر التسليم',
  order_problem: 'مشكلة في الطلب',
  other: 'مشكلة أخرى',
};

/* -------------------------------- statuses -------------------------------- */

/**
 * Three states, and the middle one is the point.
 *
 * `acknowledged` means a named employee has read it and is dealing with it. It
 * buys nothing technically and everything operationally: without it a driver
 * waiting at a wrong address has no way to tell "nobody has looked at this" from
 * "someone is on the phone to the customer right now", and the only thing they
 * can do about that ambiguity is report it again.
 *
 * There is no `cancelled` or `failed` here. Closing an issue and closing an
 * order are different acts performed through different routes, and collapsing
 * them would be the auto-cancellation this module refuses to do.
 */
export const DELIVERY_ISSUE_STATUSES = ['open', 'acknowledged', 'resolved'] as const;
export type DeliveryIssueStatus = (typeof DELIVERY_ISSUE_STATUSES)[number];

export const DELIVERY_ISSUE_STATUS_LABELS_AR: Record<DeliveryIssueStatus, string> = {
  open: 'لم يُراجع',
  acknowledged: 'قيد المعالجة',
  resolved: 'مُغلق',
};

/** Still waiting on a human. What a branch's "needs attention" count is made of. */
export function isDeliveryIssueOpen(status: DeliveryIssueStatus): boolean {
  return status !== 'resolved';
}

/* --------------------------------- dedupe --------------------------------- */

/**
 * The value that makes a double tap harmless.
 *
 * Stored in a nullable unique column that holds this string while the issue is
 * unresolved and `null` once it is closed, which encodes exactly the rule worth
 * having: *one open report of one kind per driver per order*. Postgres permits
 * any number of nulls in a unique index, so a problem that genuinely recurs
 * after the branch dealt with it can be reported again - while a driver on a bad
 * connection hammering the button cannot fill a dispatcher's screen with seven
 * copies of the same sentence.
 *
 * A timestamp here would defeat the whole thing, and a constraint on the three
 * columns alone would go too far the other way: the same address can be wrong
 * twice on two different days, and the second report is real news.
 */
export function deliveryIssueOpenKey(input: {
  orderId: string;
  courierId: string;
  type: DeliveryIssueType;
}): string {
  return `${input.orderId}:${input.courierId}:${input.type}`;
}
