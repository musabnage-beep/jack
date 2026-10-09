import { z } from 'zod';

import { type DriverAvailability } from '../enums.js';
import { DELIVERY_CODE_LENGTH } from '../delivery-verification.js';
import { DRIVER_ORDER_ACTIONS } from '../order-state-machine.js';
import { DRIVER_SHIFT_ACTIONS } from '../driver-rules.js';
import { paginationQuerySchema } from './common.js';
import type { Halalas } from '../money.js';

/* --------------------------------- identity -------------------------------- */

/**
 * A driver's own profile.
 *
 * Note what is absent. There is no `userId`, because the only account a driver
 * can ever read here is their own and repeating its id would invite a client to
 * start passing it back. There is no branch address, phone, coverage radius or
 * settings, because a driver does not administer a branch.
 *
 * `branchName` is the exception, and it is here rather than on the order because
 * a driver has exactly one branch and every order they can see belongs to it.
 * Putting it on each order would repeat the same string down a list and invite a
 * client to believe the two could differ. It is the name the store trades under,
 * which the driver is standing in front of; it is not a key and nothing is
 * looked up by it.
 *
 * `availability` is reported, never accepted: see `driverShiftSchema`.
 */
export type DriverProfileDto = {
  id: string;
  branchId: string;
  /** The Arabic name of the one branch this driver collects from. */
  branchName: string;
  name: string;
  phone: string;
  vehicleType: 'motorcycle' | 'car' | 'van' | 'other';
  plateNumber: string | null;
  /** False once an administrator retires the account. A retired driver cannot work. */
  isActive: boolean;
  availability: DriverAvailability;
  /** When the shift state last changed, so the app can show "online since". */
  availabilityChangedAt: string | null;
  /** Last heartbeat or authenticated action. Evidence for dispatch, not a verdict. */
  lastActiveAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/* ---------------------------------- shift ---------------------------------- */

/**
 * Starting or ending a shift.
 *
 * The client sends an intent and never a state, for the same reason it sends an
 * order *action* and never an order status: a server that accepted
 * `{ availability: 'online' }` would be letting the least trustworthy participant
 * declare the fact that dispatch depends on.
 */
export const driverShiftSchema = z.object({
  action: z.enum(DRIVER_SHIFT_ACTIONS),
});
export type DriverShiftInput = z.infer<typeof driverShiftSchema>;

/* ---------------------------------- orders --------------------------------- */

/**
 * `active` is the work in hand - assigned, collected, or on the road. `history`
 * is everything that has already closed out. They are separate because they
 * answer different questions and a driver on a motorbike should never have to
 * scroll past last Tuesday to find the address they are standing outside.
 */
export const driverOrderScopes = ['active', 'history'] as const;
export type DriverOrderScope = (typeof driverOrderScopes)[number];

export const driverOrderQuerySchema = paginationQuerySchema.extend({
  scope: z.enum(driverOrderScopes).default('active'),
});
export type DriverOrderQuery = z.infer<typeof driverOrderQuerySchema>;

/**
 * The delivery steps a driver may report.
 *
 * A narrower enum than `orderActionSchema` on purpose. `cancel`, `accept` and
 * `retry_delivery` are the store's decisions, and leaving them out of the schema
 * means a driver client cannot even name them - the refusal happens in the
 * validation pipe, before any order is loaded.
 *
 * There is no `courierId` field. Which driver is acting is taken from the
 * session; a field here would be an invitation to send someone else's.
 */
export const driverOrderActionSchema = z.object({
  action: z.enum(DRIVER_ORDER_ACTIONS),
  /** Required for mark_delivery_failed - the branch has to know what happened. */
  reason: z.string().trim().max(300).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  /**
   * The code the customer read out. Required for `mark_delivered`.
   *
   * Shaped here so a submission that could not possibly be a code - a word, an
   * empty field, eleven digits - is refused by the validation pipe without
   * costing one of the five attempts the real code is protected by. Anything
   * correctly shaped and wrong is a guess and is counted as one.
   */
  deliveryCode: z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{${String(DELIVERY_CODE_LENGTH)}}$`))
    .optional(),
});
export type DriverOrderActionInput = z.infer<typeof driverOrderActionSchema>;

/**
 * What a driver learns by asking for a code to be sent again.
 *
 * Never the code. The driver is told when it stops being valid so their own app
 * can stop offering a stale keypad, and the customer is told the code - those are
 * two different audiences and this is the one that must not be given it.
 */
export type DeliveryCodeIssuedDto = {
  orderId: string;
  expiresAt: string;
};

/* --------------------------------- earnings -------------------------------- */

export const driverEarningsQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type DriverEarningsQuery = z.infer<typeof driverEarningsQuerySchema>;

/**
 * What a driver has earned and what they are holding.
 *
 * The two numbers are not the same kind of thing and the app must not add them
 * up. `deliveryFees` is money the store took for delivery on the orders this
 * driver completed - the basis for what the driver is paid. `codCollected` is
 * cash in the driver's pocket that belongs to the store, so it is a debt, and
 * showing it beside earnings is the only way a driver can reconcile at the end
 * of a shift.
 *
 * Every figure is aggregated in SQL over delivered orders only. Nothing here is
 * summed on the client, and nothing counts an order the driver did not deliver.
 */
export type DriverEarningsDto = {
  from: string | null;
  to: string | null;
  deliveredOrders: number;
  deliveryFees: Halalas;
  codCollected: Halalas;
  /** Gross value of the orders carried. Context for the fees, not a payment. */
  orderValue: Halalas;
};

/* ---------------------------- admin provisioning --------------------------- */

/**
 * Turning a courier record into an account that can sign in.
 *
 * Kept separate from `updateCourierSchema` because it is a different kind of
 * decision: editing a plate number is bookkeeping, granting a credential is not.
 * An external courier from a delivery company stays exactly as it is today -
 * reference data with no login - and only a courier an administrator explicitly
 * enables ever becomes a driver.
 *
 * There is no password. Drivers sign in with the phone already on the courier
 * record, through the same OTP flow customers use, so this endpoint creates no
 * secret and therefore has none to leak.
 */
export const enableDriverLoginSchema = z.object({
  enabled: z.boolean(),
});
export type EnableDriverLoginInput = z.infer<typeof enableDriverLoginSchema>;
