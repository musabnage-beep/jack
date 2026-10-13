import { z } from 'zod';

import {
  ADDRESS_LABELS,
  DISCOUNT_TYPES,
  DRIVER_AVAILABILITY,
  FULFILLMENT_TYPES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type AddressLabel,
  type DiscountType,
  type DriverAvailability,
  type FulfillmentType,
  type OrderStatus,
  type ProductUnit,
} from '../enums.js';
import { ORDER_ACTIONS } from '../order-state-machine.js';
import {
  coordinatesSchema,
  halalasSchema,
  localeSchema,
  paginationQuerySchema,
  positiveIntSchema,
  saudiPhoneSchema,
  uuidSchema,
  type LocalizedText,
} from './common.js';
import type { Halalas } from '../money.js';

/* -------------------------------- addresses -------------------------------- */

export const createAddressSchema = z.object({
  label: z.enum(ADDRESS_LABELS).default('home'),
  recipientName: z.string().trim().min(2).max(80),
  recipientPhone: saudiPhoneSchema,
  city: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  street: z.string().trim().min(2).max(160),
  buildingNo: z.string().trim().max(20).nullable().optional(),
  apartmentNo: z.string().trim().max(20).nullable().optional(),
  /** Saudi National Address short code, e.g. "RRRD2929". */
  additionalNumber: z.string().trim().max(20).nullable().optional(),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}$/, 'Postal code must be 5 digits')
    .nullable()
    .optional(),
  notes: z.string().trim().max(300).nullable().optional(),
  coordinates: coordinatesSchema,
  isDefault: z.boolean().default(false),
});
export type CreateAddressInput = z.infer<typeof createAddressSchema>;

export const updateAddressSchema = createAddressSchema.partial();
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;

export type AddressDto = {
  id: string;
  label: AddressLabel;
  recipientName: string;
  recipientPhone: string;
  city: string;
  district: string;
  street: string;
  buildingNo: string | null;
  apartmentNo: string | null;
  additionalNumber: string | null;
  postalCode: string | null;
  notes: string | null;
  latitude: number;
  longitude: number;
  isDefault: boolean;
  createdAt: string;
};

/* ----------------------------------- cart ---------------------------------- */

/**
 * The cart is server-owned. The client sends product ids and quantities only —
 * never a price. Prices are re-read on every read of the cart so a stale client
 * cannot present an outdated total.
 */
export const addCartItemSchema = z.object({
  productId: uuidSchema,
  quantity: positiveIntSchema.max(99, 'Maximum 99 units per line'),
});
export type AddCartItemInput = z.infer<typeof addCartItemSchema>;

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(99),
});
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;

export const setCartBranchSchema = z.object({
  branchId: uuidSchema,
  /** Required acknowledgement that switching branches clears incompatible lines. */
  confirmClearIncompatibleItems: z.boolean().default(false),
});
export type SetCartBranchInput = z.infer<typeof setCartBranchSchema>;

/* --------------------------------- quoting --------------------------------- */

/** Pre-checkout price preview. Runs the identical money engine as checkout. */
export const quoteOrderSchema = z.object({
  branchId: uuidSchema,
  fulfillmentType: z.enum(FULFILLMENT_TYPES).default('delivery'),
  addressId: uuidSchema.nullable().optional(),
  couponCode: z.string().trim().min(3).max(32).toUpperCase().nullable().optional(),
});
export type QuoteOrderInput = z.infer<typeof quoteOrderSchema>;

/**
 * A cart line as the API renders it.
 *
 * The price is resolved live from the branch shelf on every read, so a client
 * that has been open for an hour cannot present a stale total. `availableQuantity`
 * is included because "you asked for 5, we have 2" is the only message that lets
 * the customer fix the cart without guessing.
 */
export type CartLine = {
  id: string;
  productId: string;
  name: LocalizedText;
  sku: string;
  imageUrl: string | null;
  unit: ProductUnit;
  stepQuantity: number;
  quantity: number;
  unitPrice: Halalas;
  lineTotal: Halalas;
  availableQuantity: number;
  /** Null when the line is fine as it stands. */
  issue: CartLineIssue | null;
};

export type CartLineIssue = 'unavailable' | 'out_of_stock' | 'insufficient_stock';

export type CartDto = {
  /** Null until the customer adds a first item and the cart is created. */
  id: string | null;
  branchId: string;
  items: CartLine[];
  /** Distinct lines, not units - what the cart badge shows. */
  itemCount: number;
  /** Total units across every line. */
  unitCount: number;
  /** Halalas. Sums only the lines that could actually be bought. */
  subtotal: Halalas;
  /** True when at least one line blocks checkout. */
  hasIssues: boolean;
};

/** What a successfully applied coupon took off, and on what terms. */
export type CouponSummary = {
  code: string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountAmount: Halalas | null;
  minOrderAmount: Halalas;
  discount: Halalas;
};

/**
 * A rejected coupon does not fail the quote. The customer still needs to see
 * their total, alongside the reason the code did not apply.
 */
export type CouponRejection = { code: string; message: string };

export const orderTotalsSchema = z.object({
  subtotal: halalasSchema,
  discount: halalasSchema,
  taxableAmount: halalasSchema,
  vatAmount: halalasSchema,
  deliveryFee: halalasSchema,
  total: halalasSchema,
  vatBasisPoints: z.number().int().min(0).max(10_000),
  pricesIncludeVat: z.boolean(),
});
export type OrderTotalsDto = z.infer<typeof orderTotalsSchema>;

/**
 * The full pre-checkout answer: every number the confirmation screen shows, plus
 * the reasons checkout would be refused. `canCheckout` is computed here so no
 * client has to reassemble the rule from its parts.
 */
export type QuoteDto = {
  branchId: string;
  fulfillmentType: FulfillmentType;
  items: CartLine[];
  totals: OrderTotalsDto;
  coupon: CouponSummary | null;
  couponError: CouponRejection | null;
  minimumOrderAmount: Halalas;
  meetsMinimum: boolean;
  isBranchOpen: boolean;
  /** Null for pickup, where coverage is not a question. */
  withinCoverage: boolean | null;
  canCheckout: boolean;
  /** Machine-readable reasons `canCheckout` is false, in the order to show them. */
  blockers: QuoteBlocker[];
};

export type QuoteBlocker =
  | 'cart_empty'
  | 'item_issues'
  | 'below_minimum'
  | 'branch_closed'
  | 'out_of_coverage'
  | 'address_required';

/* -------------------------------- checkout --------------------------------- */

export const checkoutSchema = z
  .object({
    branchId: uuidSchema,
    fulfillmentType: z.enum(FULFILLMENT_TYPES).default('delivery'),
    addressId: uuidSchema.nullable().optional(),
    paymentMethod: z.enum(PAYMENT_METHODS),
    couponCode: z.string().trim().min(3).max(32).toUpperCase().nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    /**
     * Total the client displayed. Used only to detect drift and abort with
     * PRICE_CHANGED; it is never used to compute anything.
     */
    expectedTotal: halalasSchema.optional(),
    locale: localeSchema.default('ar'),
  })
  .refine((data) => data.fulfillmentType === 'pickup' || Boolean(data.addressId), {
    message: 'A delivery address is required',
    path: ['addressId'],
  });
export type CheckoutInput = z.infer<typeof checkoutSchema>;

/* --------------------------------- orders ---------------------------------- */

export const orderItemSchema = z.object({
  id: uuidSchema,
  productId: uuidSchema,
  /** Snapshot taken at checkout; the live product may have changed since. */
  productNameAr: z.string(),
  productNameEn: z.string().nullable(),
  productImageUrl: z.string().nullable(),
  sku: z.string(),
  unitPrice: halalasSchema,
  quantity: positiveIntSchema,
  lineTotal: halalasSchema,
});
export type OrderItemDto = z.infer<typeof orderItemSchema>;

/**
 * The delivery leg of an order.
 *
 * Every timestamp is nullable and they fill in strictly left to right, so the
 * last non-null one is how far the delivery has actually got. The dashboard
 * reads them rather than inferring progress from the order status, because a
 * failed delivery that is later retried moves the status backwards while these
 * stay as a record of what happened.
 */
export const orderDeliverySchema = z.object({
  /** Null once a courier has been released and before the next is named. */
  courierId: uuidSchema.nullable(),
  courierName: z.string().nullable(),
  courierPhone: z.string().nullable(),
  /** Null for an external courier with no app: they have no shift to report. */
  courierAvailability: z.enum(DRIVER_AVAILABILITY).nullable(),
  requestedAt: z.string().datetime(),
  assignedAt: z.string().datetime().nullable(),
  /** When the driver agreed to carry it. Null for an external courier. */
  acceptedAt: z.string().datetime().nullable(),
  /**
   * When the driver reached the branch counter. Null for an external courier,
   * and null for any leg collected before this was recorded - which is why the
   * gap to `pickedUpAt` is only a handover time when both are present.
   */
  atStoreAt: z.string().datetime().nullable(),
  pickedUpAt: z.string().datetime().nullable(),
  dispatchedAt: z.string().datetime().nullable(),
  arrivedAt: z.string().datetime().nullable(),
  deliveredAt: z.string().datetime().nullable(),
  failedAt: z.string().datetime().nullable(),
  failureReason: z.string().nullable(),
  /** How many drivers have handed this order back. Dispatch needs to know. */
  declineCount: z.number().int().min(0),
  /**
   * What the handover left behind, for the argument that happens afterwards.
   *
   * Null until the order is delivered, and `verifiedAt` is null on a delivery the
   * branch closed out itself - which is the point of having it. A manager asked
   * whether an order really reached the customer can tell the two apart: either
   * the customer read a code back to the driver at a known minute from a known
   * place, or somebody at the counter said so. Both are legitimate; they are not
   * the same answer and the dashboard must not render them as one.
   */
  proof: z
    .object({
      /** When the customer's own code was accepted. Null if none was used. */
      verifiedAt: z.string().datetime().nullable(),
      /**
       * Where the driver's phone last placed them, copied off the live tracking
       * columns at the moment of delivery rather than asked for again.
       *
       * Nothing is collected for this. The position was already being reported
       * every few seconds to draw the customer's map, and it is about to be
       * erased when the courier is released; taking the last reading as it goes
       * past is the difference between keeping a fact and gathering one.
       */
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      /** Optional, and absent on every delivery nobody needed a picture of. */
      imageUrl: z.string().nullable(),
      recipientNote: z.string().nullable(),
    })
    .nullable(),
  /**
   * Cash the driver took at the door, in halalas. Null on a card order and on any
   * order where no handover has happened yet.
   *
   * Emphatically not a payment status. This is the size of a debt between a driver
   * and a branch, it is recorded because the driver is carrying the notes, and it
   * says nothing about whether the branch has received them.
   */
  codCollectedAmount: halalasSchema.nullable(),
});
export type OrderDeliveryDto = z.infer<typeof orderDeliverySchema>;

export const orderSchema = z.object({
  id: uuidSchema,
  orderNumber: z.string(),
  status: z.enum(ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  paymentMethod: z.enum(PAYMENT_METHODS),
  fulfillmentType: z.enum(FULFILLMENT_TYPES),
  branchId: uuidSchema,
  customerId: uuidSchema,
  items: z.array(orderItemSchema),
  totals: orderTotalsSchema,
  couponCode: z.string().nullable(),
  notes: z.string().nullable(),
  /** Address snapshot; editing the saved address must not rewrite history. */
  deliveryAddress: z
    .object({
      recipientName: z.string(),
      recipientPhone: z.string(),
      city: z.string(),
      district: z.string(),
      street: z.string(),
      buildingNo: z.string().nullable(),
      apartmentNo: z.string().nullable(),
      notes: z.string().nullable(),
      latitude: z.number(),
      longitude: z.number(),
    })
    .nullable(),
  /**
   * The delivery leg, once one exists.
   *
   * Null for a pickup order and for a delivery order nobody has dispatched yet.
   * This is what lets the Employee Dashboard answer "who has it and where are
   * they up to" from the order it is already showing, rather than by fetching a
   * courier list and matching ids client-side.
   *
   * The driver's phone number is here on purpose and the customer's is not: an
   * employee chasing a late order needs to reach the driver, and the customer's
   * number is already on the order's own address block.
   */
  delivery: orderDeliverySchema.nullable(),
  /**
   * The code the customer reads out at the door.
   *
   * Null for everybody except the customer whose order it is, and null for them
   * too until a driver is actually standing outside. It is not withheld by
   * convention: only the customer's own order mapper ever puts a value here, so a
   * staff or driver response carries the field as `null` by construction rather
   * than by somebody remembering to strip it.
   *
   * On the order rather than behind its own endpoint because the customer's order
   * screen is already polling this object every few seconds while the delivery is
   * live. A second route would have been a second thing to authorise, and the code
   * has to appear on exactly the screen that is already open.
   */
  deliveryCode: z.string().nullable(),
  placedAt: z.string().datetime(),
  estimatedReadyAt: z.string().datetime().nullable(),
  deliveredAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  cancellationReason: z.string().nullable(),
});
export type OrderDto = z.infer<typeof orderSchema>;

export const orderStatusEventSchema = z.object({
  id: uuidSchema,
  orderId: uuidSchema,
  fromStatus: z.enum(ORDER_STATUSES).nullable(),
  toStatus: z.enum(ORDER_STATUSES),
  actorId: uuidSchema.nullable(),
  actorRole: z.enum(['customer', 'employee', 'branch_manager', 'admin', 'driver', 'system']),
  note: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type OrderStatusEventDto = z.infer<typeof orderStatusEventSchema>;

/** Employee action endpoint. The client never sends a target status. */
export const orderActionSchema = z.object({
  action: z.enum(ORDER_ACTIONS),
  /** Required for mark_courier_assigned. */
  courierId: uuidSchema.nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  /** Required for cancel. */
  reason: z.string().trim().max(300).nullable().optional(),
});
export type OrderActionInput = z.infer<typeof orderActionSchema>;

/** A customer cancelling their own order. Staff use `orderActionSchema`. */
export const cancelOrderSchema = z.object({
  reason: z.string().trim().max(300).nullable().optional(),
});
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

export const orderQuerySchema = paginationQuerySchema.extend({
  status: z.enum(ORDER_STATUSES).optional(),
  branchId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  search: z.string().trim().max(60).optional(),
});
export type OrderQuery = z.infer<typeof orderQuerySchema>;

/* ---------------------------------- stats ---------------------------------- */

/**
 * The window a report covers.
 *
 * Deliberately not an extension of `orderQuerySchema`: a report is an aggregate
 * over every order in the window, so paging and a status filter would only
 * produce a number that looks like a total but is not one.
 */
export const orderStatsQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type OrderStatsQuery = z.infer<typeof orderStatsQuerySchema>;

export type TopProductStat = {
  productId: string;
  /** Snapshot name from the order line, so a renamed product still reads right. */
  name: string;
  quantity: number;
  revenue: Halalas;
};

/**
 * Aggregated by the database over the whole window, never by page-walking the
 * list endpoint: `limit` caps at 100, so a client-side sum would quietly under-
 * report as soon as a branch had a busy day.
 */
export type OrderStatsDto = {
  /** Echoed back so a report can state the window it actually covered. */
  from: string | null;
  to: string | null;
  /** Null when an admin asked across every branch. */
  branchId: string | null;
  statusCounts: Record<OrderStatus, number>;
  totalOrders: number;
  /** Orders still moving through the fulfilment flow. */
  openOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  /** Halalas. Delivered orders only - the money the branch actually earned. */
  revenue: Halalas;
  /** Halalas. Revenue divided by delivered orders, floored. */
  averageOrderValue: Halalas;
  /** Halalas. VAT collected on delivered orders. */
  vatCollected: Halalas;
  /** Halalas. Delivery fees charged on delivered orders. */
  deliveryFees: Halalas;
  /** Halalas. Discounts given away on delivered orders. */
  discountGiven: Halalas;
  topProducts: TopProductStat[];
};

/* --------------------------------- couriers -------------------------------- */

/**
 * Who a branch may hand an order to.
 *
 * A courier is reference data by default: a name, a number and a vehicle, used by
 * employees to record who took an order. Most rows stay exactly that - an external
 * company's rider has no reason to hold a Jack Market credential.
 *
 * An administrator may separately grant one of these rows a login, which is what
 * turns it into a *driver*: the same record, now with a `user` behind it, an
 * availability the server maintains, and an app that can report on the orders
 * assigned to it. The record is deliberately the same one, so a delivery from
 * before the account existed still points at the person who carried it.
 */
export const createCourierSchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(2).max(80),
  phone: saudiPhoneSchema,
  /** Free text: "in-house", "Mrsool", "Careem" and so on. */
  provider: z.string().trim().max(60).default('in_house'),
  vehicleType: z.enum(['motorcycle', 'car', 'van', 'other']).default('motorcycle'),
  plateNumber: z.string().trim().max(20).nullable().optional(),
  isActive: z.boolean().default(true),
});
export type CreateCourierInput = z.infer<typeof createCourierSchema>;

export const updateCourierSchema = createCourierSchema.partial().omit({ branchId: true });
export type UpdateCourierInput = z.infer<typeof updateCourierSchema>;

export const courierQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  /** Defaults to true: dispatch only ever wants couriers who can be dispatched. */
  activeOnly: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});
export type CourierQuery = z.infer<typeof courierQuerySchema>;

export type CourierDto = {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  provider: string;
  vehicleType: 'motorcycle' | 'car' | 'van' | 'other';
  plateNumber: string | null;
  isActive: boolean;
  /**
   * True once an administrator has given this courier an account. The dispatch
   * screen needs the distinction: an external courier can be handed an order at
   * any time, because a person is standing there; a driver can only be handed one
   * while their own app says they are on shift.
   */
  hasLogin: boolean;
  /**
   * Null for a courier with no account. For a driver it is the state the server
   * holds, which is what `mark_courier_assigned` is checked against.
   */
  availability: DriverAvailability | null;
  /** True when a driver has stopped reporting in. Advisory - see `isStale`. */
  isStale: boolean;
};

/**
 * A courier as the dispatch screen sees them, for one particular order.
 *
 * `canAssign` is the server's own verdict, produced by the same
 * `resolveAssignment` that will run when the dispatcher clicks. The dashboard
 * therefore never has to reconstruct the rule, and - more to the point - can
 * never disagree with it. A greyed-out row carries the reason it is greyed out,
 * so the answer to "why can't I pick Ahmed?" is on screen rather than behind a
 * failed request.
 */
export type AssignableCourierDto = CourierDto & {
  canAssign: boolean;
  /** Null when `canAssign` is true. */
  reason: string | null;
  /** Null when `canAssign` is true. The machine-readable form of `reason`. */
  reasonCode: string | null;
  /** Orders this courier is carrying right now. Dispatch weighs it by eye. */
  activeOrders: number;
};

/* --------------------------------- coupons --------------------------------- */

export const createCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/, 'Use letters, digits, underscores and hyphens only'),
    discountType: z.enum(DISCOUNT_TYPES),
    /** Basis points for percentage (1500 = 15%), halalas for fixed. */
    discountValue: z.number().int().positive(),
    maxDiscountAmount: halalasSchema.nullable().optional(),
    minOrderAmount: halalasSchema.default(0),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    usageLimit: z.number().int().positive().nullable().optional(),
    perUserLimit: z.number().int().positive().default(1),
    /** Empty array means every branch. */
    branchIds: z.array(uuidSchema).default([]),
    isActive: z.boolean().default(true),
  })
  .refine((data) => new Date(data.endsAt) > new Date(data.startsAt), {
    message: 'The end date must be after the start date',
    path: ['endsAt'],
  })
  .refine((data) => data.discountType !== 'percentage' || data.discountValue <= 10_000, {
    message: 'A percentage discount cannot exceed 100%',
    path: ['discountValue'],
  });
export type CreateCouponInput = z.infer<typeof createCouponSchema>;

/**
 * What may be changed on a coupon already in circulation.
 *
 * The code and the discount type are deliberately immutable: customers may have
 * been told what "SAVE10" means, and silently redefining it would be a bait and
 * switch. Retire the coupon and issue a new one instead.
 */
export const updateCouponSchema = z.object({
  discountValue: z.number().int().positive().optional(),
  maxDiscountAmount: halalasSchema.nullable().optional(),
  minOrderAmount: halalasSchema.optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  usageLimit: z.number().int().positive().nullable().optional(),
  perUserLimit: z.number().int().positive().optional(),
  branchIds: z.array(uuidSchema).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;

export const couponQuerySchema = paginationQuerySchema.extend({
  isActive: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(32).optional(),
});
export type CouponQuery = z.infer<typeof couponQuerySchema>;

export const applyCouponSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(32),
  branchId: uuidSchema,
});
export type ApplyCouponInput = z.infer<typeof applyCouponSchema>;

/** The admin view of a coupon, including the counters an admin manages against. */
export type CouponDto = {
  id: string;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountAmount: Halalas | null;
  minOrderAmount: Halalas;
  startsAt: string;
  endsAt: string;
  usageLimit: number | null;
  currentUsage: number;
  perUserLimit: number;
  isActive: boolean;
  /** Empty means every branch. */
  branchIds: string[];
  createdAt: string;
};
