/**
 * What a driver is paid, what cash they are holding, and when a branch may say
 * the cash has been counted.
 *
 * Three rules live here and they are kept apart from each other on purpose,
 * because conflating any two of them is how a courier operation loses money:
 *
 *  1. **Earning** is what the business owes the driver for carrying an order. It
 *     is configuration, never a constant, and it is snapshotted per delivery.
 *  2. **Collection** is cash the driver took at a door. It belongs to the
 *     business and sits in somebody's jacket. It is a debt, not revenue.
 *  3. **Settlement** is the branch counting that cash in. Only this moves money
 *     into the business, and only a human at a till can report it.
 *
 * A delivered order has produced (1) and possibly (2) and has certainly not
 * produced (3). `DELIVERED != CASH_SETTLED` is not a slogan - it is the reason
 * nothing in this file can be derived from `OrderStatus`.
 */

import { ERROR_CODES, type ErrorCode } from './errors.js';
import { assertHalalas, percentageOf, type Halalas } from './money.js';

/* ------------------------------- compensation ------------------------------ */

/**
 * How much a driver earns for one completed delivery.
 *
 * Two dials rather than one, because real courier pay is a floor plus a share
 * and a business that can only express one of those ends up editing code:
 *
 *  * `perDeliveryFee` - a flat amount for turning up, paid whatever the order
 *    was worth. The short hop to the next street is not free to make.
 *  * `deliveryFeeShareBasisPoints` - a cut of the delivery fee the customer
 *    actually paid on that order. Basis points so the share itself stays an
 *    integer and no float enters the money pipeline.
 *
 * There is no amount written down anywhere in this repository. Both values come
 * from the `Setting` table, and the default below is deliberately not a figure
 * somebody chose: it hands the driver the whole delivery fee the branch already
 * charges, which is a number the business configured per branch long before this
 * file existed. A half-seeded database therefore pays the defensible thing
 * instead of paying zero, and no number here can be mistaken for a decision.
 */
export type DriverCompensation = {
  perDeliveryFee: Halalas;
  deliveryFeeShareBasisPoints: number;
};

export const DEFAULT_DRIVER_COMPENSATION: DriverCompensation = {
  perDeliveryFee: 0,
  deliveryFeeShareBasisPoints: 10_000,
};

/**
 * What one delivery earns, given the fee the customer paid on it.
 *
 * Computed once, at the handover, and stored on the delivery leg. It is not
 * recomputed on read, and that is the single most important thing about it: a
 * driver's pay for last Tuesday must not change because somebody edited a
 * setting this morning. The same reasoning already governs `vatBasisPoints` on
 * the order - a rate in force is a fact about a moment, so it is snapshotted
 * rather than looked up.
 *
 * A pickup order has no delivery fee and no driver, so it never reaches here.
 * A delivery with a free-delivery fee of zero still earns `perDeliveryFee`,
 * because the driver still rode there.
 */
export function computeDeliveryEarning(params: {
  deliveryFee: Halalas;
  compensation: DriverCompensation;
}): Halalas {
  assertHalalas(params.deliveryFee, 'deliveryFee');
  assertHalalas(params.compensation.perDeliveryFee, 'perDeliveryFee');

  const share = percentageOf(params.deliveryFee, params.compensation.deliveryFeeShareBasisPoints);
  const earning = params.compensation.perDeliveryFee + share;

  assertHalalas(earning, 'earning');
  return earning;
}

/* -------------------------------- collection ------------------------------- */

/**
 * The life of one order's worth of cash.
 *
 * `collected` is where every row starts: the driver has the notes. `settled` is
 * the branch having counted them in. `voided` is the only way out that is not
 * settlement, and it exists for the order that was refunded or written off after
 * the handover - the money stops being owed as takings, and pretending it was
 * settled would credit a till that never saw it.
 *
 * There is no `pending`. A collection row is written at the handover and at no
 * other time, so a row that exists is cash that changed hands; a state meaning
 * "we expect cash eventually" would be a row about an order, which is what the
 * order table is for.
 */
export const COD_COLLECTION_STATUSES = ['collected', 'settled', 'voided'] as const;
export type CodCollectionStatus = (typeof COD_COLLECTION_STATUSES)[number];

/** Cash the business is still waiting for. The figure a branch chases. */
export function isOutstandingCollection(status: CodCollectionStatus): boolean {
  return status === 'collected';
}

/**
 * Whether the notes the driver handed over match the order they came from.
 *
 * A short or over-long collection is recorded rather than refused: the driver
 * took what they took, and a server that rejected the figure would leave the
 * truth unrecorded while the discrepancy stayed in somebody's pocket. This only
 * tells the dashboard to put the row in front of a human.
 */
export function collectionVariance(params: {
  expectedAmount: Halalas;
  collectedAmount: Halalas;
}): Halalas {
  return params.collectedAmount - params.expectedAmount;
}

/* -------------------------------- settlement ------------------------------- */

export type SettlementVerdict =
  | { allowed: true; totalAmount: Halalas; collectionCount: number }
  | { allowed: false; code: ErrorCode; message: string };

/**
 * Whether a branch may close out a driver's cash, and for how much.
 *
 * The caller passes the collections it has *already* filtered to this driver and
 * found outstanding. This function's job is the arithmetic and the two refusals,
 * so both can be read in one place and tested without a database.
 *
 * The empty case is a refusal and not a zero-value settlement, which is the
 * brief's duplicate-settlement rule arriving from the only direction it actually
 * arrives from. Nobody sends the same settlement twice on purpose; what happens
 * is a double-tap, or a retry after a timeout, and the second request finds the
 * cash already settled and therefore finds nothing outstanding. Answering it
 * with a cheerful empty settlement would leave two records of one count and a
 * branch manager unable to say which was real.
 *
 * Amounts are summed here rather than taken from the request. A settlement whose
 * total a client could name would be a settlement a client could understate.
 */
export function evaluateSettlement(params: {
  outstanding: ReadonlyArray<{ id: string; collectedAmount: Halalas }>;
}): SettlementVerdict {
  if (params.outstanding.length === 0) {
    return {
      allowed: false,
      code: ERROR_CODES.NOTHING_TO_SETTLE,
      message:
        'This driver has no cash outstanding. If you have just settled it, the settlement already exists.',
    };
  }

  let totalAmount = 0;
  for (const collection of params.outstanding) {
    assertHalalas(collection.collectedAmount, 'collectedAmount');
    totalAmount += collection.collectedAmount;
  }

  assertHalalas(totalAmount, 'totalAmount');

  return { allowed: true, totalAmount, collectionCount: params.outstanding.length };
}

/* --------------------------------- windows --------------------------------- */

/**
 * Riyadh is UTC+3 all year.
 *
 * Saudi Arabia has never observed daylight saving, so the offset is a constant
 * and the arithmetic below is exact. It is spelled out as a named constant
 * rather than inlined so that the day this stops being true, the compiler leads
 * whoever is fixing it to every place that assumed it.
 */
export const RIYADH_UTC_OFFSET_MINUTES = 180;

/** The three figures a driver's home screen asks for. */
export const EARNINGS_PERIODS = ['today', 'week', 'month'] as const;
export type EarningsPeriod = (typeof EARNINGS_PERIODS)[number];

export type EarningsRange = { from: Date; to: Date };

/**
 * The boundaries of today, this week and this month, as the driver means them.
 *
 * Computed against Riyadh wall-clock rather than the server's clock, which is
 * the only version of "today" a driver can check against their own evening. A
 * container running in UTC would otherwise roll the day over at 3am local and
 * move a late delivery into tomorrow's earnings while the driver was still out
 * on it.
 *
 * The week starts on Saturday. That is the working week in Saudi Arabia - Friday
 * and Saturday are the weekend - so a week that began on Monday would cut a
 * driver's own week in half and put the two halves in different totals.
 *
 * Every range is half-open: `from` inclusive, `to` exclusive, `to` being the
 * same instant the next period starts. Half-open is what makes the three
 * figures add up without double counting the delivery that landed exactly on
 * midnight, which is a real instant that real orders land on.
 */
export function earningsRanges(now: Date): Record<EarningsPeriod, EarningsRange> {
  const local = new Date(now.getTime() + RIYADH_UTC_OFFSET_MINUTES * 60_000);

  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const day = local.getUTCDate();

  const startOfDay = fromRiyadhParts(year, month, day);

  // 6 = Saturday in `getUTCDay`'s numbering, which is day zero of the Saudi
  // working week. `(dayOfWeek + 1) % 7` is how many days have passed since it.
  const sinceSaturday = (local.getUTCDay() + 1) % 7;

  return {
    today: { from: startOfDay, to: fromRiyadhParts(year, month, day + 1) },
    week: {
      from: fromRiyadhParts(year, month, day - sinceSaturday),
      to: fromRiyadhParts(year, month, day - sinceSaturday + 7),
    },
    month: { from: fromRiyadhParts(year, month, 1), to: fromRiyadhParts(year, month + 1, 1) },
  };
}

/**
 * A Riyadh midnight as a UTC instant.
 *
 * `Date.UTC` normalises out-of-range components, so a `day` of 0 or 32 and a
 * `month` of 12 all land where they should - which is what lets the ranges above
 * be written as plain arithmetic instead of a month-length table.
 */
function fromRiyadhParts(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day) - RIYADH_UTC_OFFSET_MINUTES * 60_000);
}
