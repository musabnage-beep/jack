/**
 * Canonical enums. These names are mirrored exactly in the Prisma schema and in the
 * Flutter clients, so a rename here is a breaking change everywhere.
 */

/**
 * `driver` is the delivery role, and it is deliberately the narrowest of the five.
 *
 * It was added after the rest of the system was built, so it is worth being explicit
 * about what it is not. A driver is not a member of branch staff: every helper that
 * grants branch authority - `assertBranchAccess`, `branchFilterFor`, `resolveBranchId`
 * - tests against `BRANCH_STAFF_ROLES` and refuses anything else, so widening this
 * list does not widen those. A driver reaches exactly the orders assigned to them,
 * through endpoints that resolve the driver from the session and never from the
 * request.
 *
 * `branch_manager` is branch staff with authority over one branch's own
 * configuration - its staff list, its settings, its statistics. It is *not* a
 * junior admin: it can never name a branch other than its own, and nothing that
 * spans branches (the catalogue, coupons, global settings, the branch registry
 * itself) is open to it. Creating branches stays with `admin` alone, because a
 * branch manager who could create branches could create one it then manages.
 */
export const USER_ROLES = ['customer', 'employee', 'branch_manager', 'admin', 'driver'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * The roles that are pinned to exactly one branch and derive all of their
 * authority from it. `admin` is absent on purpose: an admin is unrestricted and
 * every helper tests for it separately, before this list is consulted.
 */
export const BRANCH_STAFF_ROLES = ['employee', 'branch_manager'] as const;
export type BranchStaffRole = (typeof BRANCH_STAFF_ROLES)[number];

export function isBranchStaffRole(role: UserRole): role is BranchStaffRole {
  return (BRANCH_STAFF_ROLES as readonly UserRole[]).includes(role);
}

/** Roles that sign in with an email and a password rather than an OTP. */
export const PASSWORD_LOGIN_ROLES: readonly UserRole[] = ['employee', 'branch_manager', 'admin'];

/**
 * Whether a driver may be handed a delivery right now.
 *
 * `busy` is not a synonym for "online, with work in hand". It is the state that makes
 * a second assignment impossible: the store carries one order per driver at a time,
 * and the distance between `online` and `busy` is the whole of that rule.
 *
 * The driver app never sends one of these. It sends an intent - go on shift, go off
 * shift - and the server decides what the resulting state is. See `driver-rules.ts`.
 */
export const DRIVER_AVAILABILITY = ['offline', 'online', 'busy'] as const;
export type DriverAvailability = (typeof DRIVER_AVAILABILITY)[number];

export const USER_STATUSES = ['active', 'suspended', 'deleted'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * Three of these describe where a driver *is* rather than the goods moving, and
 * they are the reason the list is thirteen long rather than ten.
 *
 * `driver_accepted` is the difference between an order having been *given* to a
 * driver and a driver having *taken* it. Without it, an assignment to a phone
 * that is face-down on a passenger seat is indistinguishable from one a driver
 * has read and agreed to, and a dispatcher watching the queue cannot tell which
 * of their five assignments is actually moving.
 *
 * `driver_at_store` is the driver standing at the counter with nothing in their
 * hands yet. It is the branch's cue to bring the bag out, and it is the reason
 * a packer can work a queue of five waiting riders in the order they arrived
 * rather than by whoever shouts. It also bounds the one number that tells a
 * branch it is slow: the gap between this and `picked_up` is the store's own
 * handover time, and nothing before this status can measure it.
 *
 * `arrived` is the same fact at the other end - the driver at the customer's
 * door but not yet handed over. It exists because the gap between those two can
 * be ten minutes of a customer not answering their phone, and collapsing it into
 * `out_for_delivery` loses the one fact the branch needs in order to help.
 *
 * None is skippable in the machine and none is mandatory in life: an external
 * courier with no app passes through none of them, and a driver may report
 * delivery straight from `out_for_delivery`.
 */
export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'delivery_requested',
  'courier_assigned',
  'driver_accepted',
  'driver_at_store',
  'picked_up',
  'out_for_delivery',
  'arrived',
  'delivered',
  'cancelled',
  'delivery_failed',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Statuses after which stock has been consumed and cancellation must compensate. */
export const TERMINAL_ORDER_STATUSES = ['delivered', 'cancelled'] as const;
export type TerminalOrderStatus = (typeof TERMINAL_ORDER_STATUSES)[number];

export const PAYMENT_METHODS = ['card', 'apple_pay', 'stc_pay', 'wallet', 'cod'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  'pending',
  'authorized',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const FULFILLMENT_TYPES = ['delivery', 'pickup'] as const;
export type FulfillmentType = (typeof FULFILLMENT_TYPES)[number];

export const DISCOUNT_TYPES = ['percentage', 'fixed'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const INVENTORY_MOVEMENT_REASONS = [
  'order_placed',
  'order_cancelled',
  'restock',
  'manual_adjustment',
  'damaged',
  'expired',
  'stock_take',
] as const;
export type InventoryMovementReason = (typeof INVENTORY_MOVEMENT_REASONS)[number];

export const PRODUCT_UNITS = ['piece', 'kg', 'gram', 'litre', 'ml', 'pack', 'box'] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];

export const ADDRESS_LABELS = ['home', 'work', 'other'] as const;
export type AddressLabel = (typeof ADDRESS_LABELS)[number];

export const LOCALES = ['ar', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** Cash on delivery: collected by hand at the door, reconciled by the branch after. */
export const OFFLINE_PAYMENT_METHODS: readonly PaymentMethod[] = ['cod'];

export function isOfflinePaymentMethod(method: PaymentMethod): boolean {
  return OFFLINE_PAYMENT_METHODS.includes(method);
}
