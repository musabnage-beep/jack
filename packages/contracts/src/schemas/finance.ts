import { z } from 'zod';

import { COD_COLLECTION_STATUSES, EARNINGS_PERIODS } from '../earnings-rules.js';
import { paginationQuerySchema, uuidSchema } from './common.js';
import type { CodCollectionStatus, DriverCompensation, EarningsPeriod } from '../earnings-rules.js';
import type { Halalas } from '../money.js';
import type { PaymentMethod, PaymentStatus } from '../enums.js';

/* --------------------------------- earnings -------------------------------- */

/**
 * One period's worth of work and money.
 *
 * Four figures that must never be added to each other, and they are in one
 * object precisely so the names are read together:
 *
 *  * `earnings` - what the business owes this driver for these deliveries. The
 *    only figure here that is the driver's own money.
 *  * `deliveryFees` - what the store charged customers for delivery on them.
 *    Context for the first number, and usually larger than it.
 *  * `orderValue` - what the goods were worth. Nothing to do with pay; it is
 *    here because a driver asked to carry four thousand riyals of stock has a
 *    legitimate interest in knowing they did.
 *  * `cashCollected` - notes taken at doors in this period. Not income. It is a
 *    debt to the branch and the driver hands it over.
 *
 * `cashOutstanding` is the subset of `cashCollected` that nobody has counted in
 * yet. It is a figure about *now* measured over a past window, which is odd
 * enough to be worth saying: last month's outstanding cash is cash from last
 * month that is still missing today, and it should be zero.
 */
export type EarningsWindowDto = {
  period: EarningsPeriod;
  /** Half-open: `from` inclusive, `to` exclusive. Riyadh midnights. */
  from: string;
  to: string;
  deliveredOrders: number;
  earnings: Halalas;
  deliveryFees: Halalas;
  orderValue: Halalas;
  cashCollected: Halalas;
  cashOutstanding: Halalas;
};

/**
 * A driver's own money, as their home screen asks for it.
 *
 * Three windows in one response because the app shows all three at once and
 * three round trips would let them disagree with each other across a midnight.
 *
 * `cashInHand` is deliberately not one of the windows. It is every unsettled
 * collection this driver holds regardless of when it was taken, which is the
 * figure they actually owe the branch tonight - a driver who forgot to settle
 * last Thursday still has that money, and a window-bounded total would quietly
 * forgive it.
 *
 * `compensation` is echoed back so the app can explain the number rather than
 * just show it. A driver who can read "15 SAR per delivery plus the fee" trusts
 * the total; a driver shown a bare figure opens a dispute.
 */
export type DriverEarningsSummaryDto = {
  windows: EarningsWindowDto[];
  cashInHand: Halalas;
  unsettledCollections: number;
  compensation: DriverCompensation;
};

export const earningsSummaryQuerySchema = z.object({
  /** Overridable only in tests and support tooling; defaults to the server clock. */
  asOf: z.string().datetime().optional(),
});
export type EarningsSummaryQuery = z.infer<typeof earningsSummaryQuerySchema>;

export const earningsPeriodSchema = z.enum(EARNINGS_PERIODS);

/* -------------------------------- collection ------------------------------- */

/**
 * One order's worth of cash, from the door to the till.
 *
 * `expectedAmount` and `collectedAmount` are both here and are both real. They
 * are equal in every ordinary case, and the case where they are not is the only
 * reason a branch reads this screen.
 *
 * `paymentStatus` is carried alongside, unflattened, because this record is the
 * answer to "has the money arrived" and the order's payment status is the answer
 * to "is the order paid". Keeping both visible on one row is how an employee
 * sees that a delivered order can be unpaid and that is not a bug.
 */
export type CodCollectionDto = {
  id: string;
  orderId: string;
  orderNumber: string;
  branchId: string;
  courierId: string;
  courierName: string;
  status: CodCollectionStatus;
  expectedAmount: Halalas;
  collectedAmount: Halalas;
  /** Collected minus expected. Zero on every well-behaved handover. */
  variance: Halalas;
  collectedAt: string;
  settlementId: string | null;
  settledAt: string | null;
  /** Set only on a voided row. Why the debt stopped being owed. */
  voidedAt: string | null;
  voidReason: string | null;
  /** The order's own payment status, which `collected` does not move. */
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
};

/**
 * "This cash is not coming."
 *
 * The order was written off, or the customer was refunded in cash at the
 * counter out of the same notes. Either way the driver no longer owes it and
 * no till will ever see it, so neither `collected` nor `settled` is true.
 *
 * The reason is required and has no default. A voided collection erases a debt
 * the business had recorded against a named person, and an erased debt with
 * nothing written next to it is indistinguishable from the money being taken.
 */
export const voidCollectionSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});
export type VoidCollectionInput = z.infer<typeof voidCollectionSchema>;

export const collectionQuerySchema = paginationQuerySchema.extend({
  status: z.enum(COD_COLLECTION_STATUSES).optional(),
  courierId: uuidSchema.optional(),
  /**
   * Admins name a branch; branch staff may not. Omitting it as branch staff
   * means "mine", and naming somebody else's is a scope violation rather than a
   * wider result set.
   */
  branchId: uuidSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type CollectionQuery = z.infer<typeof collectionQuerySchema>;

/* -------------------------------- settlement ------------------------------- */

/**
 * The branch counting a driver's cash in.
 *
 * `totalAmount` and `collectionCount` are summed by the server from the rows it
 * settled, never taken from the request. A settlement whose total a client could
 * name would be a settlement a client could understate, and the understatement
 * would look exactly like a correct record.
 *
 * `reference` is free text for whatever the branch writes on the slip - a till
 * number, a deposit reference, an envelope. It is evidence for a human and is
 * never parsed.
 */
export type CashSettlementDto = {
  id: string;
  branchId: string;
  courierId: string;
  courierName: string;
  totalAmount: Halalas;
  collectionCount: number;
  settledAt: string;
  settledById: string | null;
  settledByName: string | null;
  reference: string | null;
  note: string | null;
};

/**
 * "I have counted this driver's cash."
 *
 * The request names a driver and nothing else about the money. Which collections
 * are included is the server's decision - every outstanding one for that driver
 * at that branch - so there is no way to phrase a settlement that covers some of
 * the cash and silently leaves the rest looking settled.
 */
export const createSettlementSchema = z.object({
  courierId: uuidSchema,
  branchId: uuidSchema.optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});
export type CreateSettlementInput = z.infer<typeof createSettlementSchema>;

export const settlementQuerySchema = paginationQuerySchema.extend({
  courierId: uuidSchema.optional(),
  branchId: uuidSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type SettlementQuery = z.infer<typeof settlementQuerySchema>;

/* ---------------------------------- report --------------------------------- */

/** One driver's line on the branch's cash report. */
export type CourierCashRowDto = {
  courierId: string;
  courierName: string;
  deliveredOrders: number;
  earnings: Halalas;
  cashCollected: Halalas;
  cashOutstanding: Halalas;
  outstandingCollections: number;
  /** When this driver last handed cash in. Null for one who never has. */
  lastSettledAt: string | null;
};

/**
 * What a branch manager needs to close a day.
 *
 * `cashOutstanding` is the number this page exists for: money the business has
 * earned, has recorded, and does not yet have. It is reported per driver because
 * that is who it is recoverable from, and the branch total is the sum of those
 * rows rather than an independently computed figure - two routes to one number
 * is two numbers.
 *
 * `onlineRevenue` sits beside it so nobody reads the cash figures as the day's
 * takings. Card orders were settled by the provider before the driver touched
 * them and appear in no collection row at all.
 */
export type BranchFinanceReportDto = {
  branchId: string;
  from: string;
  to: string;
  deliveredOrders: number;
  /** Gross value of delivered orders, however they were paid. */
  deliveredValue: Halalas;
  /** Of that, the part already settled by a payment provider. */
  onlineRevenue: Halalas;
  cashCollected: Halalas;
  cashSettled: Halalas;
  cashOutstanding: Halalas;
  driverEarnings: Halalas;
  couriers: CourierCashRowDto[];
};

export const financeReportQuerySchema = z.object({
  branchId: uuidSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type FinanceReportQuery = z.infer<typeof financeReportQuerySchema>;
